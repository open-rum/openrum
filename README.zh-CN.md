<p align="center">
  <img src="apps/site/public/favicon.svg" width="76" height="76" alt="OpenRUM 信号小怪" />
</p>

<h1 align="center">OpenRUM</h1>

<p align="center">
  <strong>看清每一次真实访问。</strong><br />
  开源、可自托管的多端真实用户监控（RUM）平台，覆盖 <strong>Web、iOS、Android、React Native 与微信小程序</strong>——<br />
  高吞吐、轻量，内置 MCP、面向 AI 排障工作流。
</p>

<p align="center">
  <a href="https://openrum.dev/zh/">官网</a> ·
  <a href="https://openrum.dev/playground/?lang=zh"><strong>在线体验</strong></a> ·
  <a href="https://openrum.dev/zh/docs/">文档</a> ·
  <a href="#支持平台">支持平台</a> ·
  <a href="#自托管部署">自托管部署</a> ·
  <a href="#性能基准">性能基准</a> ·
  <a href="#ai-排障接入mcp">MCP</a> ·
  <a href="https://github.com/open-rum/openrum/issues">反馈问题</a>
</p>

<p align="center">
  <a href="https://github.com/open-rum/openrum/actions/workflows/ci.yml"><img src="https://github.com/open-rum/openrum/actions/workflows/ci.yml/badge.svg" alt="CI 状态" /></a>
  <a href="https://github.com/open-rum/openrum/releases"><img src="https://img.shields.io/github/v/release/open-rum/openrum?filter=v*&amp;label=release" alt="最新发布版本" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT 许可证" /></a>
  <a href="https://openrum.dev/playground/?lang=zh"><img src="https://img.shields.io/badge/Live_Demo-Try_now-16a34a" alt="在线体验" /></a>
  <a href="https://openrum.dev/zh/docs/product/mcp/"><img src="https://img.shields.io/badge/MCP-17_Read--Only_Tools-8b5cf6" alt="MCP · AI Ready" /></a>
  <a href="https://github.com/open-rum/openrum/pkgs/container/openrum"><img src="https://ghcr-badge.egpl.dev/open-rum/openrum/size?tag=0.7.4&amp;label=Docker%20amd64&amp;color=%232496ED" alt="Linux amd64 镜像压缩体积" /></a> <!-- versions.json:openrum -->
</p>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

<p align="center">
  <a href="https://openrum.dev/playground/?lang=zh">
    <img src="https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/dashboard-dark-1920.webp" alt="OpenRUM 控制台仪表盘：展示会话数、错误率、API 失败率、LCP P75 核心指标及访问与设备分布" width="100%" />
  </a>
</p>

<p align="center">
  <sub>点击截图即可进入交互式 <a href="https://openrum.dev/playground/?lang=zh">在线体验（Playground）</a>，无需部署即可浏览演示数据。项目当前处于 <strong>Alpha 阶段</strong>，<code>1.0.0</code> 发布前数据结构与 API 仍可能调整。</sub>
</p>

---

## 控制台预览

点击任意截图查看大图，或在 [Playground](https://openrum.dev/playground/?lang=zh) 中使用演示数据体验完整控制台。

| 全球实时观测与事件流 | 错误详情与源码堆栈还原 |
| :---: | :---: |
| [![全球实时访问地图与动态事件流][realtime-preview]][realtime-full] | [![错误次数趋势与还原后的出错源码][issue-detail-preview]][issue-detail-full] |
| **性能与 Core Web Vitals** | **会话时间线** |
| [![核心性能指标与路由表现][performance-preview]][performance-full] | [![按页面分组的会话操作时间线与接口耗时][session-detail-preview]][session-detail-full] |

[realtime-preview]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/realtime-dark-960.webp
[realtime-full]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/realtime-dark-2880.webp
[issue-detail-preview]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/issue-detail-dark-960.webp
[issue-detail-full]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/issue-detail-dark-2880.webp
[performance-preview]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/performance-dark-960.webp
[performance-full]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/performance-dark-2880.webp
[session-detail-preview]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/session-detail-dark-960.webp
[session-detail-full]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/session-detail-dark-2880.webp

## 支持平台

五大客户端 SDK 均采用统一的 **Envelope V1** 协议，共享同一套自托管后端管线与控制台，并内置 W3C `traceparent` 链路头透传，可无缝串联 OpenTelemetry、Jaeger、Tempo、SkyWalking 等现有后端链路追踪系统。

| 平台 | SDK 与文档 | 核心能力 | 符号化 |
| --- | --- | --- | --- |
| **Web 浏览器** | [`@openrum/browser`](https://www.npmjs.com/package/@openrum/browser)<br />[接入指南](https://openrum.dev/zh/docs/sdk/browser/) | Core Web Vitals、JS 错误、**错误驱动会话回放（Session Replay）**、API 与静态资源监控、日志与行为分析；支持 React / Vue / Next.js / Nuxt / Astro | Source Map（Vite / CLI） |
| **iOS** | [`open-rum/openrum-ios`](https://github.com/open-rum/openrum-ios)<br />[接入指南](https://openrum.dev/zh/docs/sdk/ios/) | iOS 15+，SwiftUI 与 UIKit，零第三方依赖；`NSException`/POSIX 崩溃、MetricKit、App Hang 卡顿、冷热启动与 ProMotion 帧率、内置 `PrivacyInfo.xcprivacy` | dSYM |
| **Android** | [`open-rum/openrum-android`](https://github.com/open-rum/openrum-android)<br />[接入指南](https://openrum.dev/zh/docs/sdk/android/) | API 21+，Kotlin / Java，崩溃安全离线磁盘队列、双机制 ANR 检测、OkHttp 拦截器、冷热启动与慢帧/冻结帧 | ProGuard / R8 |
| **React Native** | [`@openrum/react-native`](https://www.npmjs.com/package/@openrum/react-native)<br />[接入指南](https://openrum.dev/zh/docs/sdk/react-native/) | 单项目同时监控 iOS 与 Android，支持 Expo Go 开箱运行，覆盖 JS 异常与 API 监控，可选实验性原生崩溃桥 | Hermes Source Map |
| **微信小程序** | [`@openrum/wechat-miniprogram`](packages/wechat-miniprogram-sdk)<br />[接入指南](https://openrum.dev/zh/docs/sdk/wechat-miniprogram/) | 零运行时依赖（`< 20 KiB` gzip），自动代理 `Page` 与 `wx.request`，支持访问场景值（`wx.scene`）与基础库分析，兼容 Taro / uni-app | 主分包 Source Map |

### 快速接入 SDK

在控制台创建项目、复制客户端 DSN 并完成初始化。Web 项目可通过 npm 安装 [`@openrum/browser`](https://www.npmjs.com/package/@openrum/browser)，或直接加载实例自带的脚本（可运行的 React + Vite 示例见 [examples/react-vite](examples/react-vite)）：

<!-- versions.json:browser start -->
```html
<script src="https://rum.example.com/sdk/browser/0.3.2/openrum.min.js"></script>
<script>
  OpenRUM.init({
    dsn: "PASTE_YOUR_PROJECT_DSN",
    environment: "production",
  });
</script>
```
<!-- versions.json:end -->

<details>
<summary>查看 iOS、Android、React Native 与微信小程序接入示例</summary>

**iOS（Swift Package Manager）** — 添加依赖 `https://github.com/open-rum/openrum-ios.git`：

```swift
import OpenRUM

OpenRUM.start { options in
    options.dsn = "https://YOUR_PUBLIC_KEY@rum.example.com/ingest/v1/envelope"
    options.environment = "production"
    options.tracePropagationTargets = ["api.example.com"]
}
```

**Android（Gradle）** — 添加依赖 `dev.openrum:openrum-android:0.1.0`：

```kotlin
import dev.openrum.android.OpenRUM

OpenRUM.init(this) {
    dsn = "https://YOUR_PUBLIC_KEY@rum.example.com/ingest/v1/envelope"
    environment = "production"
    release = BuildConfig.VERSION_NAME
    dist = BuildConfig.VERSION_CODE.toString()
}
```

**React Native** — `pnpm add @openrum/react-native`：

```ts
import { init } from "@openrum/react-native";

init({
  dsn: "https://YOUR_PUBLIC_KEY@rum.example.com/ingest/v1/envelope",
  environment: __DEV__ ? "development" : "production",
});
```

**微信小程序** — 在 `app.js` 顶部（`App({})` 之前）初始化：

```js
import { init } from "@openrum/wechat-miniprogram";

init({
  dsn: "https://YOUR_PUBLIC_KEY@rum.example.com/ingest/v1/envelope",
  release: "1.0.0",
  tracePropagationTargets: ["api.example.com"],
});
```

</details>

## 核心能力

| 领域 | 能力说明 |
| --- | --- |
| **错误与符号化** | 将 JS、移动端崩溃、ANR 与小程序异常聚合成 Issue，通过 Source Map、dSYM、ProGuard/R8 或 Hermes 映射还原可读源码行，按版本识别回归。 |
| **Web 会话回放** | 在 Web 端报错场景下录制隐私脱敏的 DOM 回放，直观复现故障前的用户操作现场（[会话回放文档](https://openrum.dev/zh/docs/sdk/browser/session-replay/)）。 |
| **性能与 API** | 监控 Core Web Vitals、页面路由性能、移动端冷热启动与帧率、微信小程序场景值、API 耗时与失败率，以及 W3C `traceparent` 链路关联。 |
| **行为分析** | 分析访问量、访客、来源、设备与浏览器，提供自定义事件、漏斗、用户路径与留存分析。 |
| **日志与会话** | 按日志级别、用户或会话检索结构化客户端日志，并一键钻取完整会话操作时间线。 |
| **仪表盘与告警** | 自由编排项目仪表盘与指标告警规则，支持推送至 **飞书 / Lark、钉钉、Slack 与签名 Webhook**。 |
| **AI 排障（MCP）** | 通过 Streamable HTTP 与个人访问令牌接入 Claude Code、Cursor 或 VS Code Copilot，直接查询线上观测数据。 |
| **成本保护与团队 SSO** | 支持项目级动态采样与限流；ClickHouse 磁盘逼近阈值时自动降采样保护。支持组织与角色权限，以及 Google、GitHub、飞书 / Lark、钉钉、企业微信、LDAP 与多 OIDC 登录。 |

> **默认隐私保护：** 各端 SDK 默认不读取原始输入值、请求与响应正文或请求头（API 请求头与正文需按接口显式开启），URL 会自动规范化并对敏感值脱敏。完整采集边界见[隐私说明](https://openrum.dev/zh/docs/self-hosting/security/privacy/)。

## AI 排障接入（MCP）

OpenRUM 在 `https://<你的 OpenRUM 域名>/mcp` 提供远程 [Model Context Protocol](https://modelcontextprotocol.io/) 端点。在 **设置 → 账户 → 访问令牌** 中创建个人访问令牌后，即可接入你的 AI 工具。以 Claude Code 为例：

```sh
claude mcp add --transport http openrum https://openrum.example.com/mcp \
  --header "Authorization: Bearer orpat_your_token"
```

Cursor 及其他支持 Streamable HTTP 的客户端使用同样的 URL 与 `Authorization` 请求头。全部 **17 个工具均为只读**：搜索 Issue 与日志、查看会话时间线、排查失败 API 与慢加载/失败静态资源，以及查询指标、漏斗和用户路径。令牌归属单个组织，可限定至指定项目，权限严格不超过创建者角色。Cursor 配置与完整工具清单见 [AI 工具接入（MCP）](https://openrum.dev/zh/docs/product/mcp/)。

## 性能基准

单机阶梯压测（统一应用容器 + ClickHouse 单节点，所有容器共享 8 vCPU / 15.6 GiB 的 Docker 虚拟机，每档持续 180 秒，真实事件比例，同时并发 10 QPS 控制台查询）：

| 目标写入 | Ingest P95 | Query P95 | 停压后积压追平 | 丢失或重复事件 |
| --- | --- | --- | --- | --- |
| 10,000 事件/秒（约 8.64 亿/天） | 56 ms | 127 ms | 0.07 秒（无积压） | 0 |
| 12,000 事件/秒（约 10.4 亿/天） | 89 ms | 155 ms | 2.2 秒 | 0 |
| 15,000 事件/秒（约 13.0 亿/天） | 85 ms | 181 ms | 13.1 秒 | 0 |

8C16G 单机建议按 `10,000 事件/秒` 做容量规划。以上为单台开发机上的合成负载结果，不构成生产认证。硬件环境、资源占用与复现步骤见[基准测试与方法](https://openrum.dev/zh/docs/reference/benchmarks/)。

## 自托管部署

每次版本发布都会同步提供多架构容器镜像（`ghcr.io/open-rum/openrum`，支持 `linux/amd64` 与 `linux/arm64`）、Helm Chart（`oci://ghcr.io/open-rum/charts/openrum`）与独立单机部署包（`openrum-compose-<version>.tar.gz`），均无需克隆源码仓库。

### 单机一键安装（Linux + Docker Compose v2）

```sh
curl -fsSL https://openrum.dev/install.sh | sh
```

安装脚本会自动下载并校验官方部署包 SHA-256，在 `.env.production` 生成数据库密码与主密钥，配置自动 HTTPS（或对接你已有的反向代理），并等待健康检查通过。如需启动前先审阅配置，可附加 `--no-start`（`curl -fsSL https://openrum.dev/install.sh | sh -s -- --no-start`）。

### 部署方式对比

| | 单机部署（Docker Compose） | 分布式部署（Kubernetes + Helm） |
| --- | --- | --- |
| **适合场景** | 单台 Linux 服务器快速部署、运维成本最低 | 多副本高可用与各服务独立扩缩容 |
| **应用服务** | 单个统一应用容器（`openrum`），自带自动 HTTPS | `api`、`ingest`、`consumer`、`worker`、`web` 独立部署，另含迁移 Job |
| **数据服务** | PostgreSQL、ClickHouse、Kafka、Redis 与应用同机运行 | 自备 PostgreSQL、ClickHouse、Kafka；Redis 可内置或外置 |
| **从这里开始** | [单机安装指南](https://openrum.dev/zh/docs/self-hosting/docker-production/) | [部署准备](https://openrum.dev/zh/docs/getting-started/production-deployment/) · [Helm 配置与运维](https://openrum.dev/zh/docs/self-hosting/helm-configuration/) |

接入真实线上流量前，建议逐项核对[生产上线前检查清单](https://openrum.dev/zh/docs/self-hosting/go-live-checklist/)。

## 架构

多端 SDK 通过 Envelope V1 将事件发送至 Go Ingest，经 Kafka 削峰缓冲、Go Consumer 消费处理后写入 ClickHouse。React 控制台与 MCP 客户端通过 Go API 查询数据，概览、趋势与排行查询均由 ClickHouse 预聚合物化视图提供。

| 组件 | 职责 |
| --- | --- |
| **多端 SDK**（TypeScript、Swift、Kotlin） | Web、iOS、Android、React Native 与微信小程序数据采集 |
| **Go**（`api`、`ingest`、`consumer`、`worker`） | 认证鉴权、事件接入、流式处理、告警评估与后台任务 |
| **React、TypeScript、Vite 与 daisyUI** | 控制台界面与交互式 Playground |
| **ClickHouse** | 原始事件存储、预聚合物化视图与分析查询 |
| **PostgreSQL** | 用户、组织、项目、告警规则与系统配置 |
| **Kafka 与 Redis** | 采集缓冲、项目限流与临时状态 |
| **可选 OSS / S3 兼容存储** | Source Map、dSYM 与 ProGuard 符号表文件 |

完整事件链路与依赖职责见[架构说明](https://openrum.dev/zh/docs/self-hosting/architecture/)。

## 发布产物与版本说明

| 产物 | 最新版本 | 分发 / Tag | 链接 |
| --- | --- | --- | --- |
| **OpenRUM 产品本体** | [![Release](https://img.shields.io/github/v/release/open-rum/openrum?filter=v*&amp;label=release)](https://github.com/open-rum/openrum/releases) | `v*` · 容器镜像 / Helm / 单机包 | [Releases](https://github.com/open-rum/openrum/releases) · [容器镜像](https://github.com/open-rum/openrum/pkgs/container/openrum) · [Helm Chart](https://github.com/open-rum/openrum/pkgs/container/charts%2Fopenrum) |
| **`@openrum/browser`** | [![npm](https://img.shields.io/npm/v/@openrum/browser?label=npm)](https://www.npmjs.com/package/@openrum/browser) [![gzip](https://img.shields.io/bundlejs/size/@openrum/browser?label=gzip&amp;color=CB3837)](https://bundlejs.com/?q=@openrum/browser) | `browser-v*` | [npm](https://www.npmjs.com/package/@openrum/browser) · [源码](packages/browser-sdk) · [文档](https://openrum.dev/zh/docs/sdk/browser/) |
| **`@openrum/react-native`** | [![npm](https://img.shields.io/npm/v/@openrum/react-native?label=npm)](https://www.npmjs.com/package/@openrum/react-native) | `react-native-v*` | [npm](https://www.npmjs.com/package/@openrum/react-native) · [源码](packages/react-native-sdk) · [文档](https://openrum.dev/zh/docs/sdk/react-native/) |
| **`@openrum/wechat-miniprogram`** | `0.1.0`（源码内） | Workspace 包 | [源码](packages/wechat-miniprogram-sdk) · [文档](https://openrum.dev/zh/docs/sdk/wechat-miniprogram/) | <!-- versions.json:wechatMiniProgram -->
| **`openrum-ios`** | [![Release](https://img.shields.io/github/v/release/open-rum/openrum-ios?label=SPM)](https://github.com/open-rum/openrum-ios/releases) | Swift Package / CocoaPods | [仓库](https://github.com/open-rum/openrum-ios) · [文档](https://openrum.dev/zh/docs/sdk/ios/) |
| **`openrum-android`** | [![Release](https://img.shields.io/github/v/release/open-rum/openrum-android?label=Maven)](https://github.com/open-rum/openrum-android/releases) | Maven Central（`dev.openrum`） | [仓库](https://github.com/open-rum/openrum-android) · [文档](https://openrum.dev/zh/docs/sdk/android/) |
| **`@openrum/sourcemap`** | [![npm](https://img.shields.io/npm/v/@openrum/sourcemap?label=npm)](https://www.npmjs.com/package/@openrum/sourcemap) | `sourcemap-v*` | [npm](https://www.npmjs.com/package/@openrum/sourcemap) · [源码](packages/sourcemap) · [文档](https://openrum.dev/zh/docs/sdk/source-maps/) |
| **`@openrum/cli`** | [![npm](https://img.shields.io/npm/v/@openrum/cli?label=npm)](https://www.npmjs.com/package/@openrum/cli) | `cli-v*` | [npm](https://www.npmjs.com/package/@openrum/cli) · [源码](packages/cli) · [文档](https://openrum.dev/zh/docs/reference/cli/) |

<details>
<summary>版本号策略与 CLI 参考（<code>@openrum/cli</code> 与 <code>pnpm openrum</code>）</summary>

### 版本号策略

- **语义化版本（当前处于 `0.x.y` Alpha 阶段）**：所有产物均遵循 SemVer。在 `0.x` 阶段，`minor` 升级（`0.x.0`）可能包含不兼容变更或结构调整（会在 Release Notes 顶部以 `!` / `BREAKING CHANGE` 标注），`patch` 升级（`0.x.y`）为问题修复与向后兼容的新功能；从 `1.0.0` 起严格遵循主版本兼容性承诺。
- **各目标独立发版**：仅对有改动的产物推进版本号，因此各端 SDK、CLI 与产品镜像 / Helm Chart 无需强行对齐版本号。
- **兼容性策略**：上报与符号上传均围绕版本化 HTTP 协议演进；PostgreSQL 与 ClickHouse 迁移遵循 Expand-First 原则以支持平滑升级与安全回滚。完整发版流程见[发版指南](docs/operations/releasing.md)。

### 业务项目 / CI 使用（`@openrum/cli`）

在构建流水线中上传隐藏 Source Map：

```sh
pnpm add -D @openrum/cli

OPENRUM_BASE_URL=https://rum.example.com \
OPENRUM_PROJECT_ID=00000000-0000-4000-8000-000000000000 \
OPENRUM_RELEASE=storefront@1.8.0 \
OPENRUM_UPLOAD_TOKEN=orut_... \
pnpm exec openrum sourcemaps upload --out-dir dist --url-prefix static/app/
```

完整参数及 dSYM / ProGuard 上传示例见 [CLI 参考文档](https://openrum.dev/zh/docs/reference/cli/)。

### 仓库本地开发栈（`pnpm openrum`）

在本仓库目录运行 `pnpm openrum <command>` 会调用 Go 本地栈管理工具（`cmd/openrum`），读取 `deploy/compose/.env`（不存在时回退至 `.env.example`）：

| 命令 | 说明 |
| --- | --- |
| `pnpm openrum dev` | 宿主机从源码运行统一后端（`:8080`）与控制台（`:4173`，Vite HMR），PostgreSQL / ClickHouse / Kafka / Redis 跑在 Docker 中 |
| `pnpm openrum up` | 统一应用容器（`openrum`）、Web 反代与依赖全部以容器方式启动 |
| `pnpm openrum status` | 查看各容器与宿主机进程状态及就绪情况 |
| `pnpm openrum logs [service]` | 实时跟踪全部或单个服务的日志 |
| `pnpm openrum restart <service>` | 重启指定服务（重启 `openrum` 时自动重新编译 Go 后端） |
| `pnpm openrum stop` / `down` | 停止或移除容器，保留本地数据库数据卷 |
| `pnpm openrum reset [--yes]` | 移除容器并删除所有本地数据库数据卷 |
| `pnpm openrum reset-password --list-admins` | 直接从 PostgreSQL 列出当前实例管理员邮箱 |
| `pnpm openrum reset-password --email <email>` | 重置指定账号密码并吊销其所有活跃登录会话 |

生产环境中，单机部署可在 `openrum` 容器内执行 `/app/openrum-server reset-password …`，分布式部署可在 `openrum-api` Deployment 中执行 `/app/api reset-password …`。详见[成员与账号](https://openrum.dev/zh/docs/product/members-and-accounts/)。

</details>

## 开发与贡献

如需从源码运行本地开发环境（支持 macOS、Linux 与 Windows WSL），请准备 **Node.js 24**、**pnpm 11.11**（通过 Corepack 启用）、**Go 1.26** 以及 **Docker Compose v2**（至少为 Docker 分配 8 GB 内存）：

```sh
git clone https://github.com/open-rum/openrum.git
cd openrum
corepack enable
pnpm install --frozen-lockfile
pnpm openrum dev
```

打开 **[http://127.0.0.1:4173](http://127.0.0.1:4173)** 在 `/setup` 完成初始化，创建项目后可点击控制台右下角的悬浮烧瓶按钮（**测试数据生成器**），通过真实 ingest 链路写入测试流量。本地 Compose 使用示例数据库密码，请勿暴露到公网。端口覆盖、`pnpm openrum up`、测试与排障见[本地开发指南](https://openrum.dev/zh/docs/getting-started/local-development/)。

欢迎提交问题、改进文档、补充测试或贡献代码：

- 阅读[贡献指南](https://openrum.dev/zh/docs/contributing/)与[行为准则](CODE_OF_CONDUCT.zh-CN.md)，较大改动请先在 [GitHub Issues](https://github.com/open-rum/openrum/issues) 讨论。
- 提交 Pull Request 前运行 `pnpm run check`（修改文档或官网时请一并运行 `pnpm run site:check`）。
- 安全漏洞请通过[安全报告指南](https://openrum.dev/zh/docs/self-hosting/security/vulnerability-reporting/)私下反馈。

## 文档导航

| 主题 | 对应文档 |
| --- | --- |
| **产品与 AI** | [功能概览](https://openrum.dev/zh/docs/product/) · [行为分析](https://openrum.dev/zh/docs/product/analytics/explorations/) · [AI 工具接入（MCP）](https://openrum.dev/zh/docs/product/mcp/) |
| **客户端 SDK** | [浏览器 SDK](https://openrum.dev/zh/docs/sdk/browser/) · [Web 会话回放](https://openrum.dev/zh/docs/sdk/browser/session-replay/) · [iOS](https://openrum.dev/zh/docs/sdk/ios/) · [Android](https://openrum.dev/zh/docs/sdk/android/) · [React Native](https://openrum.dev/zh/docs/sdk/react-native/) · [微信小程序](https://openrum.dev/zh/docs/sdk/wechat-miniprogram/) |
| **自托管部署** | [自部署概览](https://openrum.dev/zh/docs/self-hosting/overview/) · [登录方式配置](https://openrum.dev/zh/docs/getting-started/sign-in/) · [备份与恢复](https://openrum.dev/zh/docs/self-hosting/backup-restore/) · [性能基准](https://openrum.dev/zh/docs/reference/benchmarks/) |
| **参考文档** | [Source Map 接入](https://openrum.dev/zh/docs/sdk/source-maps/) · [CLI 参考](https://openrum.dev/zh/docs/reference/cli/) · [配置参考](https://openrum.dev/zh/docs/reference/configuration/) · [SDK 选项](https://openrum.dev/zh/docs/reference/sdk-options/) |

## 许可证

[MIT](LICENSE)。
