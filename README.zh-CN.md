<p align="center">
  <img src="apps/site/public/favicon.svg" width="72" height="72" alt="OpenRUM 信号小怪" />
</p>

<h1 align="center">OpenRUM</h1>

<p align="center">
  <strong>看清每一次真实访问。</strong><br />
  开源、可自托管的前端监控平台，覆盖错误、性能、API、日志与用户行为。
</p>

<p align="center">
  <a href="https://openrum.netlify.app/zh/">官网</a> ·
  <a href="https://openrum.netlify.app/zh/docs/">文档</a> ·
  <a href="#快速启动">快速启动</a> ·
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

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

**OpenRUM** 是一款开源、可自托管的高性能前端监控平台，面向高吞吐写入与快速排查设计。结合真实用户会话，跟踪 JavaScript 错误、Core Web Vitals、接口性能、结构化日志与行为转化。

> **Alpha 阶段：** 项目正在持续迭代，`1.0.0` 稳定版发布前，数据结构与 API 仍可能调整。

## 能做什么

| 领域             | 能力                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------ |
| **错误与排查**   | 将 JavaScript 错误聚合为 Issue，通过 Source Map 还原堆栈，并查看问题发生前后的会话时间线。 |
| **性能与 API**   | 监控 Core Web Vitals、页面路由性能、请求耗时和 API 失败情况。                              |
| **行为分析**     | 分析访问量、访客、来源、设备与浏览器，使用自定义事件、漏斗、路径和留存了解用户行为。       |
| **日志**         | 按级别、用户或会话搜索结构化浏览器日志，并跳转到相关监控记录。                             |
| **仪表盘与告警** | 自定义项目仪表盘，配置指标告警，通过飞书 / Lark 或 Webhook 发送通知。                      |
| **团队访问**     | 管理组织与成员角色，在本地密码登录之外启用 Google、GitHub、LDAP 或多个 OIDC 提供者。       |

浏览器 SDK 自动采集时不读取原始输入值、请求与响应正文或请求头；URL 会经过规范化，敏感值会进行脱敏。完整采集边界见[隐私说明](https://openrum.netlify.app/zh/docs/self-hosting/security/privacy/)。

## 快速启动

准备 **Git**、带有 **Compose v2 的 Docker**，并为 Docker 分配至少 **8 GB 内存**。

```sh
git clone https://github.com/open-rum/openrum.git
cd openrum

docker compose --env-file deploy/compose/.env.example \
  -f deploy/compose/docker-compose.yml up -d --build
```

首次启动会构建服务并执行数据库迁移。等待常驻服务进入健康状态：

```sh
docker compose --env-file deploy/compose/.env.example \
  -f deploy/compose/docker-compose.yml ps
```

如果本地克隆并安装了 Go，也可以直接执行 `pnpm openrum up`。打开 **[http://127.0.0.1:4173](http://127.0.0.1:4173)** 完成首次初始化，创建管理员账号后登录使用。邮件服务、对象存储、外部登录与数据生命周期等均为可选配置，可在初始化向导中按需配置或直接跳过。

停止服务并保留数据：

```sh
docker compose --env-file deploy/compose/.env.example \
  -f deploy/compose/docker-compose.yml down
```

这套配置使用示例凭据和单节点依赖，仅用于本地体验。实际部署请使用[单机 Docker](https://openrum.netlify.app/zh/docs/self-hosting/docker-production/) 或 [Kubernetes / Helm](https://openrum.netlify.app/zh/docs/getting-started/production-deployment/) 指南。遇到端口占用或启动失败时，查看[故障排查](https://openrum.netlify.app/zh/docs/self-hosting/troubleshooting/)。

## 接入第一个项目

在控制台创建项目，将被监控网站的 Origin 加入允许列表，并复制客户端 DSN。可以通过 npm 安装 [`@openrum/browser`](https://www.npmjs.com/package/@openrum/browser)，或直接加载实例自带的浏览器 SDK：

```html
<script src="http://127.0.0.1:4173/api/v1/sdk/browser/0.1.3/openrum.min.js"></script>
<script>
  OpenRUM.init({
    dsn: "PASTE_YOUR_PROJECT_DSN",
    environment: "development",
  });
</script>
```

将 DSN 替换为项目提供的值。接入线上网站时，请使用你自己的实例 HTTPS SDK 地址或 npm 包。[浏览器 SDK 指南](https://openrum.netlify.app/zh/docs/sdk/browser/)介绍了异步加载、框架接入与验证步骤；可运行的 React + Vite 示例位于 [examples/react-vite](examples/react-vite)。

## 文档导航

| 你想做什么          | 对应文档                                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 选择安装方式        | [开始使用](https://openrum.netlify.app/zh/docs/)                                                                                                                                      |
| 接入前端项目        | [浏览器 SDK](https://openrum.netlify.app/zh/docs/sdk/browser/) · [React](https://openrum.netlify.app/zh/docs/sdk/browser/react/) · [Next.js](https://openrum.netlify.app/zh/docs/sdk/browser/nextjs/) · [Astro](https://openrum.netlify.app/zh/docs/sdk/browser/astro/) |
| 配置登录与邮件服务  | [登录配置（邮箱、Google、GitHub、LDAP 与 OIDC）](https://openrum.netlify.app/zh/docs/getting-started/sign-in/) · [邮件服务](https://openrum.netlify.app/zh/docs/self-hosting/email/) |
| 部署与维护实例      | [自托管概览](https://openrum.netlify.app/zh/docs/self-hosting/overview/) · [备份与恢复](https://openrum.netlify.app/zh/docs/self-hosting/backup-restore/)                             |
| 上传 Source Map     | [Source Map 接入](https://openrum.netlify.app/zh/docs/sdk/source-maps/) · [CLI 参考](https://openrum.netlify.app/zh/docs/reference/cli/)                                              |
| 查询服务和 SDK 配置 | [配置参考](https://openrum.netlify.app/zh/docs/reference/configuration/) · [SDK 选项](https://openrum.netlify.app/zh/docs/reference/sdk-options/)                                     |

## 架构

TypeScript 浏览器 SDK 将事件发送至 Go Ingest，经 Kafka 缓冲、Consumer 处理后写入 ClickHouse。React 控制台通过 Go API 查询这些事件。

| 组件                               | 职责                           |
| ---------------------------------- | ------------------------------ |
| React、TypeScript、Vite 和 daisyUI | 控制台与项目分析界面           |
| Go API、Ingest、Consumer 和 Worker | 认证、事件接收、处理与后台任务 |
| ClickHouse                         | 事件存储与分析查询             |
| PostgreSQL                         | 用户、项目与配置               |
| Kafka 和 Redis                     | 采集缓冲、配额与临时状态       |
| 可选 OSS 或 S3 兼容存储            | Source Map 产物                |

完整事件链路与依赖职责见[架构说明](https://openrum.netlify.app/zh/docs/self-hosting/architecture/)。

## 开发与贡献

源码开发需要 **Node.js 24**、**pnpm 11.11**、**Go 1.26** 和 Docker。在仓库根目录执行：

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm openrum dev
```

该命令会在宿主机从源码运行单个 All-in-One 后端（`openrum-server`，`:8080`）和独立的 Console Vite 开发服务器（`apps/web`，`:4173`），并将 PostgreSQL、ClickHouse、Kafka 和 Redis 放在容器中。服务管理命令与排错方法见[本地开发](https://openrum.netlify.app/zh/docs/getting-started/local-development/)。

欢迎提交问题、改进文档、补充测试或贡献代码。请先阅读[贡献指南](https://openrum.netlify.app/zh/docs/contributing/)，较大的变更先通过 [GitHub Issues](https://github.com/open-rum/openrum/issues) 讨论，提交 Pull Request 前运行 `pnpm run check`。修改文档时，还需运行 `pnpm site:check`。

安全漏洞请按[安全报告指南](https://openrum.netlify.app/zh/docs/self-hosting/security/vulnerability-reporting/)私下反馈。

## 发布产物与版本说明

OpenRUM 包含 4 个独立维护和发布的产物目标：

| 产物 | 最新版本 | Tag 前缀 | 链接 | 说明 |
| --- | --- | --- | --- | --- |
| **OpenRUM 产品本体** | [![Release](https://img.shields.io/github/v/release/open-rum/openrum?filter=v*&label=release)](https://github.com/open-rum/openrum/releases) | `v*` | [Releases](https://github.com/open-rum/openrum/releases) · [容器镜像](https://github.com/open-rum/openrum/pkgs/container/openrum) · [Helm Chart](https://github.com/open-rum/openrum/pkgs/container/charts%2Fopenrum) · [部署文档](https://openrum.netlify.app/zh/docs/getting-started/production-deployment/) | Go 后端服务（`api`、`ingest`、`consumer`、`worker`、`migrate`）、React 控制台与内置浏览器 SDK |
| **`@openrum/browser`** | [![npm](https://img.shields.io/npm/v/@openrum/browser?label=npm)](https://www.npmjs.com/package/@openrum/browser) | `browser-v*` | [npm](https://www.npmjs.com/package/@openrum/browser) · [源码](packages/browser-sdk) · [README](packages/browser-sdk/README.md) · [接入文档](https://openrum.netlify.app/zh/docs/sdk/browser/) | 轻量浏览器 RUM SDK，覆盖错误、Web Vitals、API 监控、日志与行为分析 |
| **`@openrum/sourcemap`** | [![npm](https://img.shields.io/npm/v/@openrum/sourcemap?label=npm)](https://www.npmjs.com/package/@openrum/sourcemap) | `sourcemap-v*` | [npm](https://www.npmjs.com/package/@openrum/sourcemap) · [源码](packages/sourcemap) · [README](packages/sourcemap/README.md) · [接入文档](https://openrum.netlify.app/zh/docs/sdk/source-maps/) | Source Map 上传核心库与 Vite 插件（`@openrum/sourcemap/vite`） |
| **`@openrum/cli`** | [![npm](https://img.shields.io/npm/v/@openrum/cli?label=npm)](https://www.npmjs.com/package/@openrum/cli) | `cli-v*` | [npm](https://www.npmjs.com/package/@openrum/cli) · [源码](packages/cli) · [README](packages/cli/README.md) · [CLI 文档](https://openrum.netlify.app/zh/docs/reference/cli/) | `openrum` 命令行工具，用于在 CI 中上传 Source Map 及驱动本地开发栈 |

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

完整参数说明与 CI 示例见 [CLI 参考文档](https://openrum.netlify.app/zh/docs/reference/cli/)。

### 仓库本地开发栈（`pnpm openrum`）

在 OpenRUM 仓库目录中运行 `pnpm openrum <command>`，会直接调用 Go 本地栈管理工具（`cmd/openrum`），读取 `deploy/compose/.env`（不存在时回退至 `.env.example`）：

| 命令 | 说明 |
| --- | --- |
| `pnpm openrum dev` | 宿主机从源码运行单个 All-in-One 后端（`:8080`）与独立 Console（`:4173`，Vite HMR），PostgreSQL / ClickHouse / Kafka / Redis 跑在容器中（推荐开发模式） |
| `pnpm openrum up` | All-in-One 后端、Web 反代与依赖全部以容器方式启动，并等待就绪检查通过 |
| `pnpm openrum status` | 查看各容器与宿主机进程状态及就绪情况 |
| `pnpm openrum logs [service]` | 实时跟踪全部或单个服务的日志 |
| `pnpm openrum restart <service>` | 重启指定服务 |
| `pnpm openrum stop` | 停止所有服务，保留容器与数据卷 |
| `pnpm openrum down` | 移除容器，保留本地数据库数据卷 |
| `pnpm openrum reset [--yes]` | 移除容器并删除所有本地数据库数据卷 |
| `pnpm openrum reset-password --list-admins` | 直接从 PostgreSQL 列出当前实例管理员的邮箱列表 |
| `pnpm openrum reset-password --email <email>` | 直接重置指定账号的密码并吊销其所有现有登录会话 |

在 Docker Compose 或 Kubernetes 生产部署中，可直接在 API 容器内执行同样的恢复命令：`/app/api reset-password --list-admins` 或 `/app/api reset-password --email <email>`。

## 许可证

[MIT](LICENSE)。
