---
title: Troubleshooting
description: Diagnose local startup, missing Events, login and Source Map problems.
appliesTo: Alpha
---

## Local stack will not become ready

1. Confirm Docker and Compose v2 are available and host ports are free: `4173` (`CONSOLE_PORT`), `8080` (`OPENRUM_PORT`), `5433`, `8123`, `9000`, `9092`, `6379`.
2. From the repository root, inspect service status and logs:

```sh
pnpm openrum status
pnpm openrum logs openrum
pnpm openrum logs web
```

3. Override conflicting ports in `deploy/compose/.env`.
4. Delete the local databases only when you intend to wipe local data:

```sh
pnpm openrum reset
```

## Console loads but login fails

- Use exactly `http://127.0.0.1:4173`, matching `PUBLIC_BASE_URL`.
- Confirm backend readiness directly against `http://127.0.0.1:8080/health/ready` (`http://127.0.0.1:4173/health/ready` only checks the Web Nginx container in `up` mode, not `openrum` or its databases):
  - Both modes (`pnpm openrum dev` and `pnpm openrum up`): `curl --fail http://127.0.0.1:8080/health/ready`
  - Inside the Compose container (`pnpm openrum up`): `docker compose -f deploy/compose/docker-compose.yml exec openrum wget -qO- http://127.0.0.1:8080/health/ready`
- Confirm you completed first-time owner registration on `/setup`; OpenRUM does not pre-seed default credentials.

## Events do not appear

1. Confirm the Browser SDK `dsn` and the Project's allowed Origin.
2. Check ingest logs and Origin allowlist for the Project key.
3. Confirm Kafka, Consumer and ClickHouse are healthy.
4. Open **Events** with a wide time range, then inspect **Sessions** for the same `session_id`.

## Investigation path incomplete

| Symptom                         | Likely cause                                                    | Next step                                               |
| ------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------- |
| Behavior charts empty           | No events ingested yet, or ClickHouse unhealthy                 | Send traffic from the example app or local test-data generator, then check Consumer/ClickHouse |
| Session without errors          | Selected Session has no error Events                            | Filter Sessions that contain errors                     |
| Issue missing Source Map frames | Object storage not configured, or no Artifact matches the frame | See [Source Map upload fails](#source-map-upload-fails) |
| API panel empty                 | No fetch/XHR captured or sampling disabled                      | Trigger traffic from the React example                  |

## Source Map upload fails

Object storage is optional. Configure OSS or an S3-compatible Bucket only when mapped frames are required, then follow [Configure object storage](/docs/self-hosting/object-storage-setup/) and [Source Maps](/docs/sdk/source-maps/).

The plugin and CLI print a line per failed file with the API error code and a Request ID. Look the code up below; search API and Worker logs for the Request ID when you need the server-side detail.

| Code                                  | Meaning                                                                                                                                                                 | What to do                                                                                                                                                                                                                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OBJECT_STORAGE_NOT_CONFIGURED` (503) | No object storage is configured on the Instance. The plugin stops uploading the remaining files.                                                                        | An Instance administrator configures OSS or S3 through environment variables or **System Settings → Object storage**; see [Configure object storage](/docs/self-hosting/object-storage-setup/).                                                                 |
| `OBJECT_STORAGE_UNAVAILABLE` (503)    | Storage is configured but the live client cannot use it: wrong credentials, a deleted Bucket, a network or DNS failure, or a provider outage. The plugin retries twice. | Check API logs and the provider status. Console-managed settings reach every API and Worker replica within about 30 seconds, so wait that long after a change before retrying. Follow [Operate and recover](/docs/self-hosting/object-storage-setup/#operate-and-recover) for outages. |
| `ARTIFACT_TOO_LARGE` (400)            | A map is larger than 64 MiB. The plugin rejects such files before upload.                                                                                               | Split the bundle, for example with `build.rollupOptions.output.manualChunks`, so each map is smaller.                                                                                                                                                               |
| `ARTIFACT_EXISTS` (409)               | The Release already has a ready map with that name but different contents, usually because a changed build reused the Release version.                                  | Give the changed build a new Release. To overwrite deliberately, set `replace: true` or pass `--replace`. Identical re-uploads are skipped and never raise this error.                                                                                              |
| `ARTIFACT_MISMATCH` (422)             | The uploaded bytes did not match the declared size or SHA-256, for example because a proxy altered the body or an upload was truncated, or an unfinished upload was already cleaned up. The map is marked failed and is never used for symbolication. | Run the upload again. If it repeats, check reverse proxies between the CI runner and the OpenRUM API. When the credential has no `DeleteObject` permission, a completed object that failed verification stays in the Bucket and its key is logged by the API. |
| `ARTIFACT_INCOMPLETE` (409) / `PART_SIZE_MISMATCH` (400) | One or more 8 MiB upload parts did not reach storage intact.                                                                                          | Run the upload again. If the proxy rejects parts with HTTP `413`, raise its request body limit to at least 16 MiB.                                                                                                                                                  |
| `OBJECT_STORAGE_UNAVAILABLE` only for maps above 8 MiB | Larger maps use the object storage's native multipart upload, which the credential or provider refuses. | Run **Test connection** under **System Settings → Object storage**; a multipart warning names the missing permission. See [the permission list](/docs/self-hosting/object-storage-setup/#setup-steps). |
| `UPLOAD_BUSY` (429)                   | The API is at its concurrent upload limit. The plugin waits according to `Retry-After` and retries automatically.                                                       | If uploads still fail after retries, lower `concurrency` or re-run once concurrent CI pipelines finish.                                                                                                                                                             |
| `INVALID_UPLOAD_TOKEN` (401)          | The token is malformed, unknown or revoked.                                                                                                                             | Create a new token under **Project settings → Source Map → Upload tokens** and update the `OPENRUM_UPLOAD_TOKEN` CI secret.                                                                                                                                       |
| `NOT_FOUND` (404)                     | The Project ID is wrong, or the token belongs to a different Project.                                                                                                   | Use the Project ID of the Project that issued the token.                                                                                                                                                                                                            |

### Upload succeeds but frames stay unmapped

Open the error from **Issues**. Each unmapped frame shows a reason:

- **`missing_artifact`** is almost always a naming mismatch. The Artifact name must equal the script URL path without scheme, host, query or leading `/`, plus `.map`. Compare the frame URL with the names listed on the Release in **Source Map**. If the site is served below a sub-path or CDN prefix, set `urlPrefix` so the names include it. Use the match tester on the Source Map page to check a single frame.
- **`missing_release`** means the Event has no `release`. Set `release` in the SDK `init()`.
- **`ambiguous_artifact`** or maps that exist for another Release: the SDK `release` and `dist` must exactly equal the values the plugin used.

Errors from the last 7 days are remapped automatically once a missing Artifact becomes ready, so a fixed upload also fixes recent Events.

## Production runtime issues

| Symptom | Likely cause | Next step |
| --- | --- | --- |
| Single-host Docker `openrum` fails to become healthy | Startup migration failed, or PostgreSQL / ClickHouse / Kafka / Redis is unreachable | Check `docker compose --env-file deploy/compose/.env.production -f deploy/compose/production.compose.yml logs --tail=100 openrum` and `curl -sS https://<domain>/health/ready` |
| **Performance** or **Sessions** history before an upgrade is empty while new traffic appears | A release added new ClickHouse materialized views (`performance_metrics_1m` / `session_metrics_1h`), which capture only post-migration inserts | Confirm migration status, then backfill historical windows in bounded slices; see [Upgrades](/docs/self-hosting/upgrades/#materialized-view-migrations-and-historical-backfill) |
| Queries fail with ClickHouse `MEMORY_LIMIT_EXCEEDED` (`code 241`) | Uncapped mark/index caches, verbose `system.*_log` tables, or expensive raw-table scans during concurrent ingest | Apply the ClickHouse memory guardrails and inspect `system.query_log`; see [ClickHouse operations](/docs/self-hosting/dependencies/#memory-pressure-and-slow-query-diagnostics) |
| Console banner reports emergency sampling or ingest hard stop | ClickHouse free disk space fell below the configured warning/critical/hard-stop ratio | Expand the ClickHouse volume or run previewed emergency cleanup; see [Data retention and disk management](/docs/self-hosting/storage-pressure/) |

## Still stuck

- [Capacity planning](/docs/self-hosting/capacity/)
- [External dependencies and database operations](/docs/self-hosting/dependencies/)
- [Threat model](/docs/self-hosting/security/threat-model/) before exposing an Instance publicly
- Open a repository Issue with Compose status, Request IDs and redacted logs
