<p align="center">
  <img src="apps/site/public/favicon.svg" width="76" height="76" alt="OpenRUM signal monster" />
</p>

<h1 align="center">OpenRUM</h1>

<p align="center">
  <strong>See every real visit.</strong><br />
  Open-source, self-hosted Real User Monitoring (RUM) for <strong>Web, iOS, Android, React Native, and WeChat Mini Programs</strong> —<br />
  high-throughput, lightweight, and AI-ready with built-in MCP.
</p>

<p align="center">
  <a href="https://openrum.dev/">Website</a> ·
  <a href="https://openrum.dev/playground/?lang=en"><strong>Live Playground</strong></a> ·
  <a href="https://openrum.dev/docs/">Documentation</a> ·
  <a href="#supported-platforms">Platforms</a> ·
  <a href="#self-hosting">Self-Hosting</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="#ai-debugging-with-mcp">MCP</a> ·
  <a href="https://github.com/open-rum/openrum/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/open-rum/openrum/actions/workflows/ci.yml"><img src="https://github.com/open-rum/openrum/actions/workflows/ci.yml/badge.svg" alt="CI status" /></a>
  <a href="https://github.com/open-rum/openrum/releases"><img src="https://img.shields.io/github/v/release/open-rum/openrum?filter=v*&amp;label=release" alt="Latest release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT License" /></a>
  <a href="https://openrum.dev/playground/?lang=en"><img src="https://img.shields.io/badge/Live_Demo-Try_now-16a34a" alt="Live demo" /></a>
  <a href="https://openrum.dev/docs/product/mcp/"><img src="https://img.shields.io/badge/MCP-17_Read--Only_Tools-8b5cf6" alt="MCP AI Ready" /></a>
  <a href="https://github.com/open-rum/openrum/pkgs/container/openrum"><img src="https://ghcr-badge.egpl.dev/open-rum/openrum/size?tag=0.7.3&amp;label=Docker%20amd64&amp;color=%232496ED" alt="Compressed Linux amd64 image size" /></a> <!-- versions.json:openrum -->
</p>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <a href="https://openrum.dev/playground/?lang=en">
    <img src="https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/dashboard-dark-en-1920.webp" alt="OpenRUM Console dashboard showing sessions, error rate, API failure rate, LCP P75, and traffic breakdowns" width="100%" />
  </a>
</p>

<p align="center">
  <sub>Click the screenshot to explore the interactive <a href="https://openrum.dev/playground/?lang=en">Live Playground</a> with sample data. OpenRUM is currently in <strong>Alpha</strong> — expect schema and API changes before <code>1.0.0</code>.</sub>
</p>

---

## Console preview

Click any view to open the full-resolution screenshot, or try the live [Playground](https://openrum.dev/playground/?lang=en).

| Realtime map & event stream | Issue details & symbolicated stack |
| :---: | :---: |
| [![Live world activity map and event stream][realtime-preview]][realtime-full] | [![Error frequency and symbolicated source code][issue-detail-preview]][issue-detail-full] |
| **Performance & Core Web Vitals** | **Session timeline** |
| [![Core Web Vitals and route performance][performance-preview]][performance-full] | [![Session timeline grouped by page and API latency][session-detail-preview]][session-detail-full] |

[realtime-preview]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/realtime-dark-en-960.webp
[realtime-full]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/realtime-dark-en-2880.webp
[issue-detail-preview]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/issue-detail-dark-en-960.webp
[issue-detail-full]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/issue-detail-dark-en-2880.webp
[performance-preview]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/performance-dark-en-960.webp
[performance-full]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/performance-dark-en-2880.webp
[session-detail-preview]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/session-detail-dark-en-960.webp
[session-detail-full]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/session-detail-dark-en-2880.webp

## Supported platforms

All five client SDKs speak the same **Envelope V1** protocol, share one self-hosted pipeline and Console, and support W3C `traceparent` propagation so frontend and mobile requests connect cleanly to existing backend tracers (OpenTelemetry, Jaeger, Tempo, SkyWalking).

| Platform | SDK | Key capabilities | Symbolication | Docs |
| --- | --- | --- | --- | --- |
| **Web** | [`@openrum/browser`](https://www.npmjs.com/package/@openrum/browser) | Core Web Vitals, JS errors, **error-driven Session Replay**, API & resource timing, logs, behavior analytics; React, Vue, Next.js, Nuxt & Astro | Source Maps (Vite plugin / CLI) | [Guide](https://openrum.dev/docs/sdk/browser/) |
| **iOS** | [`open-rum/openrum-ios`](https://github.com/open-rum/openrum-ios) | iOS 15+, SwiftUI & UIKit, zero third-party deps, `NSException`/POSIX crashes, MetricKit, App Hang watchdog, cold/warm start & ProMotion frames, `PrivacyInfo.xcprivacy` | dSYM | [Guide](https://openrum.dev/docs/sdk/ios/) |
| **Android** | [`open-rum/openrum-android`](https://github.com/open-rum/openrum-android) | API 21+, Kotlin & Java, crash-safe disk queue, dual ANR detection, OkHttp interceptor, cold/warm launch & slow/frozen frames | ProGuard / R8 | [Guide](https://openrum.dev/docs/sdk/android/) |
| **React Native** | [`@openrum/react-native`](https://www.npmjs.com/package/@openrum/react-native) | Monitor iOS & Android from one project, Expo Go ready, JS errors & API tracking, opt-in native crash bridge | Hermes Source Maps | [Guide](https://openrum.dev/docs/sdk/react-native/) |
| **WeChat Mini Program** | [`@openrum/wechat-miniprogram`](packages/wechat-miniprogram-sdk) | Zero runtime deps (`< 20 KiB` gzip), auto `Page` & `wx.request` instrumentation, entry scene (`wx.scene`) & runtime analysis; Taro & uni-app ready | Main & subpackage Source Maps | [Guide](https://openrum.dev/docs/sdk/wechat-miniprogram/) |

### Quick SDK setup

Create a project in the Console, copy its client DSN, and initialize the SDK. For Web, install [`@openrum/browser`](https://www.npmjs.com/package/@openrum/browser) from npm or load the bundle served by your instance (see the runnable [examples/react-vite](examples/react-vite) app):

<!-- versions.json:browser start -->
```html
<script src="https://rum.example.com/sdk/browser/0.3.1/openrum.min.js"></script>
<script>
  OpenRUM.init({
    dsn: "PASTE_YOUR_PROJECT_DSN",
    environment: "production",
  });
</script>
```
<!-- versions.json:end -->

<details>
<summary>Show iOS, Android, React Native, and WeChat Mini Program snippets</summary>

**iOS (Swift Package Manager)** — add `https://github.com/open-rum/openrum-ios.git`:

```swift
import OpenRUM

OpenRUM.start { options in
    options.dsn = "https://YOUR_PUBLIC_KEY@rum.example.com/ingest/v1/envelope"
    options.environment = "production"
    options.tracePropagationTargets = ["api.example.com"]
}
```

**Android (Gradle)** — add `dev.openrum:openrum-android:0.1.0`:

```kotlin
import dev.openrum.android.OpenRUM

OpenRUM.init(this) {
    dsn = "https://YOUR_PUBLIC_KEY@rum.example.com/ingest/v1/envelope"
    environment = "production"
    release = BuildConfig.VERSION_NAME
    dist = BuildConfig.VERSION_CODE.toString()
}
```

**React Native** — `pnpm add @openrum/react-native`:

```ts
import { init } from "@openrum/react-native";

init({
  dsn: "https://YOUR_PUBLIC_KEY@rum.example.com/ingest/v1/envelope",
  environment: __DEV__ ? "development" : "production",
});
```

**WeChat Mini Program** — call at the top of `app.js` before `App({})`:

```js
import { init } from "@openrum/wechat-miniprogram";

init({
  dsn: "https://YOUR_PUBLIC_KEY@rum.example.com/ingest/v1/envelope",
  release: "1.0.0",
  tracePropagationTargets: ["api.example.com"],
});
```

</details>

## What you can do

| Area | Capabilities |
| --- | --- |
| **Errors & symbolication** | Group JS, mobile crash, ANR, and Mini Program errors into Issues; restore original frames with Source Maps, dSYM, ProGuard/R8, or Hermes mappings and detect release regressions. |
| **Web Session Replay** | Capture privacy-masked DOM replays around Web errors so engineers can inspect what happened right before a failure ([Session Replay guide](https://openrum.dev/docs/sdk/browser/session-replay/)). |
| **Performance & APIs** | Track Core Web Vitals, route performance, mobile cold/warm launch and frame vitals, WeChat entry scenes, API latency, failures, and W3C `traceparent` links. |
| **Product analytics** | Explore Page Views, visitors, acquisition, devices, and browsers; build Custom Events, funnels, user journeys, and retention analyses. |
| **Logs & sessions** | Search structured client logs by severity, user, or session, and jump straight into the full session timeline. |
| **Dashboards & alerts** | Build custom project dashboards, set metric alert rules, and route notifications to **Feishu / Lark, DingTalk, Slack, or signed Webhooks**. |
| **AI debugging (MCP)** | Connect Claude Code, Cursor, or VS Code Copilot over Streamable HTTP with a scoped personal access token. |
| **Cost guardrails & SSO** | Tune per-project sampling and rate limits; automatic storage-pressure downsampling protects ClickHouse disks. Manage organizations and roles with Google, GitHub, Feishu / Lark, DingTalk, WeCom, LDAP, or multiple OIDC providers. |

> **Privacy by default:** SDKs omit raw input values, request/response bodies, and headers unless explicitly opted in per endpoint. URLs are normalized and sensitive values are scrubbed. See the [privacy guide](https://openrum.dev/docs/self-hosting/security/privacy/).

## AI debugging with MCP

OpenRUM serves a remote [Model Context Protocol](https://modelcontextprotocol.io/) endpoint at `https://<your-openrum-host>/mcp`. Create a personal access token under **Settings → Account → Access tokens**, then add the server to your AI tool. For Claude Code:

```sh
claude mcp add --transport http openrum https://openrum.example.com/mcp \
  --header "Authorization: Bearer orpat_your_token"
```

Cursor and other Streamable HTTP clients use the same URL and `Authorization` header. All **17 tools are read-only**: search Issues and logs, inspect session timelines, rank failed API endpoints and slow/failing static resources, and query catalog metrics, funnels, and journeys. Tokens stay scoped to one Organization, optional selected Projects, and never exceed their owner's role. See the [MCP guide](https://openrum.dev/docs/product/mcp/) for Cursor setup and the full tool list.

## Benchmarks

Single-host stepped load test (unified app container + standalone ClickHouse sharing an 8 vCPU / 15.6 GiB Docker VM, 180 s per tier, realistic event mix with 10 QPS of concurrent Console queries):

| Target | Ingest P95 | Query P95 | Backlog drained after load | Lost or duplicated events |
| --- | --- | --- | --- | --- |
| 10,000 events/s (~864M/day) | 56 ms | 127 ms | 0.07 s (no backlog) | 0 |
| 12,000 events/s (~1.04B/day) | 89 ms | 155 ms | 2.2 s | 0 |
| 15,000 events/s (~1.30B/day) | 85 ms | 181 ms | 13.1 s | 0 |

`10,000 events/s` is the recommended planning baseline for an 8C16G host. These are synthetic runs on one development machine, not a production certification. See [Benchmarks and methodology](https://openrum.dev/docs/reference/benchmarks/) for hardware, resource usage, and reproduction steps.

## Self-hosting

Every release publishes multi-arch container images (`ghcr.io/open-rum/openrum`, `linux/amd64` and `linux/arm64`), the Helm chart (`oci://ghcr.io/open-rum/charts/openrum`), and a standalone single-host bundle (`openrum-compose-<version>.tar.gz`) — no source checkout required.

### Single-node quick install (Linux + Docker Compose v2)

```sh
curl -fsSL https://openrum.dev/install.sh | sh
```

The installer verifies the release bundle checksum, generates credentials in `.env.production`, configures automatic HTTPS (or your existing reverse proxy), and waits for health checks. Pass `--no-start` (`curl -fsSL https://openrum.dev/install.sh | sh -s -- --no-start`) to inspect files before starting.

### Choose a deployment path

| | Single-node (Docker Compose) | Distributed (Kubernetes + Helm) |
| --- | --- | --- |
| **Best for** | Fast setup and minimal operations on one Linux server | Multi-replica failover and independent per-service scaling |
| **App services** | One unified app container (`openrum`) with automatic HTTPS | Separate Deployments for `api`, `ingest`, `consumer`, `worker`, `web`, plus migration job |
| **Data services** | PostgreSQL, ClickHouse, Kafka, and Redis on the same host | Bring your own PostgreSQL, ClickHouse, and Kafka; bundled or external Redis |
| **Start with** | [Single-node guide](https://openrum.dev/docs/self-hosting/docker-production/) | [Deployment preparation](https://openrum.dev/docs/getting-started/production-deployment/) · [Helm operations](https://openrum.dev/docs/self-hosting/helm-configuration/) |

Review the [production go-live checklist](https://openrum.dev/docs/self-hosting/go-live-checklist/) before sending real user traffic.

## Architecture

Multi-platform SDKs send Envelope V1 payloads to Go Ingest, which buffers through Kafka and writes via the Go Consumer into ClickHouse. The React Console and MCP clients query through the Go API, serving overview, trend, and ranking views from pre-aggregated ClickHouse materialized views.

| Component | Role |
| --- | --- |
| **Client SDKs** (TypeScript, Swift, Kotlin) | Web, iOS, Android, React Native, and WeChat Mini Program capture |
| **Go** (`api`, `ingest`, `consumer`, `worker`) | Authentication, intake, stream processing, alerts, and background jobs |
| **React, TypeScript, Vite & daisyUI** | Console UI and interactive Playground |
| **ClickHouse** | Raw events, materialized rollups, and analytical queries |
| **PostgreSQL** | Users, organizations, projects, rules, and configuration |
| **Kafka & Redis** | Ingestion buffering, rate limits, and ephemeral state |
| **Optional OSS / S3-compatible storage** | Source Map, dSYM, and ProGuard symbol artifacts |

Read the [architecture guide](https://openrum.dev/docs/self-hosting/architecture/) for the complete data path and dependency responsibilities.

## Packages and releases

| Artifact | Latest | Distribution / Tag | Links |
| --- | --- | --- | --- |
| **OpenRUM Product** | [![Release](https://img.shields.io/github/v/release/open-rum/openrum?filter=v*&amp;label=release)](https://github.com/open-rum/openrum/releases) | `v*` · Container / Helm / Compose | [Releases](https://github.com/open-rum/openrum/releases) · [Image](https://github.com/open-rum/openrum/pkgs/container/openrum) · [Helm chart](https://github.com/open-rum/openrum/pkgs/container/charts%2Fopenrum) |
| **`@openrum/browser`** | [![npm](https://img.shields.io/npm/v/@openrum/browser?label=npm)](https://www.npmjs.com/package/@openrum/browser) [![gzip](https://img.shields.io/bundlejs/size/@openrum/browser?label=gzip&amp;color=CB3837)](https://bundlejs.com/?q=@openrum/browser) | `browser-v*` | [npm](https://www.npmjs.com/package/@openrum/browser) · [Source](packages/browser-sdk) · [Docs](https://openrum.dev/docs/sdk/browser/) |
| **`@openrum/react-native`** | [![npm](https://img.shields.io/npm/v/@openrum/react-native?label=npm)](https://www.npmjs.com/package/@openrum/react-native) | `react-native-v*` | [npm](https://www.npmjs.com/package/@openrum/react-native) · [Source](packages/react-native-sdk) · [Docs](https://openrum.dev/docs/sdk/react-native/) |
| **`@openrum/wechat-miniprogram`** | `0.1.0` (source) | Workspace package | [Source](packages/wechat-miniprogram-sdk) · [Docs](https://openrum.dev/docs/sdk/wechat-miniprogram/) | <!-- versions.json:wechatMiniProgram -->
| **`openrum-ios`** | [![Release](https://img.shields.io/github/v/release/open-rum/openrum-ios?label=SPM)](https://github.com/open-rum/openrum-ios/releases) | Swift Package / CocoaPods | [Repo](https://github.com/open-rum/openrum-ios) · [Docs](https://openrum.dev/docs/sdk/ios/) |
| **`openrum-android`** | [![Release](https://img.shields.io/github/v/release/open-rum/openrum-android?label=Maven)](https://github.com/open-rum/openrum-android/releases) | Maven Central (`dev.openrum`) | [Repo](https://github.com/open-rum/openrum-android) · [Docs](https://openrum.dev/docs/sdk/android/) |
| **`@openrum/sourcemap`** | [![npm](https://img.shields.io/npm/v/@openrum/sourcemap?label=npm)](https://www.npmjs.com/package/@openrum/sourcemap) | `sourcemap-v*` | [npm](https://www.npmjs.com/package/@openrum/sourcemap) · [Source](packages/sourcemap) · [Docs](https://openrum.dev/docs/sdk/source-maps/) |
| **`@openrum/cli`** | [![npm](https://img.shields.io/npm/v/@openrum/cli?label=npm)](https://www.npmjs.com/package/@openrum/cli) | `cli-v*` | [npm](https://www.npmjs.com/package/@openrum/cli) · [Source](packages/cli) · [Docs](https://openrum.dev/docs/reference/cli/) |

<details>
<summary>Versioning policy &amp; CLI reference (<code>@openrum/cli</code> and <code>pnpm openrum</code>)</summary>

### Versioning policy

- **Semantic Versioning (`0.x.y` Alpha):** All targets follow SemVer. During `0.x` Alpha, `minor` bumps (`0.x.0`) may include breaking API or schema changes (marked with `!` / `BREAKING CHANGE` in release notes), while `patch` bumps (`0.x.y`) deliver fixes and backwards-compatible features. Strict major-version guarantees begin at `1.0.0`.
- **Independent cadence:** Each target advances its version only when its own files change, so SDK packages, CLI, and the Product image/Helm chart do not have to share the exact same version number.
- **Compatibility:** Telemetry and symbol uploads communicate over versioned HTTP contracts; PostgreSQL and ClickHouse migrations follow an Expand-First policy. See [releasing.md](docs/operations/releasing.md).

### Application projects (`@openrum/cli`)

Upload hidden Source Maps in CI:

```sh
pnpm add -D @openrum/cli

OPENRUM_BASE_URL=https://rum.example.com \
OPENRUM_PROJECT_ID=00000000-0000-4000-8000-000000000000 \
OPENRUM_RELEASE=storefront@1.8.0 \
OPENRUM_UPLOAD_TOKEN=orut_... \
pnpm exec openrum sourcemaps upload --out-dir dist --url-prefix static/app/
```

See the [CLI reference](https://openrum.dev/docs/reference/cli/) for all options, including dSYM and ProGuard uploads.

### Repository local stack (`pnpm openrum`)

Inside a clone of this repository, `pnpm openrum <command>` drives the Go stack manager (`cmd/openrum`) using `deploy/compose/.env` (falling back to `.env.example`):

| Command | Description |
| --- | --- |
| `pnpm openrum dev` | Run backend (`:8080`) and Console (`:4173`, Vite HMR) from host source; run Postgres, ClickHouse, Kafka, and Redis in Docker |
| `pnpm openrum up` | Run the unified `openrum` container, web proxy, and dependencies in Docker |
| `pnpm openrum status` | Show container/host process status and health readiness |
| `pnpm openrum logs [service]` | Follow logs for all services or one service |
| `pnpm openrum restart <service>` | Restart one service (recompiles backend when restarting `openrum`) |
| `pnpm openrum stop` / `down` | Stop or remove containers while keeping database volumes |
| `pnpm openrum reset [--yes]` | Remove containers and delete local database volumes |
| `pnpm openrum reset-password --list-admins` | List instance owner/admin email addresses from PostgreSQL |
| `pnpm openrum reset-password --email <email>` | Reset an account password and revoke active sessions |

In production, run the recovery command as `/app/openrum-server reset-password …` (single-node) or `/app/api reset-password …` (distributed). See [members and accounts](https://openrum.dev/docs/product/members-and-accounts/).

</details>

## Develop and contribute

To run OpenRUM from source on macOS, Linux, or Windows (WSL), you need **Node.js 24**, **pnpm 11.11** (via Corepack), **Go 1.26**, and **Docker Compose v2** (with at least 8 GB memory allocated to Docker):

```sh
git clone https://github.com/open-rum/openrum.git
cd openrum
corepack enable
pnpm install --frozen-lockfile
pnpm openrum dev
```

Open **[http://127.0.0.1:4173](http://127.0.0.1:4173)** to complete `/setup`, create a project, and click the floating flask button (**Generate test data**) at the bottom-right of the Console to send sample traffic through the real ingest pipeline. Keep the local stack private (local Compose uses example database passwords). See [local development](https://openrum.dev/docs/getting-started/local-development/) for port overrides, `pnpm openrum up`, tests, and troubleshooting.

Bug reports, documentation, tests, and code are welcome:

- Read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and discuss substantial changes in [GitHub Issues](https://github.com/open-rum/openrum/issues).
- Run `pnpm run check` before opening a pull request (plus `pnpm run site:check` for documentation or site changes).
- Report security vulnerabilities privately via the [security reporting guide](https://openrum.dev/docs/self-hosting/security/vulnerability-reporting/).

## Documentation

| Topic | Guides |
| --- | --- |
| **Product & AI** | [Features overview](https://openrum.dev/docs/product/) · [Behavior analytics](https://openrum.dev/docs/product/analytics/explorations/) · [MCP for AI tools](https://openrum.dev/docs/product/mcp/) |
| **Client SDKs** | [Browser](https://openrum.dev/docs/sdk/browser/) · [Session Replay](https://openrum.dev/docs/sdk/browser/session-replay/) · [iOS](https://openrum.dev/docs/sdk/ios/) · [Android](https://openrum.dev/docs/sdk/android/) · [React Native](https://openrum.dev/docs/sdk/react-native/) · [WeChat Mini Program](https://openrum.dev/docs/sdk/wechat-miniprogram/) |
| **Self-hosting** | [Overview](https://openrum.dev/docs/self-hosting/overview/) · [Sign-in methods](https://openrum.dev/docs/getting-started/sign-in/) · [Backup & restore](https://openrum.dev/docs/self-hosting/backup-restore/) · [Benchmarks](https://openrum.dev/docs/reference/benchmarks/) |
| **References** | [Source Maps](https://openrum.dev/docs/sdk/source-maps/) · [CLI reference](https://openrum.dev/docs/reference/cli/) · [Configuration](https://openrum.dev/docs/reference/configuration/) · [SDK options](https://openrum.dev/docs/reference/sdk-options/) |

## License

[MIT](LICENSE).
