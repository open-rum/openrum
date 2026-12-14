---
title: Upgrades
description: Upgrade OpenRUM services, schema and dependencies safely.
---

> Canonical source: `docs/operations/upgrades.md`. Edit the repository file; this page is generated during `pnpm site:build`.


Find how you deployed OpenRUM below and follow that section. For single-node deployment, run the upgrade command on the host. For distributed deployment, verify your database backups and run `helm upgrade`.

<span id="single-host-docker-compose" aria-hidden="true"></span>

## Single-node deployment (Docker Compose)

1. **Check for a new version.** When a new release is out, **System Settings → Instance overview** in the Console shows it, with the release notes and the command to run.
2. **Run the upgrade on the host**, in the deployment directory (the one that holds `.env.production`):

   ```sh
   ./upgrade.sh --to {versions.openrum}
   ```

   The script checks that your version can upgrade directly and that `.env.production` has every setting the new release needs. It then backs up PostgreSQL online, replaces the deployment files, changes only `OPENRUM_IMAGE` in `.env.production`, starts the new version, and checks that it is healthy and reports the new version. It stops before changing anything when a check fails.

3. **Deployments from 0.3.1 or earlier** do not have `upgrade.sh` yet. From the deployment directory, run this once. It downloads the new release, checks its SHA-256 checksum, unpacks it and runs its script against the deployment directory, stopping at the first step that fails:

   ```sh
   curl -fsSL -O https://github.com/open-rum/openrum/releases/download/v{versions.openrum}/openrum-compose-{versions.openrum}.tar.gz \
     -O https://github.com/open-rum/openrum/releases/download/v{versions.openrum}/SHA256SUMS && \
     awk '$2 == "openrum-compose-{versions.openrum}.tar.gz"' SHA256SUMS | sha256sum -c - && \
     tar -xzf openrum-compose-{versions.openrum}.tar.gz && \
     ./openrum-compose-{versions.openrum}/upgrade.sh --install-dir "$PWD"
   ```

Add `--check` to run only the checks; it pulls no images and changes nothing. The default backup is a PostgreSQL dump taken while OpenRUM keeps running. It holds users, projects, keys, settings and alert rules, not events. Add `--backup-mode full` to stop the stack and archive every data volume first. [Production Docker operations](/docs/self-hosting/docker-operations/#upgrades) lists every option, the manual steps and source builds.

<span id="kubernetes--helm" aria-hidden="true"></span>

## Distributed deployment (Kubernetes + Helm)

On Kubernetes, OpenRUM keeps its data in PostgreSQL, ClickHouse, Kafka and Redis that you run outside the chart, usually as managed cloud services. The chart does not back them up.

1. **Confirm a recent backup or snapshot** of PostgreSQL and ClickHouse, for example the provider's automatic snapshot from today. See [Backup and restore](/docs/self-hosting/backup-restore/).
2. **Read the release notes** of the target version, then check that your values still render with it:

   ```sh
   helm template openrum oci://ghcr.io/open-rum/charts/openrum --version {versions.openrum} -f values.production.yaml >/dev/null
   ```

3. **Upgrade.** Always name the version. A local checkout of `deploy/helm/openrum` is for development only.

   ```sh
   helm upgrade openrum oci://ghcr.io/open-rum/charts/openrum --version {versions.openrum} \
     --namespace openrum --atomic --wait --timeout 15m -f values.production.yaml
   ```

4. **Check the result.** `helm upgrade` finished without a hook error, every Deployment is available, `helm test openrum --namespace openrum` passes, the Console shows the new version, and new events arrive in the Console. Helm deletes a migration Job as soon as it succeeds, so finding none is expected; only a failed one stays for `kubectl logs`.

## Skipping releases

- Read the release notes of **every** version between yours and the target. They list renamed settings, steps before or after the upgrade, and releases you must not skip. When you are several versions behind, you can ask your AI agent (such as Claude Code, Cursor or Codex) to read the notes between the two versions on [GitHub Releases](https://github.com/open-rum/openrum/releases) and summarize what needs your attention.
- A release can name the oldest version it upgrades from directly. In a single-node deployment, `upgrade.sh` stops with the release to upgrade to first when yours is older. On Kubernetes, upgrade one release at a time whenever the notes ask for it.
- Upgrade PostgreSQL, ClickHouse, Kafka or Redis themselves in a separate maintenance window from OpenRUM, so you know which change caused a problem. Supported versions: Kubernetes `>= 1.28`, PostgreSQL `16`, ClickHouse `25.8` (see [ClickHouse topologies](/docs/self-hosting/dependencies/#topologies-and-managed-clickhouse)), Kafka `4.x` (KRaft) and Redis `7.2`.

## When an upgrade fails

Database migrations only move forward. No command undoes them automatically, and going back to an older image does not change the database schema back.

**Single-node deployment (Docker Compose)**

- If a check fails, nothing has changed. Fix what the message names and run the same command again.
- If the new version does not start or does not pass its checks, read `docker compose logs openrum`. After you fix the cause, run the same command again: it continues the interrupted upgrade without taking another backup.
- To go back to the old version, run `./upgrade.sh --rollback`. It first verifies the pre-upgrade backup and refuses, changing nothing, when the backup is missing or damaged. It then restores the previous deployment files and `.env.production` and prints the commands that restore the backup. Run those commands yourself; they replace the current database.

**Distributed deployment (Kubernetes + Helm)**

- `--atomic` returns the chart to the previous release when the upgrade fails. The migrations that already ran stay.
- Run `helm rollback openrum <revision> --namespace openrum --wait` only when the release notes say the older version works with the newer schema.
- Otherwise fix forward and upgrade again, or restore the database backups taken before the upgrade. Stop every OpenRUM writer before restoring, and keep the migration Job logs.

## Advanced: how migrations run and materialized view backfill

### Version check

Every signed-in Console user sees the running version in the account menu. Instance Owners and Admins also see a notice in the account menu and on **System Settings → Instance overview** when GitHub Releases has a newer `v*` version. Turn the check off with `OPENRUM_UPDATE_CHECK_ENABLED=false` when the Instance must not reach GitHub; see [Security and privacy defaults](/docs/self-hosting/security/privacy/).

### How migrations run

- **Single-node deployment:** the `openrum` container sets `OPENRUM_AUTO_MIGRATE=true`. It applies the PostgreSQL and ClickHouse migrations before `/health/ready` reports ready, so one `docker compose up -d --wait` finishes the upgrade. Its log contains `startup migrations applied`.
- **Distributed deployment:** a `pre-install,pre-upgrade` Job applies the migrations before the application Pods roll. The workloads keep `OPENRUM_AUTO_MIGRATE=false`. The Job's `hook-succeeded` delete policy removes it the moment it succeeds; a failed Job stays until the next install or upgrade, so read its logs with `kubectl -n openrum logs -l app.kubernetes.io/component=migration --tail=-1` and use the query below to check a successful run.
- Both paths are idempotent and take a shared PostgreSQL advisory lock, so two processes never migrate at once. A failed migration stops the upgrade before the new version serves traffic.
- To see the applied migrations, run `SELECT version, name FROM openrum_schema_migrations ORDER BY version DESC LIMIT 1` in the `openrum` database of PostgreSQL and of ClickHouse, and compare each with the newest migration of the target release.
- Normal releases only add tables and columns, and both the previous and the new version can read the result. Removing old structures waits at least one more release.
- On Kubernetes, each Deployment keeps every old Pod until a new one has been ready for five seconds. A five-second `preStop` delay (images must provide `/bin/sh`) lets a stopping Pod finish requests already in progress.

### Materialized view migrations and historical backfill

Some releases add ClickHouse materialized views and rollup tables (for example `performance_metrics_1m` and `session_metrics_1h`) so Console pages stop reading raw `rum_events`.

1. **The views only see new events.** ClickHouse does not fill a new rollup table from rows already in `rum_events` (`rum_events_local` in the `replicated` topology). Right after the upgrade, affected pages such as **Performance** or **Sessions** can show nothing for the time before the upgrade.
2. **Backfill in small time slices if you need that history.** Check ClickHouse free disk first (new rollups usually add 30–40% of the retained raw events). Then run `INSERT INTO <rollup> SELECT ... FROM rum_events WHERE timestamp >= ... AND timestamp < ...` one day or one hour at a time (on `*_local` tables on each shard in the `replicated` topology), so no query runs out of memory. Keep `max(aggregate_expires_at)` in the `SELECT` so each Project's retention still applies.
3. **Restart ClickHouse after server setting changes.** When a release changes `openrum-cluster.xml` or `openrum-standalone.xml`, ClickHouse needs a restart. `upgrade.sh` recreates the `clickhouse` container for you; on other deployments, restart it during the upgrade.
4. **Custom deployments** that turn automatic migrations off must run `/app/migrate up all` before starting the new version.

