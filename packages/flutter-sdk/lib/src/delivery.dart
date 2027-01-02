import 'dart:async';
import 'dart:collection';
import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;

typedef Json = Map<String, dynamic>;

class Delivery {
  Delivery(String dsn, http.Client? client) {
    final uri = Uri.tryParse(dsn);
    if (uri == null ||
        !['http', 'https'].contains(uri.scheme) ||
        uri.host.isEmpty ||
        uri.hasQuery ||
        uri.hasFragment ||
        !RegExp(r'^[a-zA-Z0-9_.-]+$').hasMatch(uri.userInfo)) {
      throw ArgumentError('Invalid OpenRUM DSN');
    }
    _endpoint = uri.replace(userInfo: '');
    _key = uri.userInfo;
    _client = client ?? http.Client();
    _ownsClient = client == null;
  }

  late final Uri _endpoint;
  late final String _key;
  late final http.Client _client;
  late final bool _ownsClient;
  final _pending = Queue<({Json context, Json event})>();
  final _fraction = Random.secure().nextDouble();
  Future<void>? _active;
  DateTime _refresh = DateTime(0);
  DateTime _resume = DateTime(0);
  Json _config = {};

  void enqueue(Json context, Json event) {
    if (_pending.length >= 100 || DateTime.now().isBefore(_resume)) return;
    _pending.add((context: context, event: event));
    _active ??= Future.microtask(_drain);
  }

  Future<void> flush() => _active ?? Future.value();

  Future<void> close() async {
    await flush();
    if (_ownsClient) _client.close();
  }

  Future<http.Response> _request(Uri url, [Json? body]) async {
    final request = http.Request(body == null ? 'GET' : 'POST', url)
      ..followRedirects = false
      ..headers['X-OpenRUM-Key'] = _key;
    if (body != null) {
      request.headers['Content-Type'] = 'application/json';
      request.bodyBytes = utf8.encode(jsonEncode(body));
    }
    return http.Response.fromStream(await _client.send(request));
  }

  Future<void> _refreshConfig() async {
    if (DateTime.now().isBefore(_refresh)) return;
    _refresh = DateTime.now().add(const Duration(seconds: 30));
    try {
      final response = await _request(_endpoint.resolve('/api/v1/sdk/config'))
          .timeout(const Duration(seconds: 3));
      if (response.statusCode != 200) return;
      final config = jsonDecode(response.body) as Json;
      final seconds = config['refreshAfterSeconds'];
      _refresh = DateTime.now().add(
          Duration(seconds: seconds is int ? seconds.clamp(30, 3600) : 300));
      _config = config;
    } catch (_) {
      // Keep the last known policy during an outage.
    }
  }

  num _rate(String key, [num fallback = 1]) {
    final value = _config[key];
    return value is num && value >= 0 && value <= 1 ? value : fallback;
  }

  bool _sample(Json event) {
    final cap = _config['emergency'] == true ? _rate('emergencySampleRate') : 1;
    final session = min(cap, _rate('eventSampleRate'));
    if (event['type'] == 'error') {
      if (_fraction >= session) event['session_sampled'] = false;
      return _fraction < min(cap, _rate('errorSampleRate'));
    }
    if (event['type'] == 'api' && _fraction >= _rate('apiSampleRate', 0.2))
      return false;
    return _fraction < session;
  }

  Future<void> _drain() async {
    try {
      while (_pending.isNotEmpty) {
        await _refreshConfig();
        final context = _pending.first.context;
        final events = <Json>[];
        while (_pending.isNotEmpty &&
            identical(_pending.first.context, context) &&
            events.length < 10) {
          final event = _pending.removeFirst().event;
          if (_sample(event)) events.add(event);
        }
        if (events.isEmpty) continue;
        try {
          final response = await _request(_endpoint, {
            'schema_version': '1.0',
            'sent_at': DateTime.now().toUtc().toIso8601String(),
            'sdk': {'name': 'openrum-flutter', 'version': '0.0.0-dev'},
            'context': context,
            'events': events,
          }).timeout(const Duration(seconds: 5));
          if (response.statusCode == 429) {
            final seconds =
                int.tryParse(response.headers['retry-after'] ?? '') ?? 60;
            _resume =
                DateTime.now().add(Duration(seconds: seconds.clamp(1, 3600)));
            _pending.clear();
          }
        } catch (_) {
          // Best effort. A network failure must never become an app exception.
        }
      }
    } finally {
      _active = null;
    }
  }
}
