---
title: External dependencies and database operations
description: Supported versions of PostgreSQL, ClickHouse, Kafka, Redis and object storage, and how to operate and recover each one.
---

OpenRUM separates control-plane state from high-volume telemetry. Production deployments should use managed or HA versions of these dependencies; Compose is for local evaluation and single-host deployments only.

## Version baseline

| Dependency | Supported version | Holds | Required | When it is unavailable |
| --- | --- | --- | --- | --- |
| **PostgreSQL** | `16` | Users, Organizations, Projects, keys, Releases, Issue workflow and audit state | Yes | Control-plane outage: sign-in, configuration and writes fail; SDK traffic may continue briefly through cached Project-key authorization |
| **ClickHouse** | `25.8` | Immutable Events and query aggregates; Ingest also probes `system.disks` when the storage-pressure guard is enabled | Yes | Dashboards go stale; Consumers retry and Kafka buffers Events |
| **Kafka** | `4.x` (KRaft) | Durable ingestion buffer between accept and store | Yes | Ingest returns a non-success response; the SDK retries |
| **Redis** | `7.2` | Rate-limit counters, query caches, sign-in throttling, onboarding state and the optional Worker heartbeat | Yes | API and Ingest report not ready; rate limiting degrades to a conservative local fallback |
| **Object storage** | Alibaba Cloud OSS or any S3-compatible service | Source Map Artifacts and uploaded profile pictures | Optional | New Releases cannot be symbolicated; everything else works |

Kubernetes deployments need Kubernetes `>= 1.28`. Upgrade a dependency in a separate maintenance window from OpenRUM itself; see [Upgrades](/docs/self-hosting/upgrades/). Back up PostgreSQL, ClickHouse and object storage as one recovery set; see [Backup and restore](/docs/self-hosting/backup-restore/). Size each store with [Capacity planning](/docs/self-hosting/capacity/).

## Rules for every incident

- Record the incident start, alert labels, Helm revision or Compose release, and the first error before changing anything. Never paste credentials or Event payloads into tickets.
- Freeze releases and migrations until the dependency is healthy.
- Do not take destructive shortcuts: no offset resets, topic or table drops, database flushes, down migrations or reduced durability settings without a reviewed recovery plan and incident-commander approval.
- A TCP connection is not recovery. Prove it with a read/write canary, then bring traffic back gradually and watch errors, latency and lag for 30 minutes before closing.

## ClickHouse

ClickHouse stores Events and the aggregates behind Analysis, Sessions, Issues, performance and API views. Consumer lag and insert health decide how fresh queries are. Kafka retention and uncommitted Consumer offsets are its primary protection: Consumers retry a failed insert and never commit the Kafka message until ClickHouse accepts it.

### Topologies and managed ClickHouse

OpenRUM selects its table layout with `CLICKHOUSE_TOPOLOGY` (default `auto`) and `CLICKHOUSE_CLUSTER` (default `openrum_cluster`). In Helm these are `config.clickhouse.topology` and `config.clickhouse.cluster`.

| Topology | Table layout | When to use |
| --- | --- | --- |
| `replicated` | `Replicated*MergeTree` `*_local` tables plus `Distributed` tables with `ON CLUSTER <CLICKHOUSE_CLUSTER>` | Self-managed multi-node clusters with Keeper/ZooKeeper and shard/replica macros, or existing installations that already have `*_local` tables |
| `standalone` | Single-layer `ReplacingMergeTree` / `AggregatingMergeTree` tables, no `ON CLUSTER`, no Keeper | Fresh single-node servers |
| `shared` | Single-layer `Shared*MergeTree` tables, no `ON CLUSTER` and no `*_local` layer | ClickHouse Cloud and other managed shared-storage services |
| `auto` (default) | Detected safely at migration and service startup | Recommended for fresh installs and upgrades |

`auto` keeps `replicated` when `rum_events_local` exists, keeps `shared` or `standalone` when `rum_events` already exists as a non-`Distributed` table, and on an empty database picks `replicated` if `system.clusters` lists `CLICKHOUSE_CLUSTER`, `shared` if `SharedMergeTree` is available, and `standalone` otherwise.

- **ClickHouse Cloud:** keep `auto` or set `shared`, use the native TLS DSN (`clickhouse://user:password@host:9440/openrum?secure=true`), and set `OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED=false` (`config.storagePressure.guardEnabled: false`) if your plan restricts `system.disks`.
- **Existing cluster:** set `CLICKHOUSE_CLUSTER=<your_cluster_name>` (letters, digits and underscores).
- **Never switch topology in place.** Moving an existing `replicated` database to `standalone` or `shared` needs a fresh database or a backup/restore migration.

### Incident response

Page on `OpenRUMClickHouseInsertErrors`, `OpenRUMDataFreshnessHigh`, high query latency or unhealthy replicas.

1. Record replica health, disk and inode usage, merges and mutations, rejected queries, Kafka lag and the first failing insert error.
2. Protect ingestion durability: lower sampling if Kafka drain time approaches retention, and pause expensive Console queries before changing Consumers.
3. Restore disk, network or replica health. Scale Consumers down if retries amplify the pressure, but never skip or commit a failing offset. Do not run `OPTIMIZE FINAL`, broad mutations, table drops or manual deduplication during the incident.
4. Confirm a canary insert and query succeed, resume one Consumer, then scale gradually. Verify an incident-window sample by Event ID from Kafka through `rum_events`; idempotent insert tokens make replay safe, but measure duplicates anyway.

If the disk itself is filling, follow [Data retention and disk management](/docs/self-hosting/storage-pressure/). Escalate when Kafka retention may expire before recovery, replicas disagree, or repair needs restore or DDL.

```sql title="Read-only evidence"
SELECT database, table, is_readonly, absolute_delay, queue_size FROM system.replicas ORDER BY absolute_delay DESC;
SELECT database, table, mutation_id, command, is_done, latest_fail_reason FROM system.mutations WHERE NOT is_done;
SELECT name, path, free_space, total_space FROM system.disks;
SELECT type, event_time, query_id, exception FROM system.query_log WHERE event_time > now() - INTERVAL 15 MINUTE AND type = 'ExceptionWhileProcessing' LIMIT 100;
```

### Memory pressure and slow-query diagnostics

If Console pages fail with `MEMORY_LIMIT_EXCEEDED` (ClickHouse `code 241`) or host memory climbs during concurrent ingest and queries, check the guardrails before adding RAM:

- Cap `mark_cache_size` and `primary_index_cache_size`, keep `uncompressed_cache_size` at `0`, and set `max_server_memory_usage_to_ram_ratio` (for example `0.55`).
- Disable unused verbose `system.*_log` tables and keep a short TTL on `system.query_log`.
- Do not set `background_pool_size` below `number_of_free_entries_in_pool_to_execute_mutation` (default `20` on 25.8), or the server fails its startup checks.

```sql title="Heaviest recent queries and memory consumers"
SELECT
    left(replaceRegexpAll(query, '\\s+', ' '), 100) AS query_prefix,
    count() AS executions,
    round(quantileExact(0.95)(query_duration_ms)) AS p95_ms,
    formatReadableSize(max(read_bytes)) AS max_read_bytes
FROM system.query_log
WHERE type = 'QueryFinish' AND event_time > now() - INTERVAL 15 MINUTE
GROUP BY query_prefix
ORDER BY max(read_bytes) DESC
LIMIT 20;

SELECT metric, formatReadableSize(value) AS size
FROM system.asynchronous_metrics
WHERE metric IN ('MemoryResident', 'MarkCacheBytes', 'PrimaryIndexCacheBytes', 'UncompressedCacheBytes');
```

### Retention evidence

Raw Events expire by `raw_expires_at` and aggregate tables by `aggregate_expires_at`. Check that a policy reached new rows with a bounded query (use the `*_local` table to check one replica in the `replicated` topology):

```sql
SELECT project_id, min(raw_expires_at), max(raw_expires_at), count()
FROM rum_events
WHERE timestamp >= now() - INTERVAL 15 MINUTE
GROUP BY project_id
LIMIT 100;
```

Do not run broad `MATERIALIZE TTL` mutations. Historical retention runs as a previewed, rate-limited maintenance job, one Project/table/month step at a time; inspect it through `GET /api/v1/admin/maintenance-jobs` instead of bypassing a failed job with a cluster-wide mutation.

## PostgreSQL

PostgreSQL holds the control plane. Keep it on a private network with TLS, backups and point-in-time recovery. Detect trouble with readiness failures, API 5xx, connection saturation, replication lag and provider alarms.

1. Record primary/replica state, connections, locks, CPU, disk, WAL and replication lag, and recent migrations.
2. If connections are exhausted, reduce API and Worker replicas or their concurrency.
3. Fail over with your provider's procedure. Fence the old primary before promoting a replica, and update the Secret and roll services only after the new endpoint is writable. Never promote a lagging replica, kill unknown transactions or restore over the live primary.
4. Check migration status with the migration binary's `status` command, then test sign-in, Project-key authentication, an SDK-config read and one reversible metadata write, and confirm audit records are written.

Escalate on possible split brain, WAL loss, schema disagreement or suspected credential exposure.

```sql title="Read-only evidence"
SELECT now(), pg_is_in_recovery();
SELECT state, count(*) FROM pg_stat_activity GROUP BY state;
SELECT application_name, state, sync_state, write_lag, flush_lag, replay_lag FROM pg_stat_replication;
```

## Kafka

Ingest answers `202` only after Kafka acknowledges with `acks=all`, so a Kafka write failure returns a non-success response and never a synthetic success. Consumer failure delays query visibility but does not remove committed data. Set retention to outlast your longest expected ClickHouse outage, and tell OpenRUM the real value through `config.kafkaRetentionDuration` so the retention-headroom alert is accurate.

Page on `OpenRUMIngestUnavailable` or `OpenRUMKafkaLagHigh`.

1. Record broker and controller health, ISR, under-replicated partitions and topic disk usage.
2. If only Consumers are unhealthy and retention headroom is sufficient, keep Ingest open and scale Consumers within the tested limit. Consumer throughput is bounded by partitions and ClickHouse insert pressure, so scale against measured lag, not CPU.
3. If producers cannot get durable acknowledgement, lower sampling through SDK remote configuration and pause Ingest only if required.
4. Never delete or recreate the topic, reset offsets, or lower replication or min-ISR to silence an alert. An offset reset needs a reviewed replay window, a backup of current offsets and incident-commander approval.
5. Confirm every partition has a leader and ISR has converged, produce and consume a canary envelope, then compare accepted, written and dead-lettered counts over the incident window (`accepted = written + dead-lettered + enforced drops`).

```sh title="Read-only evidence"
kafka-consumer-groups.sh --bootstrap-server <broker> --group <consumer-group> --describe
kafka-topics.sh --bootstrap-server <broker> --topic rum-events-v1 --describe
```

## Redis

Redis is never the source of truth. Losing it loses only counters and caches, so it needs no backup and no replay. The Helm Chart can run a single Redis for you or use your own; see [Redis: bundled or external](/docs/self-hosting/kubernetes/#redis-bundled-or-external).

- While Redis is down, API and Ingest report not ready, each Ingest process enforces half the configured [rate limit](/docs/product/rate-limits/) locally, and sign-in throttling uses a conservative fallback.
- Cache misses raise ClickHouse load; reduce query concurrency if that becomes the bottleneck.
- Fail over through your provider, roll one API and Ingest replica first, then the rest. Do not flush databases, disable authentication or TLS, or change the eviction policy during an incident.
- Verify with a disposable key that has a TTL, then check sign-in throttling, Project and IP rate limiting and cache fills. Escalate if a security fallback fails open.

## Object storage

Object storage is optional and covered in [Configure object storage](/docs/self-hosting/object-storage-setup/), including credentials, permissions and [outage recovery](/docs/self-hosting/object-storage-setup/#operate-and-recover). Its objects follow the bucket's own lifecycle rules, not Event retention.
