---
title: ClickHouse
description: Operate event storage, aggregates and query freshness.
---

> Canonical source: `docs/operations/clickhouse.md`. Edit the repository file; this page is generated during `pnpm site:build`.


**Owner:** data/platform on-call · **Primary protection:** Kafka retention and uncommitted consumer offsets

## Trigger and impact

Page on `OpenRUMClickHouseInsertErrors`, `OpenRUMDataFreshnessHigh`, high query latency or replica health. Ingest may continue while Kafka has retention headroom. Consumers retry failed inserts and do not commit the Kafka message until ClickHouse succeeds; dashboards become stale and should display freshness warnings.

## Safe response

1. Record cluster health, failed replicas, disk/inode usage, merges/mutations, rejected queries, Kafka lag and the first failing insert error.
2. Protect ingestion durability: reduce sampling if Kafka drain time approaches retention. Pause expensive console queries or reduce API concurrency before changing consumers.
3. Restore disk, network or replica health with the ClickHouse owner. Scale consumers down if retries amplify pressure; never skip/commit a failing Kafka offset.
4. Do not run `OPTIMIZE FINAL`, broad mutations, table drops, replica deletion or manual deduplication during the incident without a reviewed recovery plan.

## Recovery and validation

1. Confirm replicas are active, queues drain, disk headroom is safe and a canary insert/query succeeds.
2. Resume one consumer, then scale gradually. Watch insert error rate, P99, Kafka lag and freshness.
3. Verify an incident-window sample by event ID from Kafka through `rum_events`; idempotent insert tokens make replay safe, but duplicates must still be measured.
4. Close after lag and freshness return to baseline for 30 minutes and no partition remains blocked.

Escalate when retention may expire before recovery, replicated tables disagree, data loss is suspected, or repair needs restore/DDL.

## Read-only evidence queries

Run with a read-only ClickHouse account and retain the incident window:

```sql
SELECT database, table, is_readonly, absolute_delay, queue_size FROM system.replicas ORDER BY absolute_delay DESC;
SELECT database, table, mutation_id, command, is_done, latest_fail_reason FROM system.mutations WHERE NOT is_done;
SELECT name, path, free_space, total_space FROM system.disks;
SELECT type, event_time, query_id, exception FROM system.query_log WHERE event_time > now() - INTERVAL 15 MINUTE AND type = 'ExceptionWhileProcessing' LIMIT 100;
```

Do not copy raw event columns into tickets. Validate recovery using known synthetic event IDs, aggregate counts and freshness timestamps.

## Memory pressure and slow-query diagnostics

If Console pages fail with `MEMORY_LIMIT_EXCEEDED` (ClickHouse `code 241`) or host RAM climbs steadily during concurrent ingest and queries:

1. Check ClickHouse memory guardrails before raising container RAM: cap `mark_cache_size` and `primary_index_cache_size`, keep `uncompressed_cache_size` at `0`, set `max_server_memory_usage_to_ram_ratio` (for example `0.65`), and disable unused verbose `system.*_log` tables while keeping a short TTL on `system.query_log`.
2. Do not set `background_pool_size` below ClickHouse's `number_of_free_entries_in_pool_to_execute_mutation` (default `20` on ClickHouse 25.8), or the server will fail startup sanity checks.
3. Inspect the heaviest recent queries and memory consumers with read-only SQL:

```sql
SELECT
    left(replaceRegexpAll(query, '\\s+', ' '), 100) AS query_prefix,
    count() AS executions,
    round(quantileExact(0.95)(query_duration_ms)) AS p95_ms,
    formatReadableSize(max(read_bytes)) AS max_read_bytes,
    max(read_rows) AS max_read_rows
FROM system.query_log
WHERE type = 'QueryFinish' AND event_time > now() - INTERVAL 15 MINUTE
GROUP BY query_prefix
ORDER BY max(read_bytes) DESC
LIMIT 20;

SELECT metric, formatReadableSize(value) AS size
FROM system.asynchronous_metrics
WHERE metric IN ('MemoryResident', 'MarkCacheBytes', 'PrimaryIndexCacheBytes', 'UncompressedCacheBytes')
ORDER BY metric;
```

## Retention evidence

Product data retention is row-specific: raw events use `raw_expires_at`, while product aggregate tables use `aggregate_expires_at`. Verify policy propagation with bounded, read-only queries (replace `rum_events` / `project_metrics_1m` with `*_local` when checking a single replica in `replicated` topology):

```sql
SELECT project_id, min(raw_expires_at), max(raw_expires_at), count()
FROM rum_events
WHERE timestamp >= now() - INTERVAL 15 MINUTE
GROUP BY project_id
LIMIT 100;

SELECT project_id, min(aggregate_expires_at), max(aggregate_expires_at), count()
FROM project_metrics_1m
WHERE bucket >= now() - INTERVAL 15 MINUTE
GROUP BY project_id
LIMIT 100;
```

Do not run broad `MATERIALIZE TTL` mutations during routine verification. Historical policy application is handled by the previewed, rate-limited maintenance workflow so ingestion merges retain capacity.

Historical retention jobs execute at most one project/table/month step globally at a time, with a five-second cooldown between successful steps. A step uses a deterministic Worker timestamp, performs a bounded delete followed by an expiry update, and waits synchronously for each mutation. Inspect progress through `GET /api/v1/admin/maintenance-jobs`; do not bypass a failed job with an ad-hoc cluster-wide mutation.

## Topologies and managed ClickHouse

OpenRUM selects its ClickHouse table layout via `CLICKHOUSE_TOPOLOGY` (default `auto`) and `CLICKHOUSE_CLUSTER` (default `openrum_cluster`):

| Topology | Table layout | When to use |
| --- | --- | --- |
| `replicated` | `Replicated*MergeTree` `*_local` tables + `Distributed` tables with `ON CLUSTER <CLICKHOUSE_CLUSTER>` | Self-managed multi-node ClickHouse clusters with Keeper/ZooKeeper and shard/replica macros, or upgrades of existing OpenRUM installations that already have `*_local` tables |
| `standalone` | Direct single-layer `ReplacingMergeTree` / `AggregatingMergeTree` tables (`rum_events`, `project_metrics_1m`, etc.), no `ON CLUSTER`, no Keeper | Fresh single-node ClickHouse servers without Keeper or `remote_servers` |
| `shared` | Single-layer `SharedReplacingMergeTree` / `SharedAggregatingMergeTree` / `SharedMergeTree` tables, no `ON CLUSTER` or `*_local` layer | ClickHouse Cloud and other managed shared-storage ClickHouse services |
| `auto` (default) | Detects the layout safely at migration and service startup | Recommended default for both fresh installs and upgrades |

How `auto` resolves:

1. If `rum_events_local` already exists in the current database, OpenRUM stays in `replicated` mode so upgrades of existing single-host or clustered deployments never break.
2. Otherwise, if `rum_events` already exists as a non-`Distributed` table, OpenRUM stays in `shared` (if its engine starts with `Shared`) or `standalone`.
3. On a fresh database, OpenRUM checks `system.clusters` for `CLICKHOUSE_CLUSTER` (`replicated`), then `system.table_engines` for `SharedMergeTree` (`shared`), and otherwise falls back to `standalone`.

### Connecting ClickHouse Cloud or a custom cluster

- **ClickHouse Cloud (`shared`):** Set `CLICKHOUSE_TOPOLOGY=shared` (or leave `auto`), provide the native TLS `CLICKHOUSE_DSN` (`clickhouse://user:password@host:9440/openrum?secure=true`), and set `OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED=false` (`config.storagePressure.guardEnabled: false` in Helm) if your plan restricts `system.disks`.
- **Self-managed cluster with an existing cluster name:** Set `CLICKHOUSE_TOPOLOGY=replicated` (or `auto`) and `CLICKHOUSE_CLUSTER=<your_cluster_name>` (alphanumeric/underscore identifier).
- **Do not switch an existing deployment across topologies in place:** migrating an existing `replicated` database (`*_local` + `Distributed`) to `standalone` or `shared` requires a fresh database or backup/restore migration, not toggling `CLICKHOUSE_TOPOLOGY` on an existing volume.

