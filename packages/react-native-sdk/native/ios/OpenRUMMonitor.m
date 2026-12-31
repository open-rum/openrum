#import <React/RCTBridgeModule.h>
#import <React/RCTInvalidating.h>
#import <UIKit/UIKit.h>
#import <sys/sysctl.h>
#import "CrashMarker.h"
#if __has_include(<OpenRUMMonitor/OpenRUMMonitor-Swift.h>)
#import <OpenRUMMonitor/OpenRUMMonitor-Swift.h>
#else
#import "OpenRUMMonitor-Swift.h"
#endif

@interface OpenRUMMonitor : NSObject <RCTBridgeModule, RCTInvalidating>
@end

@implementation OpenRUMMonitor {
    ORReportStore *_store;
    NSString *_owner;
    CADisplayLink *_link;
    NSUInteger _frames;
    double _last, _total, _maximum, _warning;
    BOOL _active;
    dispatch_queue_t _io;
}

RCT_EXPORT_MODULE()
+ (BOOL)requiresMainQueueSetup { return NO; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

RCT_EXPORT_METHOD(start:(NSString *)owner scope:(NSString *)scope snapshot:(NSString *)json) {
    if (_owner) [self stop:_owner];
    _owner = owner;
    if (!_io) _io = dispatch_queue_create("dev.openrum.rn", DISPATCH_QUEUE_SERIAL);
    _active = UIApplication.sharedApplication.applicationState == UIApplicationStateActive;
    _warning = 0;
    dispatch_async(_io, ^{
        self->_store = [[ORReportStore alloc] initWithScope:scope];
        [self->_store recover:ORReadMarker(self->_store.markerPath)];
        ORInstall(self->_store.markerPath);
    });
    [self update:owner snapshot:json];
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        int mib[] = {CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()};
        struct kinfo_proc p = {0};
        size_t size = sizeof(p);
        if (sysctl(mib, 4, &p, &size, NULL, 0) == 0) {
            struct timeval start = p.kp_proc.p_starttime;
            double ms = (NSDate.date.timeIntervalSince1970 - start.tv_sec) * 1000 - start.tv_usec / 1000.;
            if (ms > 0 && ms < 60000)
                dispatch_async(self->_io, ^{ [self->_store measure:@"startup" values:@{@"process_to_bridge_ms":@(ms)}]; });
        }
    });
    NSNotificationCenter *nc = NSNotificationCenter.defaultCenter;
    for (NSNotificationName name in @[UIApplicationDidBecomeActiveNotification, UIApplicationWillResignActiveNotification,
                                      UIApplicationWillTerminateNotification, UIApplicationDidReceiveMemoryWarningNotification])
        [nc addObserver:self selector:@selector(changed:) name:name object:nil];
    _link = [CADisplayLink displayLinkWithTarget:self selector:@selector(tick:)];
    _link.paused = !_active;
    [_link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
}

RCT_EXPORT_METHOD(update:(NSString *)owner snapshot:(NSString *)json) {
    if (![_owner isEqual:owner]) return;
    BOOL active = _active;
    double warning = _warning;
    dispatch_async(_io, ^{
        [self->_store update:json];
        [self->_store checkpoint:active warning:warning];
    });
}

- (void)changed:(NSNotification *)notification {
    if ([notification.name isEqual:UIApplicationDidReceiveMemoryWarningNotification]) {
        _warning = NSDate.date.timeIntervalSince1970;
        dispatch_async(_io, ^{ [self->_store measure:@"memory_warning" values:@{@"warnings":@1}]; });
    } else {
        _active = [notification.name isEqual:UIApplicationDidBecomeActiveNotification];
        _link.paused = !_active;
        _last = _warning = 0;
        [self finishFrames];
    }
    BOOL active = _active;
    double warning = _warning;
    dispatch_async(_io, ^{ [self->_store checkpoint:active warning:warning]; });
}

- (void)tick:(CADisplayLink *)link {
    if (_last > 0) {
        double ms = (link.timestamp - _last) * 1000.;
        _total += ms;
        _maximum = MAX(ms, _maximum);
        if (++_frames >= 600) [self finishFrames];
    }
    _last = link.timestamp;
}

- (void)finishFrames {
    if (!_frames) return;
    NSDictionary *values = @{@"frames":@(_frames), @"mean_ms":@(_total / _frames), @"max_ms":@(_maximum)};
    dispatch_async(_io, ^{ [self->_store measure:@"frames" values:values]; });
    _frames = _total = _maximum = 0;
}

RCT_EXPORT_METHOD(pending:(NSString *)owner resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    if (![_owner isEqual:owner]) { resolve(@"[]"); return; }
    dispatch_async(_io, ^{ resolve([self->_store pending] ?: @"[]"); });
}

RCT_EXPORT_METHOD(acknowledge:(NSString *)scope event:(NSString *)eventID) {
    if (!_io) return;
    dispatch_async(_io, ^{ [[[ORReportStore alloc] initWithScope:scope] acknowledge:eventID]; });
}

RCT_EXPORT_METHOD(stop:(NSString *)owner) {
    if (![_owner isEqual:owner]) return;
    _owner = nil;
    [NSNotificationCenter.defaultCenter removeObserver:self];
    [_link invalidate];
    _link = nil;
    _last = _frames = _total = _maximum = 0;
    dispatch_async(_io, ^{
        ORUninstall();
        [self->_store clearContext];
        self->_store = nil;
    });
}

RCT_EXPORT_METHOD(purge:(NSString *)scope resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    if (!_io) _io = dispatch_queue_create("dev.openrum.rn", DISPATCH_QUEUE_SERIAL);
    dispatch_async(_io, ^{
        ORReportStore *store = [[ORReportStore alloc] initWithScope:scope];
        [store clearContext];
        [store purge];
        resolve(nil);
    });
}

- (void)invalidate {
    dispatch_async(dispatch_get_main_queue(), ^{ if (self->_owner) [self stop:self->_owner]; });
}
@end
