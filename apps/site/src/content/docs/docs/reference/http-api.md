---
title: HTTP API
description: Overview of Console, ingest and control-plane HTTP surfaces in Alpha.
appliesTo: Alpha
---

OpenRUM exposes five HTTP surfaces:

| Surface          | Typical base                            | Audience                            |
| ---------------- | --------------------------------------- | ----------------------------------- |
| **Ingest**       | `/ingest/v1/envelope`                   | Browser SDK                         |
| **SDK delivery** | `/sdk/browser/{version}/openrum.min.js` | Browser pages without a bundler     |
| **Console API**  | `/api/*`                                | Authenticated Console and operators |
| **MCP**          | `/mcp`                                  | AI tools with a personal access token |
| **Health**       | `/health/live`, `/health/ready`         | Orchestrators and local checks      |

## Ingest

The Browser SDK posts bounded envelopes to ingest. An HTTP success means Kafka durably acknowledged the envelope. Payloads are schema-validated and privacy-scrubbed. A throttled request returns `429`, `Retry-After`, and OpenRUM scope/limit diagnostic headers; see [Rate limits](/docs/product/rate-limits/#http-response-contract). See [Event schema](/docs/reference/event-schema/) and [Browser SDK](/docs/sdk/browser/).

## SDK delivery

The Instance serves a versioned IIFE build for `<script>`-tag installations without a bundler (for example legacy apps, static pages, or intranet/self-hosted environments that do not depend on a third-party public CDN). Apps bundling `@openrum/browser` via npm **do not need `/sdk/*`** and only call `/ingest/*` (plus `/api/v1/sdk/config` when remote sampling is enabled).

The current path is `/sdk/browser/{versions.browser}/openrum.min.js`, which exposes the documented singleton API on `window.OpenRUM`. The handler returns `Cache-Control: public, max-age=31536000, immutable`, `Access-Control-Allow-Origin: *`, and `ETag`; changing its contents requires a new versioned URL. Prefer bundling `@openrum/browser` with npm. For `<script>` installs, host the matching download on your CDN or object storage, or cache `/sdk/*` at the CDN edge so pages can load the script during OpenRUM maintenance. See [Browser SDK](/docs/sdk/browser/).

## Console API

Authenticated session cookies, CSRF validation and RBAC protect Console APIs. Project IDs are never authorization by themselves; membership is resolved server-side. Exact route catalogs will expand as Alpha stabilizes. Configuration environment variables are documented in [Configuration](/docs/reference/configuration/).

Instance emergency storage recovery uses three Console-only endpoints:

- `POST /api/v1/admin/emergency-cleanup/preview` creates a ten-minute,
  operator-bound preview of complete old Project/month partitions.
- `POST /api/v1/admin/emergency-cleanup/jobs` requires Instance Owner
  reauthentication and consumes the preview once.
- `GET /api/v1/admin/emergency-cleanup/jobs/latest` reports progress for the
  guided Console workflow.

These are maintenance surfaces rather than public automation APIs. Prefer the
Console workflow described in [Data retention and disk management](/docs/self-hosting/storage-pressure/).

## MCP

`POST /mcp` is a remote [Model Context Protocol](https://modelcontextprotocol.io/) server over
Streamable HTTP in stateless mode. It accepts only `Authorization: Bearer orpat_…` personal
access tokens, never a session cookie, and is the supported way to read OpenRUM data from
automation. Its tools, scopes and client setup are described in
[MCP for AI tools](/docs/product/mcp/).

## Health endpoints

In distributed deployments, each Go service exposes `/health/live` and `/health/ready` on its own internal port (`api:8080`, `ingest:8081`, `consumer:8082`, `worker:8083`). In single-host and local unified app container mode (`openrum-server`), a single `/health/live` and `/health/ready` on `:8080` aggregates all dependencies. Note that `http://127.0.0.1:4173/health/ready` in local `up` mode is answered directly by the Console Web Nginx container and only confirms that Nginx is serving static assets—not that `openrum` or its databases are ready.

Check local backend readiness directly against `:8080/health/ready`:

```sh
# Local development (`pnpm openrum dev` or `pnpm openrum up`, where openrum listens on host port 8080)
curl --fail http://127.0.0.1:8080/health/ready

# Or inside the local Compose container (`pnpm openrum up`)
docker compose -f deploy/compose/docker-compose.yml exec openrum wget -qO- http://127.0.0.1:8080/health/ready
```

## Compatibility note

Alpha APIs may change before the first stable Release. Prefer the Browser SDK, the [MCP endpoint](/docs/product/mcp/) and documented Console workflows over raw `/api/*` integrations: the Console API is not a public automation API.
