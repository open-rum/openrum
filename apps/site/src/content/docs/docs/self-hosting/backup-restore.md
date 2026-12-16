---
title: Backup and restore
description: Protect control-plane state, events and optional Source Map Artifacts.
---

> Canonical source: `docs/operations/backup-restore.md`. Edit the repository file; this page is generated during `pnpm site:build`.


Back up these as one recovery set:

- **PostgreSQL**, the control plane: users, Organizations, Projects, Project Keys, settings, alert rules and access tokens.
- **Runtime secrets**: `.env.production` on a single host, or your Kubernetes Secrets. They include the database passwords and `OPENRUM_MASTER_KEY`, without which Console-managed credentials cannot be decrypted after a restore.
- **ClickHouse**: Events and rollups.
- **Object storage** (optional): Source Map Artifacts and uploaded avatars. OpenRUM backups never copy bucket contents; protect the bucket with the provider's versioning or replication.

A full single-host backup also includes the Kafka and Redis volumes. Recovery of pending Events depends on Kafka writing its logs to the archived volume.

<span id="single-host-docker" aria-hidden="true"></span>

## Single-node deployment

Run the commands below from the directory that holds `production.compose.yml`. Define the `compose` function for your TLS entry point in the current shell.

With bundled Caddy:

```sh
compose() {
  docker compose --env-file .env.production -f production.compose.yml "$@"
}
```

Behind an external reverse proxy:

```sh
compose() {
  docker compose --env-file .env.production -f production.compose.yml \
    -f production.external-proxy.yml "$@"
}
```

### Daily PostgreSQL backup

A daily online dump of the control plane is small, takes seconds and needs no downtime. Save this script on the host and change `cd /opt/openrum` to your deployment directory. Use the same `-f` files you start the stack with; external proxy mode adds `-f production.external-proxy.yml`.

```sh title="/usr/local/bin/openrum-pg-backup"
#!/bin/sh
# Online dump of the OpenRUM PostgreSQL control plane; keeps the last 7 days.
set -eu
cd /opt/openrum
mkdir -p -m 700 backups/pg
umask 077
file="backups/pg/openrum-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose --env-file .env.production -f production.compose.yml \
  exec -T postgres sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$file.tmp"
mv "$file.tmp" "$file"
find backups/pg -name 'openrum-*.dump*' -mtime +7 -delete
```

Make it executable and run it every night at 03:30:

```sh
chmod 700 /usr/local/bin/openrum-pg-backup
echo '30 3 * * * root /usr/local/bin/openrum-pg-backup' > /etc/cron.d/openrum-pg-backup
```

Each dump is mode `600` and files older than seven days are deleted. Copy the dumps off this host regularly, for example to object storage. A dump alone cannot decrypt Console credentials. You also need the original master key. Keep an encrypted copy of `.env.production` separately off-host. The dump does not contain Events; take a [full offline backup](#full-offline-backup-and-verification) for ClickHouse and Kafka.

### Full offline backup and verification

`backup-production.sh` stops the stack and archives the PostgreSQL, ClickHouse data and logs, Kafka and Redis volumes, plus Caddy data and configuration when bundled. It restarts the stack before checking the Kafka archive and writing `SHA256SUMS`. Back up custom volumes and bind mounts separately.

Schedule downtime and choose a new absolute path on a mounted backup disk. Both backup and restore need a trusted `alpine:3.24` image. Scripts with local image support pull only when it is missing. For offline use, preload it in the same Docker context. The v0.4.1 scripts always pull and require registry or mirror access.

1. **Check where Kafka writes.** The event partitions should be inside this project’s Kafka volume (default `openrum-production_kafka-data`). Compare its mount point with the broker's `logDir`:

   ```sh
   docker inspect --format '{{range .Mounts}}{{println .Name .Destination}}{{end}}' "$(compose ps -q kafka)"
   compose exec -T kafka /opt/kafka/bin/kafka-log-dirs.sh \
     --bootstrap-server kafka:19092 --describe --topic-list rum-events-v1
   ```

   If the log directory is outside the volume (releases before the Kafka persistence fix), block incoming writes at the proxy or firewall, leave `openrum` and Kafka running, and repeat the command below until `LAG` is `0` for every `rum-events-v1` partition. Otherwise the backlog in the container is not in the backup.

   ```sh
   compose exec -T kafka /opt/kafka/bin/kafka-consumer-groups.sh \
     --bootstrap-server kafka:19092 --group openrum-consumer-v1 --describe
   ```

2. **Run the backup.** For Kafka logs outside the volume, pause writes and drain the backlog first. Append `--allow-ephemeral-kafka` only if the script supports it. The archive excludes those logs. This example uses bundled Caddy.

   ```sh
   backup_dir="/mnt/openrum-backups/openrum-$(date -u +%Y%m%dT%H%M%SZ)"
   bash ./backup-production.sh "$backup_dir"
   ```

   With an external reverse proxy, add `--proxy external`. The script then uses the external proxy override and skips the bundled Caddy volumes. Back up your proxy configuration and TLS keys separately.

   ```sh
   bash ./backup-production.sh --proxy external "$backup_dir"
   ```

3. **Verify the archive.** Check the checksums, then check that the Kafka archive holds `meta.properties`, KRaft metadata and event partitions:

   ```sh
   (cd "$backup_dir" && sha256sum -c SHA256SUMS)
   tar -tzf "$backup_dir/kafka-data.tgz" | awk '
     $0 == "./meta.properties" { meta = 1 }
     $0 == "./__cluster_metadata-0/" { cluster = 1 }
     /^\.\/rum-events-v1-[0-9]+\/$/ { partition = 1 }
     END { exit !(meta && cluster && partition) }
   '
   ```

   `SHA256SUMS` only proves the archive is intact. A backup from an installation that wrote Kafka logs outside the volume fails the Kafka check; use it as a recovery point only after draining ingress to zero lag.

4. **Store it off-host.** Encrypt the backup directory and `.env.production`, copy them off this host, and rehearse a restore regularly. The recovery point is your last verified backup.

If your bundle's scripts accept only the backup directory, they always use `production.compose.yml` and archive the Caddy volumes. For an external proxy installation with these scripts, pause writes, drain consumer lag, run `compose stop`, snapshot every disk holding Docker volumes, then run `compose up -d --wait`; restore the same snapshot set on a clean host.

### Restore on a replacement host

1. **Prepare a clean host.** Install Docker and Compose and unpack the **same release bundle** that produced the backup (or check out its source tag and enter `deploy/compose/`). Restore the original `.env.production` with mode `600`. Keep the original project name, master key and ClickHouse settings. **Do not run `init.sh` or start containers yet.** The restore script stops if the target project already has containers or volumes.

   Define the `compose` function for the original proxy mode and pull or build the exact image in `OPENRUM_IMAGE`. Prepare `alpine:3.24` as described in [backup requirements](#full-offline-backup-and-verification).

2. **Restore the archive.** Copy the decrypted backup directory to the host and pass the original proxy mode:

   ```sh
   bash ./restore-production.sh --proxy caddy /mnt/openrum-backups/openrum-YYYYMMDDTHHMMSSZ
   ```

   Use `--proxy external` for an external proxy archive, or set `OPENRUM_PROXY` in the restored `.env.production` and pass only the directory. The script checks the configuration and `SHA256SUMS`. It also checks `OPENRUM_INSTALL_ID` and `CLICKHOUSE_LAYOUT` when recorded in `MANIFEST`. For older backups without those fields, verify the original configuration yourself. If an earlier restore failed mid-way, investigate and retry on a clean host. The script will not delete leftovers for you.

3. **Start, verify, then cut over traffic.**

   ```sh
   compose up -d --wait
   compose ps -a
   ```

   Confirm every core service is `healthy`, check public HTTPS and `/health/ready`, then test admin sign-in, Project settings, one historical Event and one new Event while Kafka lag drains. Record the recovery point and any lost Events before moving live traffic.

To roll back only the control plane to a daily dump on the same host, stop `openrum`, recreate the database and load the dump. The second command **deletes** the current PostgreSQL database; Events in ClickHouse are kept, and control-plane changes made after the dump are lost.

```sh
compose stop openrum
compose exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error' < backups/pg/openrum-YYYYMMDDTHHMMSSZ.dump
compose up -d --wait
```

<span id="kubernetes-and-clusters" aria-hidden="true"></span>

## Distributed deployment

On Kubernetes, PostgreSQL, ClickHouse and Kafka run outside the chart. Redis is bundled by default or can be external. The chart does not back up these services. Use provider backups or the tools below.

### Recovery objectives

- **PostgreSQL (control plane):** target RPO of 15 minutes and RTO of 60 minutes. Use managed automated physical backups plus continuous log backup/PITR (with cross-zone storage, encryption, deletion protection and at least 14-day retention), or pgBackRest (weekly full, daily differential, continuous WAL archive to encrypted object storage) for self-managed instances. A `pg_dump --format=custom` logical backup is an additional portability check, not the primary PITR mechanism.
- **ClickHouse (telemetry and rollups):** schedule regular backups using managed snapshots or ClickHouse native `BACKUP DATABASE openrum TO ...` / `clickhouse-backup` to encrypted object storage, aligned with your data retention window. Keep cluster configuration (`openrum_cluster` macros and Keeper/ZooKeeper metadata) under version control alongside the backup.
- **Object storage (optional):** enable bucket versioning and cross-region or scheduled replication for Source Map Artifacts and uploaded avatars.
- **Secrets and master key:** back up `OPENRUM_MASTER_KEY` (and `OPENRUM_MASTER_KEY_ID`) separately from PostgreSQL in an encrypted secret store. Without the master key, Console-managed credentials for notification channels, object storage, SMTP and external auth providers cannot be decrypted after a PostgreSQL restore.
- Alert when the newest successful backup or archived WAL exceeds the RPO. Run a restore drill at least quarterly and before any major upgrade or destructive migration.

### PostgreSQL restore drill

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

### ClickHouse backup and restore

1. **Take consistent backups:** on managed ClickHouse, enable scheduled volume/cluster snapshots; on self-managed clusters, use ClickHouse native `BACKUP DATABASE openrum TO S3(...)` (or `clickhouse-backup`) targeting a private encrypted bucket, covering both `rum_events_local` and all `*_local` rollup tables plus `openrum_schema_migrations`.
2. **Restore into an isolated cluster or database first:** for replicated layouts ensure the `openrum_cluster` definition, shard/replica macros and Keeper/ZooKeeper are healthy before running `RESTORE DATABASE openrum FROM ...` or attaching restored disk snapshots.
3. **Verify schema and query health before cutting over:** run `/app/migrate status clickhouse`, confirm row counts in `rum_events` and rollup tables (`project_metrics_1m`, `performance_metrics_1m`, `session_metrics_1h`, `issue_metrics_5m`, `api_metrics_1m`), and verify recent queries in the Console.
4. **Reconcile with PostgreSQL and Kafka:** align the ClickHouse recovery point with PostgreSQL, then verify Consumer lag and restart Ingest/Consumer traffic only after both stores are writable.

## Project deletion contract

`DELETE /api/v1/projects/{projectId}` is owner-only and CSRF protected. It atomically marks the project `deleting`, revokes all write keys, hides it from Console/query APIs, queues cleanup and records `project.deletion_requested`.

The worker deletes all project rows from ClickHouse local event/aggregate/mapping tables, verifies zero rows, deletes every Source Map object from object storage, then removes PostgreSQL child metadata and records `project.deletion_completed`. Cleanup is idempotent and retried with backoff. A one-minute empty observation window catches Kafka or Distributed-table events that arrive after the first pass; any late row resets the window and is removed before completion. The queue deadline is 24 hours.

Alert when a deletion is `failed`, passes `deadline_at`, or remains `running` for 15 minutes. Do not manually mark it complete. Preserve the project tombstone and deletion audit; these contain no telemetry and prevent accidental reuse from being mistaken for the deleted project.

