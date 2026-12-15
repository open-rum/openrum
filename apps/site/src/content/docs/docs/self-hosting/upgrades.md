---
title: Upgrades
description: Upgrade OpenRUM services, schema and dependencies safely.
---

> Canonical source: `docs/operations/upgrades.md`. Edit the repository file; this page is generated during `pnpm site:build`.


Read the [release notes](https://github.com/open-rum/openrum/releases) for every intervening version. Check required intermediate releases and configuration changes. The examples target `{versions.openrum}`. Substitute the intermediate target throughout if needed. Schedule a maintenance window and [verify recovery](/docs/self-hosting/backup-restore/) before proceeding.

<span id="single-host-docker-compose" aria-hidden="true"></span>

## Single-node deployment (Docker Compose)

Open the **current deployment directory** containing `.env.production` and `upgrade.sh`. Keep an encrypted off-host copy of the original configuration and master key. Preserve the image tag, project name and ClickHouse settings. Never rerun `init.sh`. Append `--proxy external` for an external proxy or local HTTPS.

```sh wrap
./upgrade.sh --to {versions.openrum}
```

**Before confirming**, check the source and target versions, Compose files and backup path. The default online PostgreSQL dump excludes events. Add `--backup-mode full` to stop the stack and archive the designated volumes. Both modes can interrupt service during startup and migrations. Back up the environment file, external proxy certificates and object storage separately. If Kafka logs are outside the volume, pause writes, verify zero lag on every partition and add `--ingress-paused`. See [backup scope](/docs/self-hosting/backup-restore/#full-offline-backup-and-verification).

**After the upgrade**, confirm the script reports the target version as healthy. Verify public HTTPS, sign-in, managed credentials and new events. The script checks internal readiness, version and Kafka log placement after startup. Host probe failures only warn. With an external proxy, this probe uses the local port.

To preview the plan, run `./upgrade.sh --to {versions.openrum} --check` with the same options. It downloads and verifies the target bundle, takes a lock and writes files and logs under `.upgrade/`. It does not pull images, back up data, replace deployment files or restart services. A matching version exits early. See [master key checks and upgrade options](/docs/self-hosting/docker-operations/#upgrades) or [manual upgrades for source builds](/docs/self-hosting/docker-operations/#manual-upgrade).

<span id="kubernetes--helm" aria-hidden="true"></span>

## Distributed deployment (Kubernetes + Helm)

Confirm the cluster, namespace and release. PostgreSQL, ClickHouse and Kafka run outside the chart. Redis is bundled as one instance by default or can be external. The chart backs up none of them. Retain your values, runtime Secret and master key. Check database snapshots, Kafka retention and the migration window.

Render the target chart with your complete values. Check image overrides, Ingress, endpoints and topology. `helm template` does not validate live Secrets, DSNs or connectivity. Check [required keys](/docs/self-hosting/helm-configuration/#core-settings-and-runtime-secret) and migration permissions separately.

```sh wrap
helm template openrum oci://ghcr.io/open-rum/charts/openrum \
  --namespace openrum --version {versions.openrum} -f values.production.yaml
```

Apply only after review. The migration hook runs before the application rollout. For Secret-only changes, [restart Deployments explicitly](/docs/self-hosting/helm-configuration/#applying-changes-upgrades-and-rollback).

```sh wrap
helm upgrade openrum oci://ghcr.io/open-rum/charts/openrum \
  --namespace openrum --version {versions.openrum} -f values.production.yaml \
  --wait --timeout 15m
```

```sh wrap
kubectl -n openrum get deployments -l app.kubernetes.io/instance=openrum
helm test openrum --namespace openrum
```

Confirm that all five Deployments are updated and available. `helm test` covers only selected internal routes. Verify external HTTPS, the Console version, managed credentials and new events.

## Skipping releases

Check `MIN_FROM_VERSION` in the target bundle’s `UPGRADE` manifest. Use an intermediate release if necessary. The script rejects downgrades. Schedule database, Kafka and Redis major upgrades separately.

## When an upgrade fails

**Single host.** Preserve `.upgrade/<target>/`, logs and backups. Use the Compose options printed by the script for `ps -a` and `logs --tail=200 openrum`.

- Fix preflight errors before retrying. After a failed full backup, verify that the original services restarted. If file replacement fails, verify the attempted snapshot restore.
- On startup or verification failure, new files are in place and migrations may have run. Check `STATE`, the original backup and project. Fix the cause and retry with the same target and options. Only `applying` or `applied` states reuse the backup.
- Use `./upgrade.sh --rollback --check` to verify checksums and review the project, version and recovery plan. After confirmation, `./upgrade.sh --rollback` restores only the old files and environment. Containers and data require separate action. Printed commands can drop PostgreSQL or delete all project volumes. **Stop writes, preserve current data and verify backup integrity and compatibility before restoring.** An online dump cannot revert ClickHouse. If compatibility with applied migrations is uncertain, fix forward or restore a consistent backup on an empty host.

**Kubernetes.** Save [migration logs](/docs/self-hosting/helm-configuration/#install-and-migrations) first. Check `helm history openrum -n openrum`. Use `helm rollback openrum <revision> -n openrum --wait` only if the previous application supports the current schema and external Secret. The command above does not request automatic rollback. Even Helm 3’s `--atomic` leaves applied database migrations in place. Otherwise fix and retry, or stop writes and [restore a consistent backup](/docs/self-hosting/backup-restore/).

## Advanced: how migrations run and materialized view backfill

### Version check

Every signed-in Console user sees the running version in the account menu. Instance Owners and Admins also see a notice in the account menu and on **System Settings → Instance overview** when GitHub Releases has a newer `v*` version. Turn the check off with `OPENRUM_UPDATE_CHECK_ENABLED=false` when the Instance must not reach GitHub. See [Security and privacy defaults](/docs/self-hosting/security/privacy/).

### How migrations run

The Compose container sets `OPENRUM_AUTO_MIGRATE=true` and migrates before readiness. Helm uses a migration Job by default. Both serialize work with a PostgreSQL advisory lock and migrate PostgreSQL before ClickHouse. Failures can leave partial changes. Custom deployments without automatic migration must run `/app/migrate up all` before starting the new application.

Run this query separately in both databases and compare with the target migrations.

```sql
SELECT version, name FROM openrum_schema_migrations ORDER BY version DESC LIMIT 1;
```

### Materialized view migrations and historical backfill

New materialized views process subsequent inserts. Before backfilling, check raw event retention, free space and missing intervals. Follow the target view definition in small, non-overlapping windows. Preserve expiry logic such as `max(aggregate_expires_at)`. For replicated deployments, use the `*_local` tables per shard to avoid double counting. See [single-host operations](/docs/self-hosting/docker-operations/#manual-upgrade) for ClickHouse XML changes.

