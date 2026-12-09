---
title: Upgrades
description: Upgrade OpenRUM services, schema and dependencies safely.
---

> Canonical source: `docs/operations/upgrades.md`. Edit the repository file; this page is generated during `pnpm site:build`.


## Where to see the running version

Every signed-in Console user can see the running Product version in the account menu. Instance Owners and Admins also see a quiet upgrade hint there and on **System Settings → Instance overview** when GitHub Releases publishes a newer `v*` Product tag. The overview links to the Release Notes and this guide. Disable the check with `OPENRUM_UPDATE_CHECK_ENABLED=false` when the Instance must not reach GitHub; see [Security and privacy defaults](/docs/self-hosting/security/privacy/).

## Compatibility contract

**Single-host Docker Compose** enables `OPENRUM_AUTO_MIGRATE=true` on the unified `openrum` container by default. This process completes the PostgreSQL and ClickHouse migrations before `/health/ready` becomes ready. Define the `compose` function for your proxy mode in [Production Docker operations](/docs/self-hosting/docker-operations/), then check all three signals.

1. Run `compose logs openrum` and look for `startup migrations applied` from this startup.
2. In the `openrum` database on both PostgreSQL and ClickHouse, run `SELECT version, name FROM openrum_schema_migrations ORDER BY version DESC LIMIT 1`. Compare each result with the latest migration for that database in the target release.
3. Send `GET /health/ready` through the deployment's HTTPS endpoint and confirm it returns `200`.

**Kubernetes / Helm** deploys API, Ingest, Consumer, Worker, and Web separately. The Helm `pre-install,pre-upgrade` Job runs migrations before the application pods roll. The workloads keep `OPENRUM_AUTO_MIGRATE=false`. Check the Job logs if a migration fails.

Normal releases use expand-first migrations. They add columns or tables and support readers on both N-1 and N schemas. Destructive cleanup waits until all N-1 pods have been retired for at least one release.

Both the migration Job and `OPENRUM_AUTO_MIGRATE` are idempotent and serialize PostgreSQL and ClickHouse DDL under a shared PostgreSQL advisory lock. A failed migration stops the rollout before downstream workloads switch over.

Application images must provide `/bin/sh`; the chart's five-second `preStop` drain delay keeps a terminating process alive while Kubernetes removes its Service endpoint. Deployments allow zero unavailable pods, add one surge pod, and require it to remain ready for five seconds before retiring an old replica. The remaining termination grace period is reserved for the Go HTTP server and Kafka producer to finish in-flight work.

## N-1 to N procedure

These steps apply to Kubernetes / Helm. For single-host Compose, follow [Production Docker operations](/docs/self-hosting/docker-operations/#upgrades).

1. Confirm PostgreSQL/ClickHouse backups, Kafka lag, ingest acceptance and query freshness are healthy.
2. Read the target version's release notes for upgrade steps and behaviour changes, then render the exact production values against the published Chart: `helm template openrum oci://ghcr.io/open-rum/charts/openrum --version X.Y.Z -f values.production.yaml`.
3. Upgrade with `helm upgrade openrum oci://ghcr.io/open-rum/charts/openrum --version X.Y.Z --namespace openrum --atomic --wait --timeout 15m -f values.production.yaml`. Always pin `--version`; a local checkout of `deploy/helm/openrum` is for development only.
4. Confirm the migration Job completed, every Deployment is available, Kafka lag returns to baseline, and `helm test openrum --namespace openrum` succeeds.
5. Keep SDK ingest checks running throughout the rollout; abort if acceptance drops or P99 crosses the agreed budget.

## Multi-version jumps and dependency compatibility

- **Upgrade across releases cautiously.** OpenRUM's rolling compatibility contract covers `N-1 → N`. When skipping multiple releases, read every intermediate release note for breaking changes, required config renames (for example `config.redisAddress` → `redis.external.address`), or new materialized views. If any intermediate release notes a breaking migration or config removal, upgrade in steps rather than jumping directly.
- **Check dependency baselines before upgrading the application.** Verify that your cluster and data stores still meet the release's supported versions: Kubernetes `>= 1.28`, PostgreSQL `16`, ClickHouse `25.8` (single-node `standalone`, ClickHouse Cloud `shared`, or `replicated` with Keeper/ZooKeeper — see [ClickHouse topologies](/docs/self-hosting/clickhouse/#topologies-and-managed-clickhouse)), Kafka `4.x` (KRaft), and Redis `7.2`. Upgrade external data stores in a separate maintenance window from OpenRUM application upgrades so regressions stay isolated.
- **Single-host Docker upgrades** require a planned maintenance window; see [Production Docker operations](/docs/self-hosting/docker-operations/#upgrades).

## Materialized view migrations and historical backfill

Some releases add new ClickHouse materialized views and rollup tables (for example, `performance_metrics_1m` and `session_metrics_1h`) so high-frequency Console pages stop scanning raw `rum_events`. Keep four operational rules in mind when upgrading an existing Instance:

1. **Always finish migrations before serving the new API**: Helm runs its `pre-upgrade` Job first. In single-host Compose the unified `openrum` container finishes migrations before readiness. Verify it as described under [Compatibility contract](#compatibility-contract). Custom deployments that disable automatic migrations must run `/app/migrate up all` before starting the new application.
2. **Materialized views capture new writes only**: ClickHouse does not retroactively populate a new rollup table from rows already stored in `rum_events` (or `rum_events_local` in `replicated` topology). Immediately after an upgrade, historical windows before the upgrade timestamp may appear empty on affected pages (such as **Performance** or **Sessions**) while newly ingested events populate normally.
3. **Backfill in bounded time slices if you need continuous history**: Verify ClickHouse free disk headroom first (new rollups typically add 30–40% relative to retained raw events), confirm migration status, and run one-time `INSERT INTO <rollup> SELECT ... FROM rum_events WHERE timestamp >= ... AND timestamp < ...` batches (using `*_local` table names on each shard in `replicated` topology) day-by-day or hour-by-hour so a single backfill query never exceeds ClickHouse memory limits. Preserve `max(aggregate_expires_at)` in the `SELECT` so each Project's retention policy stays intact.
4. **Restart ClickHouse when server config changes**: If the release also updates ClickHouse server settings (such as memory guardrails in `openrum-cluster.xml` or `openrum-standalone.xml`), schedule a ClickHouse restart during the maintenance window so the new limits take effect.

## Application rollback

Use `helm rollback openrum <revision> --namespace openrum --wait` only when the target application version is declared compatible with the already-applied schema. Helm rollback never runs a database down migration.

Do not automatically reverse migrations: stored events or newer writers may already depend on the expanded schema. If a release includes a non-backward-compatible migration, it is not eligible for rolling deployment and requires a separately reviewed maintenance plan, backup checkpoint and explicit data-loss assessment.

## Recovery from a failed migration

- Preserve Job logs and database migration-table state.
- Fix forward whenever possible and rerun the upgrade; migration locks and version rows prevent double application.
- Restore a backup only after stopping all writers and confirming the recovery point objective. Reconcile Kafka offsets before reopening ingest.

