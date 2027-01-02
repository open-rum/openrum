import 'dart:io';
import 'dart:ui';

import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:uuid/uuid.dart';

import 'src/delivery.dart';

/// One client per application session. Call close before replacing the client.
class OpenRum {
  OpenRum({
    required String dsn,
    required String packageName,
    String environment = 'production',
    String? release,
    String? dist,
    String? anonymousUserId,
    this.errorMessage,
    http.Client? client,
  }) {
    if (!RegExp(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$').hasMatch(packageName) ||
        environment.trim().isEmpty ||
        environment.length > 64 ||
        (release?.length ?? 0) > 128 ||
        (dist?.length ?? 0) > 64 ||
        (anonymousUserId != null &&
            (anonymousUserId.isEmpty || anonymousUserId.length > 128))) {
      throw ArgumentError('Invalid OpenRUM application context');
    }
    _delivery = Delivery(dsn, client);
    _base = {
      'environment': environment,
      'session_id': _uuid.v4(),
      'anonymous_user_id': anonymousUserId ?? _uuid.v4(),
      if (release != null) 'release': release,
      if (dist != null) 'dist': dist,
      'app': {'package_name': packageName},
      'device': {
        'device_type': 'mobile',
        'os_name': Platform.isIOS
            ? 'iOS'
            : Platform.isAndroid
                ? 'Android'
                : Platform.operatingSystem
      },
    };
    _context = _page('/');
  }

  /// Optional application-provided, sanitized message. Defaults to type only.
  final String Function(Object)? errorMessage;
  static const _uuid = Uuid();
  late final Delivery _delivery;
  late final Json _base;
  late Json _context;
  late final NavigatorObserver navigatorObserver = _Observer(this);
  bool _closed = false;
  void Function()? _restore;

  Json _page(String route) => {
        ..._base,
        'page_id': _uuid.v4(),
        'page': {
          'url': Uri(
                  scheme: 'app',
                  host: _base['app']['package_name'],
                  path: route)
              .toString(),
          'route': route,
        },
      };

  void _emit(String type, Json fields) {
    if (_closed) return;
    _delivery.enqueue(_context, {
      'event_id': _uuid.v4(),
      'timestamp': DateTime.now().toUtc().toIso8601String(),
      'type': type,
      ...fields,
    });
  }

  /// Use stable route templates without user identifiers.
  void trackScreen(String name) {
    if (_closed) return;
    final path = name.split(RegExp('[?#]')).first.trim();
    final route = path.startsWith('/') ? path : '/$path';
    if (route.length > 512 || Uri.encodeFull(route).length > 1800) return;
    _context = _page(route);
    _emit('page_view', {'navigation_type': 'screen_change'});
  }

  void captureEvent(String name) {
    if (name.trim().isEmpty || name.length > 80) return;
    _emit('custom', {'name': name});
  }

  void recordRequest(String method, Uri url, Duration duration, {int? status}) {
    final verb = method.toUpperCase();
    if (!const {'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'}
            .contains(verb) ||
        !['https', 'http'].contains(url.scheme) ||
        url.host.isEmpty ||
        duration.isNegative ||
        duration > const Duration(hours: 1) ||
        (status != null && (status < 0 || status > 599))) return;
    final safe =
        Uri(scheme: url.scheme, host: url.host, port: url.port, path: url.path)
            .toString();
    if (safe.length > 2048) return;
    _emit('api', {
      'request': {
        'method': verb,
        'url': safe,
        'duration_ms': duration.inMicroseconds / 1000,
        if (status != null) 'status': status,
        if (status == 0)
          'failure': 'network'
        else if (status != null && status >= 400)
          'failure': 'http',
      }
    });
  }

  void recordMobileVital(String name, num value) {
    final thresholds = const {
      'APP_START_COLD': (1500, 3000),
      'APP_START_WARM': (500, 1200),
      'TTID': (500, 1200),
      'TTFD': (1000, 2500),
      'SLOW_FRAME_RATE': (5, 15),
      'FROZEN_FRAME_RATE': (0.5, 2),
    }[name];
    if (thresholds == null || !value.isFinite || value < 0) return;
    _emit('mobile_vital', {
      'metric': {
        'name': name,
        'value': value,
        'rating': value <= thresholds.$1
            ? 'good'
            : value <= thresholds.$2
                ? 'needs-improvement'
                : 'poor',
      }
    });
  }

  void captureException(Object error, StackTrace? stack,
      {bool handled = true, String mechanism = 'flutter.manual'}) {
    if (_closed) return;
    try {
      final name = error.runtimeType.toString();
      final message = errorMessage?.call(error) ?? name;
      final frames =
          stack?.toString().replaceAll(RegExp(r'(?<=\S)[?#][^\s)]*'), '');
      _emit('error', {
        'error': {
          'name': _limit(name, 128),
          'message': _limit(message, 2048),
          if (frames != null) 'stack': _limit(frames, 8192),
          'handled': handled,
          'mechanism': _limit(mechanism, 64),
        }
      });
    } catch (_) {
      // A failing formatter must not interfere with the original exception.
    }
  }

  /// Chains the existing Flutter and root-isolate handlers, preserving their return values.
  void installErrorHandlers() {
    if (_closed || _restore != null) return;
    final dispatcher = PlatformDispatcher.instance;
    final framework = FlutterError.onError;
    final platform = dispatcher.onError;
    void onFramework(FlutterErrorDetails details) {
      captureException(details.exception, details.stack,
          handled: false, mechanism: 'flutter.framework');
      framework?.call(details);
    }

    bool onPlatform(Object error, StackTrace stack) {
      captureException(error, stack,
          handled: false, mechanism: 'flutter.platform');
      return platform?.call(error, stack) ?? false;
    }

    FlutterError.onError = onFramework;
    dispatcher.onError = onPlatform;
    _restore = () {
      if (FlutterError.onError == onFramework) FlutterError.onError = framework;
      if (dispatcher.onError == onPlatform) dispatcher.onError = platform;
    };
  }

  Future<void> flush() => _delivery.flush();

  Future<void> close() async {
    _closed = true;
    _restore?.call();
    _restore = null;
    await _delivery.close();
  }
}

String _limit(String text, int size) =>
    text.length <= size ? text : String.fromCharCodes(text.runes.take(size));

class _Observer extends NavigatorObserver {
  _Observer(this.rum);
  final OpenRum rum;

  void _show(Route<dynamic>? route) {
    if (route is! PageRoute) return;
    rum.trackScreen(route.settings.name ?? '/unnamed');
    final page = rum._context;
    final elapsed = Stopwatch()..start();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (identical(page, rum._context))
        rum.recordMobileVital('TTID', elapsed.elapsedMicroseconds / 1000);
    });
  }

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) =>
      _show(route);
  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    if (route is PageRoute) _show(previousRoute);
  }

  @override
  void didReplace({Route<dynamic>? newRoute, Route<dynamic>? oldRoute}) =>
      _show(newRoute);
}
