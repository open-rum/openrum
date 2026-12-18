# ClickHouse queries and materialized views

OpenRUM stores raw telemetry (including `event_type = 'log'` rows via `log_level`,
`log_message`, and `log_logger` columns) in `rum_events` (`rum_events_local`) and serves
high-frequency Console views from pre-aggregated materialized views. Follow this policy
whenever adding or modifying ClickHouse queries, schemas, or migrations.

## Core rule: rollup-first, not raw-zero

**Prefer materialized views / rollup tables for every overview, ranking, list, trend,
and facet query. Do not add new unbounded scans over `rum_events`.**

Raw-table reads cannot be eliminated completely—and should not be forced into
high-cardinality rollups that explode write amplification and disk usage—because
several product features inherently require row-level evidence or arbitrary predicates.

### Must read from rollup tables

Do not query `rum_events` directly for these workloads:

| Surface | Rollup table |
| --- | --- |
| Overview KPIs, trends, alert evaluation | `project_metrics_1m` |
| Performance routes, summary, trends, facets, filter options | `performance_metrics_1m` |
| Sessions list (default / dimension / signal filters) and session facets | `session_metrics_1h` |
| API endpoints, summary, trends, facets | `api_metrics_1m` |
| Static resources (script, stylesheet, image, font, other) | `resource_metrics_1m`; by country `resource_country_1m` |
| Issues list (including row trends, culprits, and facets) | `issue_metrics_5m` |
| Behavior events, trends, property breakdowns | `behavior_metrics_1m` |
| Custom Event numeric measurements | `measurement_metrics_1m` |
| Usage / billing counters | `usage_metrics_1h` |

### Allowed raw-table (`rum_events`) queries

Raw-table queries are appropriate only in two categories:

1. **Single-entity drill-downs and samples** — where the user has already narrowed to one
   session, issue, route, or endpoint:
   - Session timeline (`session_id = ?`)
   - Issue sample events and stack traces (`fingerprint = ?`)
   - Single-route Performance histogram distribution and top slow samples (`event_type = 'web_vital' AND metric_name = ? AND route = ?`)
   - Single-endpoint API request samples, headers, and bodies (`event_type = 'api' AND api_method = ? AND api_url_normalized = ?`)
   - Single-resource load samples (`event_type = 'resource' AND resource_url = ?`)
   - Realtime live view (`internal/query/realtime.go`): strictly bounded to the last 30 minutes (5 minutes for online counts), always filtering `project_id = ? AND event_type IN (...) AND timestamp >= ?` to hit the full `(project_id, event_type, timestamp)` sort-key prefix and skip high-volume `resource` / `web_vital` rows, with narrow column projection and explicit limits.
2. **Ad-hoc / event-level search fallback** — when the user supplies predicates that a
   bounded rollup cannot pre-compute without cardinality explosion:
   - Arbitrary `attributes.*` filters, free-text search over `error_message` / `custom_name`,
     intermediate route matching across a session, or multi-condition structured search queries.
   - Log search over `rum_events` scoped to `event_type = 'log'`.

When a page supports both common views and ad-hoc event search, split the execution path:
serve common filters and all facets from the rollup table and fall back to `rum_events`
only when an event-level predicate is present (see `internal/query/analytics.go` and
`internal/query/sessions.go`).

## Mandatory guardrails for any raw-table query

Every query against `rum_events` must satisfy all of the following:

1. **Sort-key prefix pruning**: always filter `project_id = ?`, a bounded time window
   `timestamp >= ? AND timestamp < ?` (never more than 30 days), and `event_type`
   whenever the query targets specific event types.
2. **Bounded execution**: use `boundedQueryContext` and an explicit `LIMIT`.
3. **Minimal column projection**: never use `SELECT *`. Avoid reading wide columns
   (`error_stack`, `breadcrumbs`, `attributes`, `api_request_body`, `api_response_body`)
   unless the endpoint specifically returns them.
4. **No repeated raw-table scans for facets**: never run `N` `UNION ALL` branches over
   `rum_events` to build facet dropdowns; aggregate facets in a single pass over a rollup
   table (for example, `arrayJoin([...])` + `LIMIT N BY dimension`).
5. **Avoid ClickHouse 25.8 Nullable TDigest states**: use non-Nullable `Float64` with
   `quantilesTDigestIfState` / `quantilesTDigestIfMerge` instead of Nullable quantile states.

## Checklist when adding a new ClickHouse rollup table

Every new `*_local` rollup table must be wired into all lifecycle and test registries in
the same change:

1. **Migration**: paired `migrations/clickhouse/NNNN_*.up.sql` and `.down.sql` with
   `ReplicatedAggregatingMergeTree`, `Distributed(..., cityHash64(project_id))`,
   materialized view `TO *_local`, `PARTITION BY (toYYYYMM(bucket), project_id)`,
   `aggregate_expires_at SimpleAggregateFunction(max, DateTime64(3, 'UTC'))`, and
   `TTL aggregate_expires_at DELETE`.
2. **Emergency cleanup**: register the `*_local` table in:
   - `internal/metadata/emergency_cleanup.go` (`emergencyCleanupTables`)
   - `services/api/internal/handlers/admin_emergency_cleanup.go` (`system.parts` table list)
   - `services/worker/internal/emergency_cleanup.go` (`emergencyPartitionTables`)
3. **Project deletion**: register the `*_local` table in
   `services/worker/internal/project_delete.go` (`projectAnalyticsTables`).
4. **Retention updates**: register the `*_local` table in
   `services/api/internal/handlers/admin_retention.go` (`retentionProductTables`) and
   `services/worker/internal/retention.go` (`retentionMutationTables`).
5. **Integration tests**: include the `*_local` table in test truncation helpers (such as
   `truncateOverviewTables` in `internal/query/overview_test.go`) and verify both rollup
   queries and any raw fallback paths against ClickHouse.
