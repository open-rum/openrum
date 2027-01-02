import 'dart:convert';
import 'dart:ui';

import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:openrum/openrum.dart';
import 'package:openrum/src/platform.dart';

const dsn = 'https://orr_pk_test@rum.example.com/ingest/v1/envelope';

void main() {
  test(
    'normalizes mobile OS names without classifying unknown ports as Android',
    () {
      expect(mobileOSName('ohos'), 'HarmonyOS');
      expect(mobileOSName('OpenHarmony'), 'HarmonyOS');
      expect(mobileOSName('android'), 'Android');
      expect(mobileOSName('ios'), 'iOS');
      expect(mobileOSName('linux'), 'linux');
    },
  );

  final requests = <http.Request>[];
  final envelopes = <Map<String, dynamic>>[];
  Iterable<dynamic> events() => envelopes.expand((e) => e['events'] as List);

  OpenRum create({String config = '{"apiSampleRate":1}', int status = 202}) {
    return OpenRum(
        dsn: dsn,
        packageName: 'com.example.shop',
        client: MockClient((request) async {
          requests.add(request);
          if (request.method == 'GET') return http.Response(config, 200);
          envelopes.add(jsonDecode(request.body));
          return http.Response('', status);
        }));
  }

  setUp(() {
    requests.clear();
    envelopes.clear();
  });

  test('rejects credentials, queries and unsupported DSNs', () {
    for (final value in [
      'file:///tmp',
      'https://example.com',
      '$dsn?token=x',
      'https://user:pass@example.com'
    ]) {
      expect(
          () => OpenRum(dsn: value, packageName: 'app'), throwsArgumentError);
    }
  });

  test('isolates pages, keeps credentials out of URLs and removes private data',
      () async {
    final rum = create();
    rum.trackScreen('/cart?token=secret#private');
    rum.captureEvent('view_cart');
    rum.recordRequest(
        'get',
        Uri.parse('https://secret@example.com/cart?secret#private'),
        const Duration(milliseconds: 54),
        status: 404);
    rum.captureException(StateError('secret'),
        StackTrace.fromString('#0 Cart.load (package:shop/cart.dart:2:1)'));
    rum.recordMobileVital('TTFD', 1250);
    rum.trackScreen('checkout');
    await rum.close();
    expect(requests.first.url.path, '/api/v1/sdk/config');
    for (final request in requests) {
      expect(request.url.userInfo, isEmpty);
      expect(request.headers['X-OpenRUM-Key'], 'orr_pk_test');
      expect(request.followRedirects, isFalse);
      expect(request.body, isNot(contains('secret')));
    }
    expect(envelopes.length, 2);
    final first = envelopes.first['context'];
    final last = envelopes.last['context'];
    expect(first['page']['url'], 'app://com.example.shop/cart');
    expect(last['page']['route'], '/checkout');
    expect(first['page_id'], isNot(last['page_id']));
    expect(first['session_id'], last['session_id']);
    expect(events().elementAt(2)['request']['url'], 'https://example.com/cart');
    expect(events().elementAt(3)['error']['stack'], startsWith('#0'));
    expect(events().elementAt(4)['metric']['rating'], 'needs-improvement');
  });

  test('independent error sampling and emergency cap', () async {
    final rum = create(config: '{"eventSampleRate":0,"errorSampleRate":1}');
    rum.trackScreen('/');
    rum.captureException(Exception(), null);
    await rum.close();
    expect(events().single['session_sampled'], isFalse);
    final paused = create(config: '{"emergency":true,"emergencySampleRate":0}');
    paused.captureException(Exception(), null);
    await paused.close();
    expect(envelopes.length, 1);
  });

  test('backs off on 429 and ignores events after close', () async {
    final rum = create(status: 429);
    rum.trackScreen('/first');
    rum.trackScreen('/second');
    await rum.flush();
    rum.captureEvent('later');
    await rum.close();
    rum.captureEvent('closed');
    await rum.flush();
    expect(events().length, 1);
  });

  test('delivery failures never escape the client', () async {
    final rum = OpenRum(
        dsn: dsn,
        packageName: 'app',
        client: MockClient((_) async => throw http.ClientException('offline')));
    rum.captureEvent('offline');
    await rum.close();
  });

  testWidgets('navigator observes pushes and returns, with time to first frame',
      (tester) async {
    final rum = create();
    final key = GlobalKey<NavigatorState>();
    await tester.pumpWidget(WidgetsApp(
        color: const Color(0xff000000),
        pageRouteBuilder: <T>(settings, builder) => PageRouteBuilder<T>(
            settings: settings,
            pageBuilder: (context, _, __) => builder(context)),
        navigatorKey: key,
        navigatorObservers: [rum.navigatorObserver],
        home: const SizedBox(),
        routes: {'/cart': (_) => const SizedBox()}));
    key.currentState!.pushNamed('/cart');
    await tester.pumpAndSettle();
    key.currentState!.pop();
    await tester.pumpAndSettle();
    await rum.close();
    expect(events().where((e) => e['type'] == 'page_view').length, 3);
    expect(events().where((e) => e['type'] == 'mobile_vital').length, 3);
    expect(envelopes.last['context']['page']['route'], '/');
  });

  test('handlers chain once, restore ownership and keep later installations',
      () async {
    final dispatcher = PlatformDispatcher.instance;
    final previous = dispatcher.onError;
    final old = FlutterError.onError;
    addTearDown(() {
      dispatcher.onError = previous;
      FlutterError.onError = old;
    });
    var calls = 0;
    bool original(Object error, StackTrace stack) => true;
    dispatcher.onError = original;
    FlutterError.onError = (_) {
      calls++;
    };
    final rum = create()
      ..installErrorHandlers()
      ..installErrorHandlers();
    FlutterError.onError!(FlutterErrorDetails(exception: Exception()));
    expect(dispatcher.onError!(Exception(), StackTrace.current), isTrue);
    FlutterError.onError = old;
    await rum.close();
    expect(dispatcher.onError, original);
    expect(FlutterError.onError, old);
    expect(calls, 1);
    expect(events().length, 2);
  });
}
