#import "CrashMarker.h"
#import <fcntl.h>
#import <mach-o/dyld.h>
#import <mach-o/getsect.h>
#import <signal.h>
#import <stdatomic.h>
#import <sys/ucontext.h>
#import <unistd.h>

// Prepare everything before a crash. A signal writes one fixed-size record,
// never walking the stack, allocating, taking a lock or calling Objective-C.
typedef struct {
    int number;
    uintptr_t base, end;
    uintptr_t addresses[48];
    char image[128];
    char exception[128];
} ORCrashRecord;

static ORCrashRecord marker;
static _Atomic int descriptor = -1;
static NSUncaughtExceptionHandler *previous;
static const int signals[] = {SIGABRT, SIGBUS, SIGFPE, SIGILL, SIGSEGV, SIGTRAP};
static struct sigaction saved[sizeof(signals)/sizeof(int)];

static void recordSignal(int sig, siginfo_t *info, void *context) {
    int fd = atomic_exchange(&descriptor, -1);
    if (fd >= 0) {
        marker.number = sig;
        ucontext_t *u = context;
#if defined(__arm64__)
        marker.addresses[0] = __darwin_arm_thread_state64_get_pc(u->uc_mcontext->__ss);
        marker.addresses[1] = __darwin_arm_thread_state64_get_lr(u->uc_mcontext->__ss);
#elif defined(__x86_64__)
        marker.addresses[0] = u->uc_mcontext->__ss.__rip;
#endif
        write(fd, &marker, sizeof(marker));
        close(fd);
    }
    // Darwin can leave SIGILL and SIGTRAP installed with SA_RESETHAND.
    signal(sig, SIG_DFL);
    raise(sig);
}

static void recordException(NSException *exception) {
    int fd = atomic_exchange(&descriptor, -1);
    if (fd >= 0) {
        // RCTFatal rethrows a JS fatal exception as an NSException.
        if (![exception.name hasPrefix:@"RCTFatal"]) {
            strlcpy(marker.exception, exception.name.UTF8String, sizeof(marker.exception));
            NSUInteger i = 0;
            for (NSNumber *address in exception.callStackReturnAddresses) {
                if (i == 48) break;
                marker.addresses[i++] = address.unsignedLongLongValue;
            }
            write(fd, &marker, sizeof(marker));
        }
        close(fd);
    }
    if (previous) previous(exception);
}

void ORInstall(NSString *path) {
    int fd = open(path.fileSystemRepresentation, O_WRONLY|O_CREAT|O_TRUNC|O_CLOEXEC, 0600);
    if (fd < 0) return;
    memset(&marker, 0, sizeof(marker));
    marker.base = (uintptr_t)_dyld_get_image_header(0);
    unsigned long size = 0;
    getsegmentdata((const struct mach_header_64 *)marker.base, "__TEXT", &size);
    marker.end = marker.base + size;
    strlcpy(marker.image, @( _dyld_get_image_name(0) ).lastPathComponent.UTF8String, sizeof(marker.image));
    descriptor = fd;
    previous = NSGetUncaughtExceptionHandler();
    NSSetUncaughtExceptionHandler(recordException);
    struct sigaction action = {0};
    action.sa_sigaction = recordSignal;
    action.sa_flags = SA_SIGINFO | SA_RESETHAND;
    sigemptyset(&action.sa_mask);
    for (size_t i = 0; i < sizeof(signals)/sizeof(int); ++i) {
        sigaction(signals[i], NULL, &saved[i]);
        if (saved[i].sa_handler == SIG_DFL) sigaction(signals[i], &action, NULL);
    }
}

void ORUninstall(void) {
    int fd = atomic_exchange(&descriptor, -1);
    if (fd >= 0) close(fd);
    if (NSGetUncaughtExceptionHandler() == recordException) NSSetUncaughtExceptionHandler(previous);
    for (size_t i = 0; i < sizeof(signals)/sizeof(int); ++i) {
        struct sigaction current = {0};
        sigaction(signals[i], NULL, &current);
        if (current.sa_sigaction == recordSignal) sigaction(signals[i], &saved[i], NULL);
    }
}

NSDictionary *ORReadMarker(NSString *path) {
    NSData *data = [NSData dataWithContentsOfFile:path];
    if (data.length != sizeof(ORCrashRecord)) return nil;
    ORCrashRecord item;
    [data getBytes:&item length:sizeof(item)];
    item.image[127] = item.exception[127] = 0;
    NSMutableString *stack = [NSMutableString string];
    for (int i = 0; i < 48 && item.addresses[i]; ++i) {
        uintptr_t pc = item.addresses[i];
        if (pc >= item.base && pc < item.end)
            [stack appendFormat:@"%d   %s   0x%lx 0x%lx + %lu\n", i, item.image, pc, item.base, pc-item.base];
    }
    NSString *name = item.number ? [NSString stringWithFormat:@"Signal %d",item.number] : @(item.exception);
    return @{@"kind":item.number ? @"ios.signal" : @"ios.exception", @"name":name ?: @"NSException", @"stack":stack};
}
