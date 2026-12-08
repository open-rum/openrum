<p align="center">
  <img src="apps/site/public/favicon.svg" width="72" height="72" alt="OpenRUM signal monster" />
</p>

<h1 align="center">OpenRUM</h1>

<p align="center">
  <strong>See every real visit.</strong><br />
  Open-source frontend monitoring for errors, performance, APIs, logs and user behavior.
</p>

<p align="center">
  <a href="https://openrum.netlify.app/">Website</a> ·
  <a href="https://openrum.netlify.app/docs/">Documentation</a> ·
  <a href="#quickstart">Quickstart</a> ·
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

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

**OpenRUM** is an open-source, self-hostable frontend monitoring platform built for high throughput and fast investigation. Follow JavaScript errors, Core Web Vitals, API latency, structured logs and conversion funnels across real user Sessions.

> **Alpha:** OpenRUM is under active development. Expect schema and API changes before `1.0.0`.

## What you can do

| Area                         | Capabilities                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Errors and investigation** | Group JavaScript errors into Issues, map stack frames with Source Maps, and inspect the surrounding Session timeline.    |
| **Performance and APIs**     | Track Core Web Vitals, route performance, request latency and API failures.                                              |
| **Product analytics**        | Explore Page Views, visitors, acquisition, devices and browsers; analyze Custom Events, funnels, paths and retention.    |
| **Logs**                     | Search structured browser logs by severity, user or Session, and follow them into related observations.                  |
| **Dashboards and alerts**    | Build project dashboards, configure metric alerts, and deliver notifications through Feishu/Lark or Webhook.             |
| **Team access**              | Manage Organizations and roles; enable Google, GitHub, Feishu / Lark, DingTalk, WeCom, LDAP or multiple OIDC providers alongside local password sign-in. |

The Browser SDK omits raw input values, request/response bodies and headers from automatic capture. URLs are normalized and sensitive values are scrubbed. See the [privacy guide](https://openrum.netlify.app/docs/self-hosting/security/privacy/) for the capture boundaries.

## Quickstart

You need **Git**, **Docker with Compose v2**, and at least **8 GB of memory available to Docker**.

```sh
git clone https://github.com/open-rum/openrum.git
cd openrum

docker compose --env-file deploy/compose/.env.example \
  -f deploy/compose/docker-compose.yml up -d --build
```

Wait until the long-running services become healthy:

```sh
docker compose --env-file deploy/compose/.env.example \
  -f deploy/compose/docker-compose.yml ps
```

If you work from a clone with Go installed, `pnpm openrum up` does the same and waits for readiness. Open **[http://127.0.0.1:4173](http://127.0.0.1:4173)** to complete first-time setup, create your owner account, and sign in. Optional integrations (email service, object storage, external sign-in and retention) can be configured during setup or skipped and changed later.

To stop the stack while keeping its data:

```sh
docker compose --env-file deploy/compose/.env.example \
  -f deploy/compose/docker-compose.yml down
```

This stack uses example credentials and single-node dependencies for local evaluation. For a real deployment, follow [single-host Docker](https://openrum.netlify.app/docs/self-hosting/docker-production/) or [Kubernetes / Helm](https://openrum.netlify.app/docs/getting-started/production-deployment/). For port conflicts or startup failures, see the [local quickstart troubleshooting](docs/quickstart.md#troubleshooting).

## Connect your first project

Create a Project in the Console, add your application's origin to its allowed origins, and copy the client DSN. Install [`@openrum/browser`](https://www.npmjs.com/package/@openrum/browser) from npm or load the SDK served directly by your Instance:

```html
<script src="http://127.0.0.1:4173/api/v1/sdk/browser/0.1.3/openrum.min.js"></script>
<script>
  OpenRUM.init({
    dsn: "PASTE_YOUR_PROJECT_DSN",
    environment: "development",
  });
</script>
```

Replace the DSN with the value from your Project. For a deployed website, use your Instance's HTTPS SDK URL or the npm package. See the [Browser SDK guide](https://openrum.netlify.app/docs/sdk/browser/) for asynchronous loading, framework integration and verification. A runnable React + Vite example is available in [examples/react-vite](examples/react-vite).

## Documentation

| Task                               | Guide                                                                                                                                                                         |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Choose an installation path        | [Getting started](https://openrum.netlify.app/docs/)                                                                                                                          |
| Connect your frontend              | [Browser SDK](https://openrum.netlify.app/docs/sdk/browser/) · [React](https://openrum.netlify.app/docs/sdk/browser/react/) · [Next.js](https://openrum.netlify.app/docs/sdk/browser/nextjs/) · [Astro](https://openrum.netlify.app/docs/sdk/browser/astro/) |
| Configure login and email          | [Sign-in methods](https://openrum.netlify.app/docs/getting-started/sign-in/) · [Email service](https://openrum.netlify.app/docs/self-hosting/email/) |
| Deploy and operate an Instance     | [Self-hosting](https://openrum.netlify.app/docs/self-hosting/overview/) · [Backup and restore](https://openrum.netlify.app/docs/self-hosting/backup-restore/)                 |
| Upload Source Maps                 | [Source Map integration](https://openrum.netlify.app/docs/sdk/source-maps/) · [CLI reference](https://openrum.netlify.app/docs/reference/cli/)                                |
| Configure services and SDK options | [Configuration reference](https://openrum.netlify.app/docs/reference/configuration/) · [SDK options](https://openrum.netlify.app/docs/reference/sdk-options/)                 |

## Architecture

The TypeScript Browser SDK sends Events through Go Ingest, Kafka and the Consumer into ClickHouse. The React Console queries those Events through the Go API.

| Component                             | Role                                                         |
| ------------------------------------- | ------------------------------------------------------------ |
| React, TypeScript, Vite and daisyUI   | Console and project analysis                                 |
| Go API, Ingest, Consumer and Worker   | Authentication, event intake, processing and background jobs |
| ClickHouse                            | Events and analytical queries                                |
| PostgreSQL                            | Users, Projects and configuration                            |
| Kafka and Redis                       | Ingestion buffering, quotas and temporary state              |
| Optional OSS or S3-compatible storage | Source Map artifacts                                         |

Read the [architecture guide](https://openrum.netlify.app/docs/self-hosting/architecture/) for the full event path and dependency responsibilities.

## Develop and contribute

Source development requires **Node.js 24**, **pnpm 11.11**, **Go 1.26** and Docker. From the repository root:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm openrum dev
```

This runs the unified `/app/openrum-server` backend (`openrum-server`, `:8080`) and the standalone Console Vite dev server (`apps/web`, `:4173`) from source, with PostgreSQL, ClickHouse, Kafka and Redis in containers. See [local development](https://openrum.netlify.app/docs/getting-started/local-development/) for service commands and troubleshooting.

Bug reports, documentation, tests and code are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md), discuss substantial changes in [GitHub Issues](https://github.com/open-rum/openrum/issues), and run `pnpm run check` before opening a pull request. For documentation changes, also run `pnpm site:check`.

Report vulnerabilities privately using the [security reporting guide](https://openrum.netlify.app/docs/self-hosting/security/vulnerability-reporting/).

## Packages and releases

OpenRUM publishes four independently versioned release targets:

| Artifact | Latest version | Tag format | Links | Purpose |
| --- | --- | --- | --- | --- |
| **OpenRUM Product** | [![Release](https://img.shields.io/github/v/release/open-rum/openrum?filter=v*&label=release)](https://github.com/open-rum/openrum/releases) | `v*` | [Releases](https://github.com/open-rum/openrum/releases) · [Container image](https://github.com/open-rum/openrum/pkgs/container/openrum) · [Helm chart](https://github.com/open-rum/openrum/pkgs/container/charts%2Fopenrum) · [Deploy guide](https://openrum.netlify.app/docs/getting-started/production-deployment/) | Go backend services (`api`, `ingest`, `consumer`, `worker`, `migrate`), React Console and bundled Browser SDK |
| **`@openrum/browser`** | [![npm](https://img.shields.io/npm/v/@openrum/browser?label=npm)](https://www.npmjs.com/package/@openrum/browser) | `browser-v*` | [npm](https://www.npmjs.com/package/@openrum/browser) · [Source](packages/browser-sdk) · [README](packages/browser-sdk/README.md) · [Docs](https://openrum.netlify.app/docs/sdk/browser/) | Lightweight Browser RUM SDK for errors, Web Vitals, APIs, logs and user analytics |
| **`@openrum/sourcemap`** | [![npm](https://img.shields.io/npm/v/@openrum/sourcemap?label=npm)](https://www.npmjs.com/package/@openrum/sourcemap) | `sourcemap-v*` | [npm](https://www.npmjs.com/package/@openrum/sourcemap) · [Source](packages/sourcemap) · [README](packages/sourcemap/README.md) · [Docs](https://openrum.netlify.app/docs/sdk/source-maps/) | Source Map upload library and Vite plugin (`@openrum/sourcemap/vite`) |
| **`@openrum/cli`** | [![npm](https://img.shields.io/npm/v/@openrum/cli?label=npm)](https://www.npmjs.com/package/@openrum/cli) | `cli-v*` | [npm](https://www.npmjs.com/package/@openrum/cli) · [Source](packages/cli) · [README](packages/cli/README.md) · [Docs](https://openrum.netlify.app/docs/reference/cli/) | `openrum` CLI for uploading Source Maps in CI and driving the local dev stack |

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

See the [CLI reference](https://openrum.netlify.app/docs/reference/cli/) for every option and CI examples.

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

In Docker Compose or Kubernetes deployments, run the same recovery command directly inside the API container: `/app/api reset-password --list-admins` or `/app/api reset-password --email <email>`.

## License

[MIT](LICENSE).
