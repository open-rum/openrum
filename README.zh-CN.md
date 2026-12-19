<p align="center">
  <img src="apps/site/public/favicon.svg" width="72" height="72" alt="OpenRUM 信号小怪" />
</p>

<h1 align="center">OpenRUM</h1>

<p align="center">
  <strong>看清每一次真实访问。</strong><br />
  开源、可自托管的前端监控（RUM）平台——高吞吐、轻量，内置 MCP、面向 AI 工作流。
</p>

<p align="center">
  <a href="https://openrum.dev/zh/">官网</a> ·
  <a href="https://openrum.dev/zh/docs/">文档</a> ·
  <a href="#快速启动">快速启动</a> ·
  <a href="#性能基准">性能基准</a> ·
  <a href="#ai-工具接入mcp">MCP</a> ·
  <a href="#发布产物与版本说明">发布包与版本</a> ·
  <a href="#openrum-cli-命令">CLI 命令</a> ·
  <a href="https://github.com/open-rum/openrum/issues">反馈问题</a>
</p>

<p align="center">
  <a href="https://github.com/open-rum/openrum/actions/workflows/ci.yml"><img src="https://github.com/open-rum/openrum/actions/workflows/ci.yml/badge.svg" alt="CI 状态" /></a>
  <a href="https://github.com/open-rum/openrum/releases"><img src="https://img.shields.io/github/v/release/open-rum/openrum?filter=v*&label=release" alt="最新发布版本" /></a>
  <a href="https://www.npmjs.com/package/@openrum/browser"><img src="https://img.shields.io/npm/v/@openrum/browser?label=%40openrum%2Fbrowser" alt="@openrum/browser 版本" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT 许可证" /></a>
  <img src="https://img.shields.io/badge/status-Alpha-ffb020" alt="Alpha" />
</p>

<p align="center">
  <a href="https://openrum.dev/playground/?lang=zh"><img src="https://img.shields.io/badge/Live_Demo-Try_now-16a34a" alt="在线体验" /></a>
  <a href="https://openrum.dev/zh/docs/product/mcp/"><img src="https://img.shields.io/badge/MCP-AI_Ready-8b5cf6" alt="MCP · AI Ready" /></a>
  <a href="https://bundlejs.com/?q=@openrum/browser"><img src="https://img.shields.io/bundlejs/size/@openrum/browser?logo=npm&amp;label=SDK%20gzip&amp;color=CB3837" alt="@openrum/browser 打包后 gzip 体积" /></a>
  <a href="https://github.com/open-rum/openrum/pkgs/container/openrum"><img src="https://ghcr-badge.egpl.dev/open-rum/openrum/size?tag=0.5.0&amp;label=Docker%20amd64&amp;color=%232496ED" alt="Linux amd64 镜像压缩体积" /></a> <!-- versions.json:openrum -->
</p>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

**OpenRUM** 是一款开源、可自托管的前端监控（RUM）平台——高吞吐、轻量，内置 MCP、面向 AI 工作流。在统一控制台中跟踪 JavaScript 错误、Core Web Vitals、API 请求、结构化日志与用户会话，并让 AI 工具通过 MCP 直接读取同一份线上数据。

> **Alpha 阶段：** 项目正在持续迭代，`1.0.0` 稳定版发布前，数据结构与 API 仍可能调整。

## 控制台预览

点击截图查看大图，或在 [Playground](https://openrum.dev/playground/?lang=zh) 中用演示数据试用控制台。

| 仪表盘 | 实时观测 | 错误详情 | 性能 |
| :---: | :---: | :---: | :---: |
| [![访问量趋势与设备分布][dashboard-preview]][dashboard-full] | [![全球实时访问地图与动态事件流][realtime-preview]][realtime-full] | [![错误次数趋势与出错源码][issue-detail-preview]][issue-detail-full] | [![核心性能指标与路由表现][performance-preview]][performance-full] |

[dashboard-preview]: https://raw.githubusercontent.com/open-rum/openrum/d5c45d5017fd7a6d237a6ceca9375bca4467c80f/site/screenshots/dashboard-dark-960.webp
[dashboard-full]: https://raw.githubusercontent.com/open-rum/openrum/d5c45d5017fd7a6d237a6ceca9375bca4467c80f/site/screenshots/dashboard-dark-2880.webp
[realtime-preview]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/realtime-dark-960.webp
[realtime-full]: https://raw.githubusercontent.com/open-rum/openrum/52e542dac8d136067637a93f61b422b68ad17bb6/site/screenshots/realtime-dark-2880.webp
[issue-detail-preview]: https://raw.githubusercontent.com/open-rum/openrum/d5c45d5017fd7a6d237a6ceca9375bca4467c80f/site/screenshots/issue-detail-dark-960.webp
[issue-detail-full]: https://raw.githubusercontent.com/open-rum/openrum/d5c45d5017fd7a6d237a6ceca9375bca4467c80f/site/screenshots/issue-detail-dark-2880.webp
[performance-preview]: https://raw.githubusercontent.com/open-rum/openrum/d5c45d5017fd7a6d237a6ceca9375bca4467c80f/site/screenshots/performance-dark-960.webp
[performance-full]: https://raw.githubusercontent.com/open-rum/openrum/d5c45d5017fd7a6d237a6ceca9375bca4467c80f/site/screenshots/performance-dark-2880.webp

## 能做什么

| 领域             | 能力                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------ |
| **错误与排查**   | 将 JavaScript 错误聚合为 Issue，通过 Source Map 还原堆栈，并查看问题发生前后的会话时间线。 |
| **性能与 API**   | 监控 Core Web Vitals、页面路由性能、请求耗时和 API 失败情况。                              |
| **行为分析**     | 分析访问量、访客、来源、设备与浏览器，使用自定义事件、漏斗、路径和留存了解用户行为。       |
| **日志**         | 按级别、用户或会话搜索结构化浏览器日志，并跳转到相关监控记录。                             |
| **仪表盘与告警** | 自定义项目仪表盘，配置指标告警，通过飞书 / Lark 或 Webhook 发送通知。                      |
| **成本与稳定性** | 按项目设置采样率与限流；ClickHouse 磁盘逼近阈值时，存储压力保护会自动对写入降采样。       |
| **AI 工具（MCP）** | 用个人访问令牌接入 Claude Code、Cursor 等 MCP 客户端，读取 Issue、会话、日志与指标。     |
| **团队访问**     | 管理组织与成员角色，在本地密码登录之外启用 Google、GitHub、飞书 / Lark、钉钉、企业微信、LDAP 或多个 OIDC 提供者，可在控制台配置，也可通过环境变量 / Helm values 预置。 |

浏览器 SDK 默认不读取原始输入值、请求与响应正文或请求头，API 请求头与正文采集需按接口单独开启；URL 会经过规范化，敏感值会进行脱敏。完整采集边界见[隐私说明](https://openrum.dev/zh/docs/self-hosting/security/privacy/)。

## 快速启动

在本仓库的克隆目录中本地运行 OpenRUM。需要准备：

- **Node.js 24** 和 **pnpm 11.11**（通过 Corepack 启用）
- **Go 1.26**（具体工具链见 `go.mod`）
- 带有 **Compose v2 的 Docker**，保持运行，并为 Docker 分配至少 **8 GB 内存**
- 本机空闲端口 `4173`（控制台）、`8080`（后端），以及 `5433`、`8123`、`9000`、`9092`、`6379`（PostgreSQL、ClickHouse、Kafka 和 Redis）

本地栈管理工具支持 macOS 和 Linux；Windows 请使用 WSL。

```sh
git clone https://github.com/open-rum/openrum.git
cd openrum
corepack enable
pnpm install --frozen-lockfile
pnpm openrum dev
```

`pnpm openrum dev` 会在 Docker 中启动 PostgreSQL、ClickHouse、Kafka 和 Redis，在宿主机从源码运行后端（`:8080`，启动时自动执行迁移）与控制台（`:4173`），等它们都能响应后返回。随时查看运行状态：

```sh
pnpm openrum status
```

打开 **[http://127.0.0.1:4173](http://127.0.0.1:4173)**，在 `/setup` 完成首次初始化：创建管理员账号并登录。邮件服务、对象存储、外部登录与数据生命周期等均为可选配置，可在初始化向导中按需配置或直接跳过，之后也能修改。创建项目后，点击控制台右下角的悬浮烧瓶按钮（**测试数据生成器**），通过真实的 ingest 链路写入一批测试流量；也可以[接入你自己的应用](#接入第一个项目)。

停止服务并保留数据：

```sh
pnpm openrum stop
```

`pnpm openrum up` 则会用本地构建的镜像把整套服务全部放在容器中运行，不包含测试数据生成器。两种模式的区别、端口覆盖与[故障排查](https://openrum.dev/zh/docs/getting-started/local-development/#故障排查)见 [`pnpm openrum` 命令](#仓库本地开发栈pnpm-openrum)和[本地开发](https://openrum.dev/zh/docs/getting-started/local-development/)。

本地 Compose 的示例密码仅供 PostgreSQL 和 ClickHouse 使用。启动时不会自动创建测试账号或填充演示数据。初始化后，内置的 **OpenRUM Console** 项目记录控制台的真实访问。请勿将本地服务用于真实流量。生产部署请使用[单机部署（Docker Compose）](https://openrum.dev/zh/docs/self-hosting/docker-production/) 或 [分布式部署（Kubernetes + Helm）](https://openrum.dev/zh/docs/getting-started/production-deployment/)。

## 接入第一个项目

在控制台创建项目，将被监控网站的 Origin 加入允许列表，并复制客户端 DSN。可以通过 npm 安装 [`@openrum/browser`](https://www.npmjs.com/package/@openrum/browser)，或直接加载实例自带的浏览器 SDK：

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

将 DSN 替换为项目提供的值。接入线上网站时，请使用你自己的实例 HTTPS SDK 地址（高流量站点建议在 `/sdk/*` 前加 CDN），或使用 npm 包——npm 包会把 SDK 打进你的产物，不会请求 `/sdk/*`。[浏览器 SDK 指南](https://openrum.dev/zh/docs/sdk/browser/)介绍了异步加载、框架接入与验证步骤；可运行的 React + Vite 示例位于 [examples/react-vite](examples/react-vite)。

## 自托管部署

[GitHub Releases](https://github.com/open-rum/openrum/releases) 上的每个产品版本都会发布镜像 `ghcr.io/open-rum/openrum`（`linux/amd64` 与 `linux/arm64`）、Helm Chart `oci://ghcr.io/open-rum/charts/openrum`，以及单机部署包 `openrum-compose-<version>.tar.gz`。两种部署方式都不需要源码仓库。

| | 单机部署（Docker Compose） | 分布式部署（Kubernetes + Helm） |
| --- | --- | --- |
| 适合 | 一台 Linux 服务器上快速部署、运维量最小 | 需要多副本故障切换、各服务独立扩缩容 |
| 应用服务 | 一个统一应用容器（`openrum`），自动 HTTPS | `api`、`ingest`、`consumer`、`worker`、`web` 各自独立部署，另有迁移 Job |
| 数据服务 | PostgreSQL、ClickHouse、Kafka、Redis 与应用同机运行 | 自备 PostgreSQL、ClickHouse、Kafka；Redis 可用内置或自备 |
| 从这里开始 | [安装指南](https://openrum.dev/zh/docs/self-hosting/docker-production/) | [部署准备](https://openrum.dev/zh/docs/getting-started/production-deployment/) · [配置与运维](https://openrum.dev/zh/docs/self-hosting/helm-configuration/) |

接入真实流量前，请逐项完成[生产上线前检查清单](https://openrum.dev/zh/docs/self-hosting/go-live-checklist/)。

## 性能基准

单机阶梯压测（统一应用容器、ClickHouse 单节点，所有容器共享 8 vCPU / 15.6 GiB 的 Docker 虚拟机，每档 180 秒，真实事件比例，同时并发 10 QPS 控制台查询）：

| 目标写入 | Ingest P95 | Query P95 | 停压后积压追平 | 丢失或重复事件 |
| --- | --- | --- | --- | --- |
| 10,000 事件/秒（约 8.64 亿/天） | 56 ms | 127 ms | 0.07 秒（无积压） | 0 |
| 12,000 事件/秒（约 10.4 亿/天） | 89 ms | 155 ms | 2.2 秒 | 0 |
| 15,000 事件/秒（约 13.0 亿/天） | 85 ms | 181 ms | 13.1 秒 | 0 |

8C16G 单机建议按 10,000 事件/秒做容量规划。以上为单台开发机上的合成负载结果，不构成生产认证。硬件配置、验收门槛、资源占用与复现步骤见[基准测试与方法](https://openrum.dev/zh/docs/reference/benchmarks/)。

## AI 工具接入（MCP）

OpenRUM 在 `https://<你的 OpenRUM 域名>/mcp` 提供远程 [Model Context Protocol](https://modelcontextprotocol.io/) 端点。在 **设置 → 账户 → 访问令牌** 中创建个人访问令牌，再把服务器加入你的工具。以 Claude Code 为例：

```sh
claude mcp add --transport http openrum https://openrum.example.com/mcp \
  --header "Authorization: Bearer orpat_your_token"
```

Cursor 以及其他支持 Streamable HTTP 的客户端使用同样的 URL 和 `Authorization` 请求头。17 个工具均为只读：搜索 Issue 与日志、读取会话及其时间线、列出失败的 API 请求、对慢加载和加载失败的静态资源排序，以及查询指标、漏斗和用户路径。令牌只属于一个组织，可限定到部分项目，权限不会超过令牌所有者的角色。Cursor 配置与完整工具列表见 [AI 工具接入（MCP）](https://openrum.dev/zh/docs/product/mcp/)。

## 文档导航

| 你想做什么          | 对应文档                                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 选择安装方式        | [开始使用](https://openrum.dev/zh/docs/)                                                                                                                                      |
| 了解产品功能        | [功能概览](https://openrum.dev/zh/docs/product/) · [AI 工具接入（MCP）](https://openrum.dev/zh/docs/product/mcp/) |
| 接入前端项目        | [浏览器 SDK](https://openrum.dev/zh/docs/sdk/browser/) · [React](https://openrum.dev/zh/docs/sdk/browser/react/) · [Next.js](https://openrum.dev/zh/docs/sdk/browser/nextjs/) · [Astro](https://openrum.dev/zh/docs/sdk/browser/astro/) |
| 配置登录与邮件服务  | [登录方式配置](https://openrum.dev/zh/docs/getting-started/sign-in/) · [邮件服务](https://openrum.dev/zh/docs/self-hosting/email/) |
| 部署与维护实例      | [自托管概览](https://openrum.dev/zh/docs/self-hosting/overview/) · [备份与恢复](https://openrum.dev/zh/docs/self-hosting/backup-restore/) · [性能基准](https://openrum.dev/zh/docs/reference/benchmarks/) |
| 上传 Source Map     | [Source Map 接入](https://openrum.dev/zh/docs/sdk/source-maps/) · [CLI 参考](https://openrum.dev/zh/docs/reference/cli/)                                              |
| 查询服务和 SDK 配置 | [配置参考](https://openrum.dev/zh/docs/reference/configuration/) · [SDK 选项](https://openrum.dev/zh/docs/reference/sdk-options/)                                     |

## 架构

TypeScript 浏览器 SDK 将事件发送至 Go Ingest，经 Kafka 缓冲、Consumer 处理后写入 ClickHouse。React 控制台和 MCP 客户端通过 Go API 查询这些事件，概览、趋势与排行查询由预聚合物化视图提供。单机部署时，各 Go 服务合并在一个统一应用容器（`openrum`）中运行；分布式部署时，各服务独立运行、独立扩缩容。

| 组件                               | 职责                           |
| ---------------------------------- | ------------------------------ |
| React、TypeScript、Vite 和 daisyUI | 控制台与项目分析界面           |
| Go API、Ingest、Consumer 和 Worker | 认证、事件接收、处理与后台任务 |
| ClickHouse                         | 事件存储与分析查询             |
| PostgreSQL                         | 用户、项目与配置               |
| Kafka 和 Redis                     | 采集缓冲、限流与临时状态       |
| 可选 OSS 或 S3 兼容存储            | Source Map 产物                |

完整事件链路与依赖职责见[架构说明](https://openrum.dev/zh/docs/self-hosting/architecture/)。

## 开发与贡献

[快速启动](#快速启动)中的服务同时就是日常开发环境：`pnpm openrum dev` 通过 Vite 开发服务器提供带热更新的控制台，修改 Go 代码或迁移后执行 `pnpm openrum restart openrum` 即可重新编译并重启后端。日常命令、测试与仓库结构见[本地开发](https://openrum.dev/zh/docs/getting-started/local-development/)。

欢迎提交问题、改进文档、补充测试或贡献代码。请先阅读[贡献指南](https://openrum.dev/zh/docs/contributing/)和[行为准则](CODE_OF_CONDUCT.zh-CN.md)，较大的变更先通过 [GitHub Issues](https://github.com/open-rum/openrum/issues) 讨论，提交 Pull Request 前运行 `pnpm run check`。修改文档时，还需运行 `pnpm site:check`。

安全漏洞请按[安全报告指南](https://openrum.dev/zh/docs/self-hosting/security/vulnerability-reporting/)私下反馈。

## 发布产物与版本说明

OpenRUM 包含 4 个独立维护和发布的产物目标：

| 产物 | 最新版本 | Tag 前缀 | 链接 | 说明 |
| --- | --- | --- | --- | --- |
| **OpenRUM 产品本体** | [![Release](https://img.shields.io/github/v/release/open-rum/openrum?filter=v*&label=release)](https://github.com/open-rum/openrum/releases) | `v*` | [Releases](https://github.com/open-rum/openrum/releases) · [容器镜像](https://github.com/open-rum/openrum/pkgs/container/openrum) · [Helm Chart](https://github.com/open-rum/openrum/pkgs/container/charts%2Fopenrum) · [部署文档](https://openrum.dev/zh/docs/self-hosting/overview/) | 容器镜像（包含统一的 `openrum-server` 与独立 Go 服务 `api`、`ingest`、`consumer`、`worker`、`migrate`）、React 控制台与内置浏览器 SDK；Helm Chart；单机部署包 |
| **`@openrum/browser`** | [![npm](https://img.shields.io/npm/v/@openrum/browser?label=npm)](https://www.npmjs.com/package/@openrum/browser) | `browser-v*` | [npm](https://www.npmjs.com/package/@openrum/browser) · [源码](packages/browser-sdk) · [README](packages/browser-sdk/README.md) · [接入文档](https://openrum.dev/zh/docs/sdk/browser/) | 轻量浏览器 RUM SDK，覆盖错误、Web Vitals、API 监控、日志与行为分析 |
| **`@openrum/sourcemap`** | [![npm](https://img.shields.io/npm/v/@openrum/sourcemap?label=npm)](https://www.npmjs.com/package/@openrum/sourcemap) | `sourcemap-v*` | [npm](https://www.npmjs.com/package/@openrum/sourcemap) · [源码](packages/sourcemap) · [README](packages/sourcemap/README.md) · [接入文档](https://openrum.dev/zh/docs/sdk/source-maps/) | Source Map 上传核心库与 Vite 插件（`@openrum/sourcemap/vite`） |
| **`@openrum/cli`** | [![npm](https://img.shields.io/npm/v/@openrum/cli?label=npm)](https://www.npmjs.com/package/@openrum/cli) | `cli-v*` | [npm](https://www.npmjs.com/package/@openrum/cli) · [源码](packages/cli) · [README](packages/cli/README.md) · [CLI 文档](https://openrum.dev/zh/docs/reference/cli/) | `openrum` 命令行工具，用于在 CI 中上传 Source Map 及驱动本地开发栈 |

### 版本号说明

- **语义化版本（当前处于 `0.x.y` Alpha 阶段）**：所有产物均遵循 SemVer。在 `0.x` 阶段，`minor` 升级（`0.x.0`）可能包含不兼容变更或结构调整（会在 Release Notes 顶部用 `!` / `BREAKING CHANGE` 醒目标注），`patch` 升级（`0.x.y`）为问题修复与向后兼容的新功能；从 `1.0.0` 起严格遵循主版本兼容性承诺。
- **四个目标独立发版**：默认只对有改动的产物推进版本号，因此产品镜像 / Helm Chart 与 `@openrum/browser`、`@openrum/sourcemap`、`@openrum/cli` 的版本号可能不同，无需强行对齐。
- **兼容性策略**：浏览器 SDK 上报与 Source Map 上传均围绕稳定的 v1 协议演进；数据库迁移遵循 Expand-First 原则以支持平滑升级与安全回滚。完整发版流程见 [发版指南](docs/operations/releasing.md)。

## OpenRUM CLI 命令

### 业务项目 / CI 使用（`@openrum/cli`）

在前端项目或 CI 流水线中安装 `@openrum/cli`，用于构建后上传隐藏 Source Map：

```sh
pnpm add -D @openrum/cli

OPENRUM_BASE_URL=https://rum.example.com \
OPENRUM_PROJECT_ID=00000000-0000-4000-8000-000000000000 \
OPENRUM_RELEASE=storefront@1.8.0 \
OPENRUM_UPLOAD_TOKEN=orut_... \
pnpm exec openrum sourcemaps upload --out-dir dist --url-prefix static/app/
```

| 命令 | 说明 |
| --- | --- |
| `openrum sourcemaps upload [options]` | 将构建目录中的隐藏 `.map` 文件上传到指定 Release，并移除产物里的 `sourceMappingURL` 注释 |
| `openrum sourcemaps upload --help` | 查看全部上传参数及对应的 `OPENRUM_*` 环境变量 |
| `openrum --version` | 查看当前 CLI 版本号 |
| `openrum help` | 显示帮助信息 |

完整参数说明与 CI 示例见 [CLI 参考文档](https://openrum.dev/zh/docs/reference/cli/)。

### 仓库本地开发栈（`pnpm openrum`）

在 OpenRUM 仓库目录中运行 `pnpm openrum <command>`，会直接调用 Go 本地栈管理工具（`cmd/openrum`），读取 `deploy/compose/.env`（不存在时回退至 `.env.example`）：

| 命令 | 说明 |
| --- | --- |
| `pnpm openrum dev` | 宿主机从源码运行统一后端（`:8080`）与独立 Console（`:4173`，Vite HMR），PostgreSQL / ClickHouse / Kafka / Redis 跑在容器中（推荐开发模式） |
| `pnpm openrum up` | 统一应用容器（`openrum`）、Web 反代与依赖全部以容器方式启动，并等待就绪检查通过 |
| `pnpm openrum status` | 查看各容器与宿主机进程状态及就绪情况 |
| `pnpm openrum logs [service]` | 实时跟踪全部或单个服务的日志 |
| `pnpm openrum restart <service>` | 重启指定服务 |
| `pnpm openrum stop` | 停止所有服务，保留容器与数据卷 |
| `pnpm openrum down` | 移除容器，保留本地数据库数据卷 |
| `pnpm openrum reset [--yes]` | 移除容器并删除所有本地数据库数据卷 |
| `pnpm openrum reset-password --list-admins` | 直接从 PostgreSQL 列出当前实例管理员的邮箱列表 |
| `pnpm openrum reset-password --email <email>` | 直接重置指定账号的密码并吊销其所有现有登录会话 |

单机部署时，在 `openrum` 容器内以 `/app/openrum-server reset-password …` 执行同样的恢复命令；分布式部署时，在 `openrum-api` Deployment 中执行 `/app/api reset-password …`。完整命令见[成员与账号](https://openrum.dev/zh/docs/product/members-and-accounts/)。

## 许可证

[MIT](LICENSE)。
