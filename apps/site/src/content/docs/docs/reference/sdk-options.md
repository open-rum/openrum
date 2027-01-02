---
title: Browser SDK options
description: Generated reference for every @openrum/browser initialization option.
appliesTo: "@openrum/browser {versions.browser}"
---

<!-- GENERATED: scripts/docs/generate-reference.mjs -->

Generated from `packages/browser-sdk/src/client.ts`; do not edit by hand. Pass these to
`init()` — see [Browser SDK](/docs/sdk/browser/). For other platforms, see
[React Native SDK options & API](/docs/sdk/react-native/options-and-api/),
[Flutter SDK options & API](/docs/sdk/flutter/options-and-api/),
[HarmonyOS SDK options & API](/docs/sdk/harmonyos/options-and-api/),
[WeChat Mini Program SDK options & API](/docs/sdk/wechat-miniprogram/options-and-api/),
[Android SDK](/docs/sdk/android/), and [iOS SDK](/docs/sdk/ios/).

| Option | Type | Default | Notes |
| --- | --- | --- | --- |
| `dsn` | `string` | required | Public Project connection string containing the Ingest URL and write-only client key. |
| `environment` | `Environment` | `"production"` | Separates Events from staging and production. |
| `release` | `string` | unset | Required for mapped stack frames. Must match the uploaded Release. |
| `dist` | `string` | unset | Distinguishes builds that share one Release. |
| `eventSampleRate` | `number` | `1` | Page Views, interactions, Custom Events and opted-in Logs. |
| `apiSampleRate` | `number` | `0.2` | fetch and XHR timing. Capped at `eventSampleRate`. |
| `errorSampleRate` | `number` | `1` | Errors and unhandled rejections. May exceed `eventSampleRate`; see below. |
| `resourceSampleRate` | `number` | `0.1` | Successful static resource loads. Capped at `eventSampleRate`; failed loads are kept at `errorSampleRate`. See [Static resources](/docs/sdk/browser/#static-resources). |
| `captureResources` | `boolean` | `true` | Scripts, stylesheets, images and fonts; fetch and XHR stay API Requests. Needs remote configuration. |
| `errorDedupeWindowMs` | `number` | `10000` | Repeats of one error inside the window are sent once with a count. `0` turns it off. |
| `maxErrorsPerMinute` | `number` | `30` | Errors past the budget are dropped and counted in `diagnostics().throttledErrors`. |
| `routeWaitMs` | `number` | `0` | How long a Page View waits for `setRoute` before it is sent with the path. Max 10000. |
| `captureClicks` | `boolean` | `true` | Privacy-safe descriptions of interactive elements. |
| `enableLogs` | `boolean` | ignored | Compatibility-only; logger calls and captureConsole are independently explicit. |
| `captureConsole` | `ConsoleLogLevel[]` | unset | Opt-in console methods: debug, log, info, warn, error. |
| `beforeSendLog` | `(log: LogInput) => LogInput \| null` | unset | Transforms a log or returns null to drop it; final privacy scrubbing still applies. |
| `beforeSend` | `(event: EventV1, hint: EventHint) => EventV1 \| null` | unset | Changes any Event or returns null to drop it, before error repeats, sampling and limits. See [Browser SDK](/docs/sdk/browser/#change-or-drop-events-before-sending). |
| `debug` | `boolean` | `false` | Warns in the console when `beforeSend` throws or returns something invalid. |
| `flushIntervalMs` | `number` | `5000` | Also flushed when the page is hidden, on `pagehide` and on reconnect. See [Delivery](/docs/sdk/browser/#delivery). |
| `beaconEndpoint` | `string` | ignored | Deprecated and ignored; `init()` logs a warning. Page-exit data uses fetch keepalive to the DSN endpoint. |
| `configEndpoint` | `string \| false` | DSN origin | Remote sampling from `/api/v1/sdk/config`. `false` disables it. |
| `replay` | `Integration` | unset | Optional Session Replay integration from `@openrum/browser/replay`. See [Session Replay](/docs/sdk/browser/session-replay/). |
| `integrations` | `Integration[]` | all of the above | Replaces the default set rather than adding to it. |

Sample rates outside 0 to 1 are ignored and the built-in default applies instead, so a typo
cannot silently stop collection. Each rate is the share of Sessions that keep that type, and
every type is decided against one per-Session value, so a Session that keeps its API
Requests or errors also keeps its Page Views. Errors are the one type allowed above
`eventSampleRate`: an error kept from a Session that is not sampled carries
`session_sampled: false`.

Error limits outside their bounds (0 to 60000 ms, 1 to 10000 errors) are ignored the same
way. `configEndpoint` responses can override the sample rates, `errorDedupeWindowMs` and
`maxErrorsPerMinute`; they are cached, and an invalid one leaves the locally configured
values in place. Passing `integrations` replaces the defaults, so a list without the page
integration turns off automatic Page Views.
