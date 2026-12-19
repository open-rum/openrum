<p align="center">
  <img src="apps/site/public/favicon.svg" width="72" height="72" alt="OpenRUM signal monster" />
</p>

<h1 align="center">OpenRUM</h1>

<p align="center">
  <strong>See every real visit.</strong><br />
  Open-source, self-hosted frontend monitoring (RUM) — high-throughput, lightweight, and AI-ready with built-in MCP.
</p>

<p align="center">
  <a href="https://openrum.dev/">Website</a> ·
  <a href="https://openrum.dev/docs/">Documentation</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="#mcp-for-ai-tools">MCP</a> ·
  <a href="#packages-and-releases">Packages</a> ·
  <a href="#openrum-cli">CLI</a> ·
  <a href="https://github.com/open-rum/openrum/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/open-rum/openrum/actions/workflows/ci.yml"><img src="https://github.com/open-rum/openrum/actions/workflows/ci.yml/badge.svg" alt="CI status" /></a>
  <a href="https://github.com/open-rum/openrum/releases"><img src="https://img.shields.io/github/v/release/open-rum/openrum?filter=v*&label=release" alt="Latest release" /></a>
  <a href="https://www.npmjs.com/package/@openrum/browser"><img src="https://img.shields.io/npm/v/@openrum/browser?label=%40openrum%2Fbrowser" alt="@openrum/browser version" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/status-Alpha-ffb020" alt="Alpha" />
</p>

<p align="center">
  <a href="https://openrum.dev/playground/"><img src="https://img.shields.io/badge/Live_Demo-Try_now-16a34a" alt="Live demo" /></a>
  <a href="https://openrum.dev/docs/product/mcp/"><img src="https://img.shields.io/badge/MCP-AI_Ready-8b5cf6" alt="MCP · AI Ready" /></a>
  <a href="https://bundlejs.com/?q=@openrum/browser"><img src="https://img.shields.io/bundlejs/size/@openrum/browser?logo=npm&amp;label=SDK%20gzip&amp;color=CB3837" alt="@openrum/browser gzipped bundle size" /></a>
  <a href="https://github.com/open-rum/openrum/pkgs/container/openrum"><img src="https://ghcr-badge.egpl.dev/open-rum/openrum/size?tag=0.5.0&amp;label=Docker%20amd64&amp;color=%232496ED" alt="Compressed Linux amd64 image size" /></a> <!-- versions.json:openrum -->
</p>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

**OpenRUM** is an open-source, self-hosted frontend monitoring (RUM) platform — high-throughput, lightweight, and AI-ready with built-in MCP. Track JavaScript errors, Core Web Vitals, API requests, structured logs, and user sessions from one Console, and let AI tools inspect the same production data over MCP.

> **Alpha:** OpenRUM is under active development. Expect schema and API changes before `1.0.0`.

## Console preview

Open a screenshot at full size or explore the [Playground](https://openrum.dev/playground/?lang=en) with demo data.

| Dashboard | Realtime | Issue details | Performance |
| :---: | :---: | :---: | :---: |
| [![Traffic and device breakdown][dashboard-preview]][dashboard-full] | [![Live world activity map and event stream][realtime-preview]][realtime-full] | [![Error frequency and source code][issue-detail-preview]][issue-detail-full] | [![Core Web Vitals and route performance][performance-preview]][performance-full] |

[dashboard-preview]: https://raw.githubusercontent.com/open-rum/openrum/d5c45d5017fd7a6d237a6ceca9375bca4467c80f/site/screenshots/dashboard-dark-en-960.webp
[dashboard-full]: https://raw.githubusercontent.com/open-rum/openrum/d5c45d5017fd7a6d237a6ceca9375bca4467c80f/site/screenshots/dashboard-dark-en-2880.webp
[realtime-preview]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/realtime-dark-en-960.webp
[realtime-full]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/realtime-dark-en-2880.webp
[issue-detail-preview]: https://raw.githubusercontent.com/open-rum/openrum/d5c45d5017fd7a6d237a6ceca9375bca4467c80f/site/screenshots/issue-detail-dark-en-960.webp
[issue-detail-full]: https://raw.githubusercontent.com/open-rum/openrum/d5c45d5017fd7a6d237a6ceca9375bca4467c80f/site/screenshots/issue-detail-dark-en-2880.webp
[performance-preview]: https://raw.githubusercontent.com/open-rum/openrum/d5c45d5017fd7a6d237a6ceca9375bca4467c80f/site/screenshots/performance-dark-en-960.webp
[performance-full]: https://raw.githubusercontent.com/open-rum/openrum/d5c45d5017fd7a6d237a6ceca9375bca4467c80f/site/screenshots/performance-dark-en-2880.webp

## What you can do

| Area                         | Capabilities                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Errors and investigation** | Group JavaScript errors into Issues, map stack frames with Source Maps, and inspect the surrounding Session timeline.    |
| **Performance and APIs**     | Track Core Web Vitals, route performance, request latency and API failures.                                              |
| **Product analytics**        | Explore Page Views, visitors, acquisition, devices and browsers; analyze Custom Events, funnels, paths and retention.    |
| **Logs**                     | Search structured browser logs by severity, user or Session, and follow them into related observations.                  |
| **Dashboards and alerts**    | Build project dashboards, configure metric alerts, and deliver notifications through Feishu/Lark or Webhook.             |
| **Cost and stability**       | Set sampling and rate limits per Project; a storage-pressure guard samples Ingest automatically as the ClickHouse disk fills.      |
| **AI tools (MCP)**           | Connect Claude Code, Cursor or another MCP client with a personal access token to read Issues, Sessions, logs and metrics. |
| **Team access**              | Manage Organizations and roles; enable Google, GitHub, Feishu / Lark, DingTalk, WeCom, LDAP or multiple OIDC providers alongside local password sign-in, from the Console or preconfigured through environment variables / Helm values. |

By default the Browser SDK omits raw input values, request/response bodies and headers; API header and body capture is opt-in per endpoint. URLs are normalized and sensitive values are scrubbed. See the [privacy guide](https://openrum.dev/docs/self-hosting/security/privacy/) for the capture boundaries.

## Quickstart

Run OpenRUM locally from a clone of this repository. You need:

- **Node.js 24** and **pnpm 11.11** (enabled through Corepack)
- **Go 1.26** (see `go.mod` for the exact toolchain)
- **Docker with Compose v2**, running, with at least **8 GB of memory available to Docker**
- Free host ports `4173` (Console), `8080` (backend), `5433`, `8123`, `9000`, `9092` and `6379` (PostgreSQL, ClickHouse, Kafka and Redis)

The stack manager supports macOS and Linux; on Windows, use WSL.

```sh
git clone https://github.com/open-rum/openrum.git
cd openrum
corepack enable
pnpm install --frozen-lockfile
pnpm openrum dev
```

`pnpm openrum dev` starts PostgreSQL, ClickHouse, Kafka and Redis in Docker, runs the backend (`:8080`, with automatic migrations) and the Console (`:4173`) from source on your host, and returns once they answer. Check the stack at any time:

```sh
pnpm openrum status
```

Open **[http://127.0.0.1:4173](http://127.0.0.1:4173)** to complete first-time setup on `/setup`: create the owner account and sign in. Optional integrations (email service, object storage, external sign-in and retention) can be configured during setup or skipped and changed later. After you create a Project, click the floating flask button (**Generate test data**) at the bottom-right of the Console to send sample traffic through the real ingest path, or [connect your own app](#connect-your-first-project).

Stop the stack while keeping its data:

```sh
pnpm openrum stop
```

`pnpm openrum up` runs the same stack fully in containers from a locally built image instead; it does not include the test-data generator. See the [`pnpm openrum` commands](#repository-local-stack-pnpm-openrum) and [local development](https://openrum.dev/docs/getting-started/local-development/) for both modes, port overrides and [troubleshooting](https://openrum.dev/docs/getting-started/local-development/#troubleshooting).

Local Compose uses example passwords for PostgreSQL and ClickHouse. Startup creates no test accounts or sample events. The built-in **OpenRUM Console** project records real Console visits after setup. Keep the local stack private. For production, deploy with [Single-node deployment (Docker Compose)](https://openrum.dev/docs/self-hosting/docker-production/) or [Distributed deployment (Kubernetes + Helm)](https://openrum.dev/docs/getting-started/production-deployment/).

## Connect your first project

Create a Project in the Console, add your application's origin to its allowed origins, and copy the client DSN. Install [`@openrum/browser`](https://www.npmjs.com/package/@openrum/browser) from npm or load the SDK served directly by your Instance:

<!-- versions.json:browser start -->
```html
<script src="http://localhost:4173/sdk/browser/0.2.3/openrum.min.js"></script>
<script>
  OpenRUM.init({
    dsn: "PASTE_YOUR_PROJECT_DSN",
    environment: "development",
  });
</script>
```
<!-- versions.json:end -->

Replace the DSN with the value from your Project. For a deployed website, use your Instance's HTTPS SDK URL (put a CDN in front of `/sdk/*` for high-traffic sites) or the npm package, which bundles the SDK and never requests `/sdk/*`. See the [Browser SDK guide](https://openrum.dev/docs/sdk/browser/) for asynchronous loading, framework integration and verification. A runnable React + Vite example is available in [examples/react-vite](examples/react-vite).

## Self-hosting

Each Product release on [GitHub Releases](https://github.com/open-rum/openrum/releases) publishes the image `ghcr.io/open-rum/openrum` (`linux/amd64` and `linux/arm64`), the Helm chart `oci://ghcr.io/open-rum/charts/openrum` and a standalone single-host bundle `openrum-compose-<version>.tar.gz`. Neither path needs the source repository.

| | Single-node deployment (Docker Compose) | Distributed deployment (Kubernetes + Helm) |
| --- | --- | --- |
| Best for | Fast setup and minimal operations on one Linux server | Multi-replica failover and independent per-service scaling |
| Application services | One unified app container (`openrum`) with automatic HTTPS | `api`, `ingest`, `consumer`, `worker` and `web` as separate Deployments, plus a migration job |
| Data services | PostgreSQL, ClickHouse, Kafka and Redis on the same host | PostgreSQL, ClickHouse and Kafka that you provide; Redis bundled or your own |
| Start with | [Installation guide](https://openrum.dev/docs/self-hosting/docker-production/) | [Deployment preparation](https://openrum.dev/docs/getting-started/production-deployment/) · [Configuration and operations](https://openrum.dev/docs/self-hosting/helm-configuration/) |

Before accepting real traffic, work through the [production go-live checklist](https://openrum.dev/docs/self-hosting/go-live-checklist/).

## Benchmarks

A single-host stepped load test (unified app container, ClickHouse standalone, 8 vCPU / 15.6 GiB Docker VM shared by every container, 180 s per tier, realistic event mix with 10 QPS of concurrent Console queries):

| Target | Ingest P95 | Query P95 | Backlog drained after load | Lost or duplicated events |
| --- | --- | --- | --- | --- |
| 10,000 events/s (~864M/day) | 56 ms | 127 ms | 0.07 s (no backlog) | 0 |
| 12,000 events/s (~1.04B/day) | 89 ms | 155 ms | 2.2 s | 0 |
| 15,000 events/s (~1.30B/day) | 85 ms | 181 ms | 13.1 s | 0 |

10,000 events/s is the recommended planning baseline for an 8C16G host. These are synthetic runs on one development machine, not a production certification. See [Benchmarks and methodology](https://openrum.dev/docs/reference/benchmarks/) for the hardware, acceptance gates, resource usage and reproduction steps.

## MCP for AI tools

OpenRUM serves a remote [Model Context Protocol](https://modelcontextprotocol.io/) endpoint at `https://<your-openrum-host>/mcp`. Create a personal access token under **Settings → Account → Access tokens**, then add the server to your tool. For Claude Code:

```sh
claude mcp add --transport http openrum https://openrum.example.com/mcp \
  --header "Authorization: Bearer orpat_your_token"
```

Cursor and other clients that support Streamable HTTP need the same URL and `Authorization` header. The 17 tools are read-only: they search Issues and logs, read Sessions and their timelines, list failed API requests, rank slow and failing static resources, and query metrics, funnels and journeys. A token belongs to one Organization, can be limited to selected Projects and never exceeds its owner's role. See [MCP for AI tools](https://openrum.dev/docs/product/mcp/) for the Cursor configuration and the full tool list.

## Documentation

| Task                               | Guide                                                                                                                                                                         |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Choose an installation path        | [Getting started](https://openrum.dev/docs/)                                                                                                                          |
| Learn the product                  | [Features overview](https://openrum.dev/docs/product/) · [MCP for AI tools](https://openrum.dev/docs/product/mcp/) |
| Connect your frontend              | [Browser SDK](https://openrum.dev/docs/sdk/browser/) · [React](https://openrum.dev/docs/sdk/browser/react/) · [Next.js](https://openrum.dev/docs/sdk/browser/nextjs/) · [Astro](https://openrum.dev/docs/sdk/browser/astro/) |
| Configure login and email          | [Sign-in methods](https://openrum.dev/docs/getting-started/sign-in/) · [Email service](https://openrum.dev/docs/self-hosting/email/) |
| Deploy and operate an Instance     | [Self-hosting](https://openrum.dev/docs/self-hosting/overview/) · [Backup and restore](https://openrum.dev/docs/self-hosting/backup-restore/) · [Benchmarks](https://openrum.dev/docs/reference/benchmarks/) |
| Upload Source Maps                 | [Source Map integration](https://openrum.dev/docs/sdk/source-maps/) · [CLI reference](https://openrum.dev/docs/reference/cli/)                                |
| Configure services and SDK options | [Configuration reference](https://openrum.dev/docs/reference/configuration/) · [SDK options](https://openrum.dev/docs/reference/sdk-options/)                 |

## Architecture

The TypeScript Browser SDK sends Events through Go Ingest, Kafka and the Consumer into ClickHouse. The React Console and MCP clients query those Events through the Go API, which serves overview, trend and ranking queries from pre-aggregated materialized views. In a single-node deployment, the Go services run together in one unified app container (`openrum`); in a distributed deployment, each runs as its own Deployment and scales independently.

| Component                             | Role                                                         |
| ------------------------------------- | ------------------------------------------------------------ |
| React, TypeScript, Vite and daisyUI   | Console and project analysis                                 |
| Go API, Ingest, Consumer and Worker   | Authentication, event intake, processing and background jobs |
| ClickHouse                            | Events and analytical queries                                |
| PostgreSQL                            | Users, Projects and configuration                            |
| Kafka and Redis                       | Ingestion buffering, rate limits and temporary state         |
| Optional OSS or S3-compatible storage | Source Map artifacts                                         |

Read the [architecture guide](https://openrum.dev/docs/self-hosting/architecture/) for the full event path and dependency responsibilities.

## Develop and contribute

The [Quickstart](#quickstart) stack is also the development loop: `pnpm openrum dev` serves the Console through the Vite dev server with hot reload, and `pnpm openrum restart openrum` recompiles and restarts the backend after Go or migration changes. See [local development](https://openrum.dev/docs/getting-started/local-development/) for day-to-day commands, tests and the repository map.

Bug reports, documentation, tests and code are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md), discuss substantial changes in [GitHub Issues](https://github.com/open-rum/openrum/issues), and run `pnpm run check` before opening a pull request. For documentation changes, also run `pnpm site:check`.

Report vulnerabilities privately using the [security reporting guide](https://openrum.dev/docs/self-hosting/security/vulnerability-reporting/).

## Packages and releases

OpenRUM publishes four independently versioned release targets:

| Artifact | Latest version | Tag format | Links | Purpose |
| --- | --- | --- | --- | --- |
| **OpenRUM Product** | [![Release](https://img.shields.io/github/v/release/open-rum/openrum?filter=v*&label=release)](https://github.com/open-rum/openrum/releases) | `v*` | [Releases](https://github.com/open-rum/openrum/releases) · [Container image](https://github.com/open-rum/openrum/pkgs/container/openrum) · [Helm chart](https://github.com/open-rum/openrum/pkgs/container/charts%2Fopenrum) · [Deploy guide](https://openrum.dev/docs/self-hosting/overview/) | Container image with the unified `openrum-server` and the separate Go services (`api`, `ingest`, `consumer`, `worker`, `migrate`), React Console and bundled Browser SDK; Helm chart; single-host Compose bundle |
| **`@openrum/browser`** | [![npm](https://img.shields.io/npm/v/@openrum/browser?label=npm)](https://www.npmjs.com/package/@openrum/browser) | `browser-v*` | [npm](https://www.npmjs.com/package/@openrum/browser) · [Source](packages/browser-sdk) · [README](packages/browser-sdk/README.md) · [Docs](https://openrum.dev/docs/sdk/browser/) | Lightweight Browser RUM SDK for errors, Web Vitals, APIs, logs and user analytics |
| **`@openrum/sourcemap`** | [![npm](https://img.shields.io/npm/v/@openrum/sourcemap?label=npm)](https://www.npmjs.com/package/@openrum/sourcemap) | `sourcemap-v*` | [npm](https://www.npmjs.com/package/@openrum/sourcemap) · [Source](packages/sourcemap) · [README](packages/sourcemap/README.md) · [Docs](https://openrum.dev/docs/sdk/source-maps/) | Source Map upload library and Vite plugin (`@openrum/sourcemap/vite`) |
| **`@openrum/cli`** | [![npm](https://img.shields.io/npm/v/@openrum/cli?label=npm)](https://www.npmjs.com/package/@openrum/cli) | `cli-v*` | [npm](https://www.npmjs.com/package/@openrum/cli) · [Source](packages/cli) · [README](packages/cli/README.md) · [Docs](https://openrum.dev/docs/reference/cli/) | `openrum` CLI for uploading Source Maps in CI and driving the local dev stack |

### Versioning policy

- **Semantic Versioning (`0.x.y` Alpha):** All targets follow SemVer. During `0.x` Alpha, `minor` bumps (`0.x.0`) may include breaking API or schema changes (marked with `!` / `BREAKING CHANGE` in release notes), while `patch` bumps (`0.x.y`) deliver fixes and backwards-compatible features. Strict major-version guarantees begin at `1.0.0`.
- **Independent release cadence:** Each target only advances its version when its own files change, so `@openrum/browser`, `@openrum/cli`, `@openrum/sourcemap` and the Product image/Helm chart do not need to share the exact same version number.
- **Compatibility:** SDK telemetry and Source Map uploads communicate over versioned HTTP contracts; PostgreSQL and ClickHouse migrations follow an Expand-First policy for safe upgrades and rollbacks. See [releasing.md](docs/operations/releasing.md) for the release process.

## OpenRUM CLI

### Application projects (`@openrum/cli`)

Install `@openrum/cli` in a web project or CI pipeline to upload hidden Source Maps to a Release:

```sh
pnpm add -D @openrum/cli

OPENRUM_BASE_URL=https://rum.example.com \
OPENRUM_PROJECT_ID=00000000-0000-4000-8000-000000000000 \
OPENRUM_RELEASE=storefront@1.8.0 \
OPENRUM_UPLOAD_TOKEN=orut_... \
pnpm exec openrum sourcemaps upload --out-dir dist --url-prefix static/app/
```

| Command | Description |
| --- | --- |
| `openrum sourcemaps upload [options]` | Upload hidden `.map` files from a build directory to an OpenRUM Release and strip `sourceMappingURL` comments |
| `openrum sourcemaps upload --help` | Print all Source Map upload flags and corresponding `OPENRUM_*` environment variables |
| `openrum --version` | Print the installed CLI version |
| `openrum help` | Show CLI usage |

See the [CLI reference](https://openrum.dev/docs/reference/cli/) for every option and CI examples.

### Repository local stack (`pnpm openrum`)

Inside a clone of this repository, `pnpm openrum <command>` runs the Go stack manager (`cmd/openrum`) using `deploy/compose/.env` (falling back to `.env.example`):

| Command | Description |
| --- | --- |
| `pnpm openrum dev` | Run the unified backend (`:8080`) and Console (`:4173`, Vite HMR) from host source; run Postgres, ClickHouse, Kafka and Redis in containers |
| `pnpm openrum up` | Run the unified app container (`openrum`), Web proxy and dependencies in containers and wait for readiness |
| `pnpm openrum status` | Show container/host process status and health readiness |
| `pnpm openrum logs [service]` | Follow logs for all services or a single service |
| `pnpm openrum restart <service>` | Restart one service |
| `pnpm openrum stop` | Stop everything while keeping containers and database volumes |
| `pnpm openrum down` | Remove containers while keeping database volumes |
| `pnpm openrum reset [--yes]` | Remove containers and delete every local database volume |
| `pnpm openrum reset-password --list-admins` | List instance owner/admin email addresses directly from PostgreSQL |
| `pnpm openrum reset-password --email <email>` | Reset an account password directly in PostgreSQL and revoke all active sessions |

In a single-node deployment, run the same recovery command inside the `openrum` container as `/app/openrum-server reset-password …`; in a distributed deployment, run `/app/api reset-password …` in the `openrum-api` Deployment. See [members and accounts](https://openrum.dev/docs/product/members-and-accounts/) for the full commands.

## License

[MIT](LICENSE).
