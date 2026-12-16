---
title: Troubleshooting
description: Diagnose production startup, sign-in, missing Events, Source Map and ClickHouse problems, then local development issues.
appliesTo: Alpha
---

This page starts with production problems. Each check shows commands for single-node and distributed deployments. On a single host, run the commands from the deployment directory with
the `compose` function from [Production Docker operations](/docs/self-hosting/docker-operations/);
`openrum` is one container that serves the API, Ingest, Consumer and Worker. On Kubernetes, the
examples assume the `openrum` namespace; each service is its own Deployment, labelled
`app.kubernetes.io/component` = `api`, `ingest`, `consumer`, `worker` or `web`. Local development
problems are [at the end](#local-development).

## Services do not become ready

**Single-node deployment (Docker Compose)**

```sh
compose ps -a
compose logs --tail=200 openrum
curl -sS https://<your-domain>/health/ready
```

`postgres`, `clickhouse`, `kafka`, `redis` and `openrum` should be `Up (healthy)` and `kafka-init`
`Exited (0)`. `openrum` applies database migrations when it starts; a failed migration or an
unreachable PostgreSQL, ClickHouse, Kafka or Redis appears near the top of its log, and the
container keeps restarting until it is fixed.

**Distributed deployment (Kubernetes + Helm)**

```sh
kubectl -n openrum get pods
kubectl -n openrum logs -l app.kubernetes.io/component=migration --tail=-1
kubectl -n openrum logs -l app.kubernetes.io/component=api --tail=200
kubectl -n openrum describe pod <pod-name>
```

The migration Job runs as a Helm pre-install and pre-upgrade hook, before the Deployments roll out. When it fails, fix the cause it logs and run
the `helm upgrade` again. Pods that start but never become ready fail their `/health/ready` probe,
which checks the databases the service needs; `describe pod` shows the probe failures. See
[migration diagnostics](/docs/self-hosting/helm-configuration/#install-and-migrations).

In both cases, `/health/ready` returns `200` only when the service can reach its dependencies.
Check credentials and network access to the managed services before restarting anything.

## Console opens but sign-in fails

- **`PUBLIC_BASE_URL`** must be the exact `https://` origin people type in the browser, including a
  non-standard port. Services refuse to start in production with an `http://` value.
- **Proxy headers:** every proxy layer must keep the browser's `Origin`, `Host` and `Cookie` headers.
  Same-origin CSRF compares `Origin` with `PUBLIC_BASE_URL`, so a rewritten host makes every write
  fail. See [Reverse proxy](/docs/self-hosting/reverse-proxy/).
- **HTTPS cookies:** in production the session cookie is `Secure`, so the browser only sends it over
  HTTPS. Terminate TLS at your proxy or CDN; with Cloudflare, use **Full (strict)**, not
  **Flexible**.
- **First sign-in:** OpenRUM has no default account. Open `https://<your-domain>/setup` to create
  the first Instance Owner; after that, `/setup` only serves the Console.
- **External sign-in:** the callback registered with the provider must be
  `PUBLIC_BASE_URL` followed by `/api/v1/auth/providers/<provider>/callback`. A mismatch fails at
  the provider's redirect. See [Sign-in setup](/docs/getting-started/sign-in/).

## Events do not appear

Follow the Event's path from the browser to ClickHouse and stop at the first broken step:

1. **SDK**. Confirm the `dsn` belongs to this Project. Inspect [`accepted`, `rejected` and the storage pressure header](/docs/reference/ingest-responses/) on `POST /ingest/v1/envelope`. Hard stops and all-invalid batches can return 2xx.
2. **Origin:** the page's origin is in the Project's allowed origins. A `401` or `403` from Ingest
   stops the SDK for the rest of the page without logging; see
   [A rejected DSN disables the page](/docs/sdk/browser/#a-rejected-dsn-disables-the-page).
3. **Ingest:** look for rejections in `compose logs openrum` or
   `kubectl -n openrum logs -l app.kubernetes.io/component=ingest`.
4. **Kafka and Consumer:** Consumer lag should stay near zero. On a single host, run
   `compose exec -T kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server kafka:19092 --group openrum-consumer-v1 --describe`;
   on Kubernetes, check the Consumer logs and your Kafka provider's lag for `openrum-consumer-v1`.
5. **ClickHouse:** a storage-pressure banner means Events are being sampled or dropped; see
   [ClickHouse capacity and storage pressure](#clickhouse-capacity-and-storage-pressure).
6. **Console:** open **Events** with a wide time range, then **Sessions** for the same `session_id`.

### Investigation path incomplete

| Symptom                         | Likely cause                                                    | Next step                                                                                      |
| ------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Behavior charts empty           | No Events ingested yet, or ClickHouse unhealthy                 | Visit the instrumented application, then check Consumer and ClickHouse |
| Session without errors          | Selected Session has no error Events                            | Filter Sessions that contain errors                                                            |
| Issue missing Source Map frames | Object storage not configured, or no Artifact matches the frame | See [Source Map upload fails](#source-map-upload-fails)                                        |
| API panel empty                 | No fetch/XHR captured or sampling disabled                      | Trigger traffic from the React example                                                         |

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

## ClickHouse capacity and storage pressure

| Symptom                                                                                        | Likely cause                                                                                                                                        | Next step                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Queries fail with ClickHouse `MEMORY_LIMIT_EXCEEDED` (`code 241`)                              | Uncapped mark/index caches, verbose `system.*_log` tables, or expensive raw-table scans during concurrent ingest                                    | Apply the ClickHouse memory guardrails and inspect `system.query_log`; see [ClickHouse operations](/docs/self-hosting/dependencies/#memory-pressure-and-slow-query-diagnostics)                              |
| **Performance** or **Sessions** history before an upgrade is empty while new traffic appears   | A release added ClickHouse materialized views (`performance_metrics_1m` / `session_metrics_1h`), which capture only inserts after the migration | Confirm migration status, then backfill historical windows in bounded slices; see [Upgrades](/docs/self-hosting/upgrades/#materialized-view-migrations-and-historical-backfill)                              |
| Console banner reports emergency sampling                                                      | ClickHouse disk usage passed 90%, so SDK sampling is capped                                                                                         | Expand the ClickHouse volume or run the previewed emergency cleanup; sampling returns to normal below 90%. See [Data retention and disk management](/docs/self-hosting/storage-pressure/)                   |
| Console banner reports an Ingest hard stop                                                     | ClickHouse disk usage passed 95%; Ingest accepts and drops Events to avoid a retry storm                                                            | An Instance Owner selects **Clean up old data** in the banner, or expands storage. Never delete database files, Kafka topics or Docker volumes to free space                                                 |
| Instance overview shows capacity as unknown                                                    | The ClickHouse account cannot read `system.disks`                                                                                                   | Grant read access to `system.disks`; until then the guard cannot protect the disk                                                                                                                           |

## Local development

These checks apply to the development stack started with `pnpm openrum` from the repository root.

1. Confirm Docker and Compose v2 are available and these host ports are free: `4173` (`CONSOLE_PORT`), `8080` (`OPENRUM_PORT`), `5433`, `8123`, `9000`, `9092`, `6379`. Override conflicting ports in `deploy/compose/.env`.
2. Inspect service status and logs:

   ```sh
   pnpm openrum status
   pnpm openrum logs openrum
   pnpm openrum logs web
   ```

3. Open the Console at exactly `http://127.0.0.1:4173`, matching `PUBLIC_BASE_URL`.
4. Check backend readiness at `http://127.0.0.1:8080/health/ready`. In `up` mode, `http://127.0.0.1:4173/health/ready` only checks the Web Nginx container, not `openrum` or its databases:
   - Both modes (`pnpm openrum dev` and `pnpm openrum up`): `curl --fail http://127.0.0.1:8080/health/ready`
   - Inside the Compose container (`pnpm openrum up`): `docker compose -f deploy/compose/docker-compose.yml exec openrum wget -qO- http://127.0.0.1:8080/health/ready`
5. Create the first owner at `/setup`. Local database passwords cannot sign you in. For synthetic events, use the [optional generator in dev mode](/docs/getting-started/local-development/#generate-test-data).
6. Delete the local databases only when you intend to wipe local data:

   ```sh
   pnpm openrum reset
   ```

## Still stuck

- [Capacity planning](/docs/self-hosting/capacity/)
- [External dependencies and database operations](/docs/self-hosting/dependencies/)
- [Threat model](/docs/self-hosting/security/threat-model/) before exposing an Instance publicly
- Open a repository Issue with Compose or Pod status, Request IDs and redacted logs
