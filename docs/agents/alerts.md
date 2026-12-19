# Alerts and notification channels

Read this before changing alert rules, evaluation, delivery, notification channels, or
the Alerts and Notification channels pages.

## How a breach becomes a message

1. The worker's alert scheduler (`services/worker/internal/alert_scheduler.go`) runs every
   minute under a Postgres advisory lock, so one worker evaluates at a time.
2. `AlertEvaluator` (`alert_evaluator.go`) reads each enabled rule's metric for the last
   eligible fixed window from a ClickHouse rollup and records one
   `alert_evaluations` row per rule and window. A breach inside the cooldown of the last
   successful notification is stored as `suppressed`.
   With `lt` or `lte`, the worker subtracts two minutes from the evaluation time before
   choosing the completed window so recent events have time to reach the rollup.
   With `gt` or `gte`, the most recently completed window is eligible immediately.
3. `ChannelDispatcher` (`alert_dispatcher.go`) sends a breach to the rule's enabled
   channels (`alert_rule_channels`), decrypting each config with the Instance keyring, and
   writes one `alert_deliveries` row per channel. The window is marked notified when at
   least one channel accepted it, or when the rule has no channels.
4. A breach that no channel accepted is offered again on later ticks, at most three
   attempts per channel, counted from `alert_deliveries`.

The API (`services/api/internal/handlers/{alerts,channels}.go`) serves rule and channel
CRUD, the notification history with per-channel outcomes, and test sends. Each listed rule
also carries `recentStatuses`, the statuses of its newest `RecentEvaluationCount` (24)
evaluations, oldest first; the Console draws them as a bar per evaluation.

## Metrics and comparison

| Rollup | Metrics |
| --- | --- |
| `project_metrics_1m` | `error_count`, `error_rate`, `api_failure_rate`, `lcp_p75`, `inp_p75`, `cls_p75`, `page_view_count` |
| `performance_metrics_1m` | `ttfb_p75`, `fcp_p75` |
| `api_metrics_1m` | `api_duration_p95`, `api_4xx_rate` |
| `resource_metrics_1m` | `resource_failure_rate`, `resource_p95`, `resource_cache_hit_rate` |

Rules accept `gt`, `gte`, `lt` and `lte`. Durations are in milliseconds, rates are in
percentage points, and CLS uses the unitless score reported by the SDK. Page views are
estimated using the sample rate and evaluate as 0 when no views arrive. Other metrics
require observations for their calculation. An unusable window is stored as `ok` with
no value and `error_code = 'insufficient_samples'`.

Static resource metrics may narrow to one `resource_type` and `resource_host`.
Their minimum of `MinimumResourceAlertSamples` (20) applies to all sampled loads for
failure rate, successful loads for load time P95, and successful loads with known
response body size for cache hit rate. Cache hit rate divides `cache_hits` by
`sized_loads`. Failure rate also requires a positive estimated load count and a
nonzero Project `resource_sample_rate`.

Rolling back the metric and comparator migration requires first removing or updating
rules that use the newly supported metrics or comparators. Postgres refuses to restore
the older constraints while incompatible rules exist.

## Channel kinds

Kinds are registered in `internal/notify/kinds.go`. Today: `webhook` (signed JSON),
`feishu` (Feishu/Lark group bot cards), `dingtalk` (DingTalk group bot ActionCards) and
`slack` (Slack Incoming Webhook Block Kit). `smtp` has a notifier but is not registered, so it
cannot be created. An email channel should not carry its own server settings: the instance
mail server is configured once (Console **Email service** or `SMTP_*`) and read through
`internal/mailservice`, which resolves the deployment server over a Console-managed one and
sends with `internal/mailer`. Build it on that service rather than on `internal/notify/smtp.go`.
To add a kind:

1. Implement a `Notifier` in `internal/notify/<kind>.go` and register a `KindSpec` with
   its config normalization, write-only secret fields and builder. Map provider error
   codes onto short `DeliveryError` codes.
2. Add the kind to the `notification_channels.kind` constraint in a new Postgres
   migration, and to `creatableChannelKinds` in `internal/metadata/alerts.go`.
3. Move the kind from `soon` to `available` in the Console's
   `features/settings/channels/channelKinds.ts`, with its fields and validation, and add
   readable text for its error codes in `features/alerts/alertRules.ts`.
4. Add a public docs page under `product/alerts/` in both languages and list it on
   `product/alerts.md`.

## Rules that must hold

- Every outbound request goes through `NewSafeWebhookClient`: public HTTPS only, private
  and metadata addresses refused at save time, before sending, at dial time and on every
  redirect. Kind-specific hosts (Feishu) are allowlisted on top of that.
- Channel configs are sealed with `ChannelAAD(channelID)` and never returned by the API.
  Secret fields are write-only: a blank value on update keeps the stored one.
- Stored and displayed error codes are fixed short strings. Never store a response body,
  URL, token or secret in `alert_deliveries` or logs.
- Channels belong to an organization. A rule may only link its own organization's
  channels. Owners and Admins manage channels (`auth.ActionManageChannels`); Members also
  manage rules (`auth.ActionManageAlerts`).
- Console and backend validation stay in step: `validateRule` in
  `features/alerts/alertRules.ts` mirrors `validAlertRule` in `internal/metadata/alerts.go`.
- The worker needs the same `OPENRUM_MASTER_KEY` (and must not disable
  `OPENRUM_ALLOW_MANAGED_SECRETS=false`) and `PUBLIC_BASE_URL` as the API.
  Without the key every delivery is recorded as `secrets_unavailable`.

## Not built yet

Firing/resolved state and resolve notifications, silences and acknowledgement, rules on
new or regressed Issues and affected users, and WeCom and email delivery.
