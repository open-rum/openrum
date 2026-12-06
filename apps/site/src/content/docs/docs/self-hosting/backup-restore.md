---
title: Backup and restore
description: Protect control-plane state, events and optional Source Map Artifacts.
---

> Canonical source: `docs/operations/backup-restore.md`. Edit the repository file; this page is generated during `pnpm site:build`.


Back up **PostgreSQL**, **ClickHouse**, your **runtime secrets** (including `OPENRUM_MASTER_KEY` when Console-managed secrets are enabled), and any optional **object-storage bucket** as one recovery set. Kafka and Redis are buffers/caches and are not restored from backups.

> Running the single-host Docker production stack? Use the bundled offline backup and restore scripts (`deploy/compose/backup-production.sh` and `deploy/compose/restore-production.sh`) documented in [Production Docker operations](/docs/self-hosting/docker-operations/#consistent-backup).

## Recovery objectives

- **PostgreSQL (control plane):** target RPO of 15 minutes and RTO of 60 minutes. Use managed automated physical backups plus continuous log backup/PITR (with cross-zone storage, encryption, deletion protection and at least 14-day retention), or pgBackRest (weekly full, daily differential, continuous WAL archive to encrypted object storage) for self-managed instances. A `pg_dump --format=custom` logical backup is an additional portability check, not the primary PITR mechanism.
- **ClickHouse (telemetry and rollups):** schedule regular backups using managed snapshots or ClickHouse native `BACKUP DATABASE openrum TO ...` / `clickhouse-backup` to encrypted object storage, aligned with your data retention window. Keep cluster configuration (`openrum_cluster` macros and Keeper/ZooKeeper metadata) under version control alongside the backup.
- **Object storage (optional):** enable bucket versioning and cross-region or scheduled replication for Source Map Artifacts and uploaded avatars; OpenRUM backups do not copy bucket contents.
- **Secrets and master key:** back up `OPENRUM_MASTER_KEY` (and `OPENRUM_MASTER_KEY_ID`) separately from PostgreSQL in an encrypted secret store. Without the master key, Console-managed credentials for notification channels, object storage, SMTP and external auth providers cannot be decrypted after a PostgreSQL restore.
- Alert when the newest successful backup or archived WAL exceeds the RPO. Run a restore drill at least quarterly and before any major upgrade or destructive migration.

## PostgreSQL restore drill

1. Record the incident recovery timestamp and stop all OpenRUM writers if this is a real restore. Preserve the original database read-only.
2. Restore into a new database/instance; never overwrite the source during validation.
3. Apply no new migrations initially. Compare `openrum_schema_migrations`, row counts and constraints, then run `/app/migrate status all` against the restored endpoint.
4. Validate owner login, organization/project access, active key hashes, encrypted credential decryption (notification channels, object storage, SMTP, external auth), and a reversible metadata write. Confirm audit history predates the recovery point.
5. Point one canary API replica at the restored database, then cut over through the Kubernetes Secret and rolling deployment. Keep the old primary fenced and retained until the rollback window closes.
6. Record achieved RPO/RTO, missing transactions and evidence. A restore is not complete merely because PostgreSQL starts.

Example logical drill against an isolated database:

```bash
pg_dump --format=custom --dbname=<source-dsn> --file=<encrypted-drill.dump>
createdb <new-drill-database>
pg_restore --exit-on-error --single-transaction --dbname=<new-drill-dsn> <encrypted-drill.dump>
psql <new-drill-dsn> -c 'SELECT version, applied_at FROM openrum_schema_migrations ORDER BY version'
```

## ClickHouse backup and restore

1. **Take consistent backups:** on managed ClickHouse, enable scheduled volume/cluster snapshots; on self-managed clusters, use ClickHouse native `BACKUP DATABASE openrum TO S3(...)` (or `clickhouse-backup`) targeting a private encrypted bucket, covering both `rum_events_local` and all `*_local` rollup tables plus `openrum_schema_migrations`.
2. **Restore into an isolated cluster or database first:** ensure the `openrum_cluster` definition, shard/replica macros and Keeper/ZooKeeper are healthy before running `RESTORE DATABASE openrum FROM ...` or attaching restored disk snapshots.
3. **Verify schema and query health before cutting over:** run `/app/migrate status clickhouse`, confirm row counts in `rum_events` and rollup tables (`project_metrics_1m`, `performance_metrics_1m`, `session_metrics_1h`, `issue_metrics_5m`, `api_metrics_1m`), and verify recent queries in the Console.
4. **Reconcile with PostgreSQL and Kafka:** align the ClickHouse recovery point with PostgreSQL, then verify Consumer lag and restart Ingest/Consumer traffic only after both stores are writable.

## Project deletion contract

`DELETE /api/v1/projects/{projectId}` is owner-only and CSRF protected. It atomically marks the project `deleting`, revokes all write keys, hides it from Console/query APIs, queues cleanup and records `project.deletion_requested`.

The worker deletes all project rows from ClickHouse local event/aggregate/mapping tables, verifies zero rows, deletes every Source Map object from object storage, then removes PostgreSQL child metadata and records `project.deletion_completed`. Cleanup is idempotent and retried with backoff. A one-minute empty observation window catches Kafka or Distributed-table events that arrive after the first pass; any late row resets the window and is removed before completion. The queue deadline is 24 hours.

Alert when a deletion is `failed`, passes `deadline_at`, or remains `running` for 15 minutes. Do not manually mark it complete. Preserve the project tombstone and deletion audit; these contain no telemetry and prevent accidental reuse from being mistaken for the deleted project.

