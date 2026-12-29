---
title: HTTP API
description: Alpha 阶段 Console、Ingest、SDK 分发和健康检查的 HTTP 接口概览。
appliesTo: Alpha
---

OpenRUM 对外提供五类 HTTP 接口：

| 接口面 | 常见路径 | 使用方 |
| --- | --- | --- |
| **Ingest** | `/ingest/v1/envelope`、`/ingest/v1/replay` | Web、iOS、Android、React Native SDK 及自定义客户端 |
| **SDK 远端配置** | `/api/v1/sdk/config` | 各端 SDK（使用 `X-OpenRUM-Key` 认证） |
| **SDK 分发** | `/sdk/browser/{version}/openrum.min.js` | 不使用 Bundler 的网页 |
| **Console API** | `/api/*` | 已认证 Console 和运维人员 |
| **MCP** | `/mcp` | 使用个人访问令牌的 AI 工具 |
| **健康检查** | `/health/live`、`/health/ready` | 编排系统和本地检查 |

## Ingest

OpenRUM 各端 SDK（Web、iOS、Android、React Native）向 `POST /ingest/v1/envelope` 提交有界事件批次，Browser SDK 的可选会话回放功能则向 `POST /ingest/v1/replay` 上传压缩分片。`/ingest/v1/envelope` 返回成功表示 Kafka 已持久确认。Payload 会经过 Schema 校验和隐私清洗，原生与 React Native 移动项目可省略 `Origin` 头；限流请求返回 `429`、`Retry-After` 以及 OpenRUM 诊断 Header。参见[速率限制](/zh/docs/product/rate-limits/)、[Event Schema](/zh/docs/reference/event-schema/)和[Ingest 响应码](/zh/docs/reference/ingest-responses/)。

## SDK 远端配置

`GET /api/v1/sdk/config`（通过 `X-OpenRUM-Key` 认证，默认缓存 300 秒）下发项目的动态采样率、能力开关与采集规则，客户端无需发版即可生效：

| 字段 | 用途 |
| --- | --- |
| `version`、`refreshAfterSeconds` | 配置版本号与推荐刷新间隔（默认 `300` 秒） |
| `eventSampleRate`、`apiSampleRate`、`errorSampleRate`、`resourceSampleRate` | 当前生效的会话级采样率（`0`–`1`） |
| `emergency`、`emergencySampleRate`、`emergencyExpiresAt`、`emergencyReason` | 项目手动降采样或存储压力触发的紧急采样上限 |
| `filters` | 客户端侧生效的入站过滤规则 |
| `apiCapture` | 允许采集指定 API 端点 Header / Body 的匹配规则 |
| `eventFields` | 当前服务端支持的 Envelope V1 扩展能力列表（`repeat_count`、`session_sampled`、`resource`、`device_context`、`screen_change`、`mobile_vital`） |
| `errorDedupeWindowMs`、`maxErrorsPerMinute` | 可选的项目级错误折叠窗口与每分钟错误预算覆盖 |
| `replay` | Browser SDK 会话回放开关、采样率与脱敏配置 |

## SDK 分发

Instance 直接静态托管版本化 IIFE 构建，仅用于 `<script>` 标签直引场景（例如无构建工具的传统项目、静态页、内网或不依赖第三方公网 CDN 的自托管环境）。通过 npm 安装 `@openrum/browser` 并随业务前端打包时，**完全不需要 `/sdk/*`**，运行时仅访问 `/ingest/*`（以及开启远程采样时的 `/api/v1/sdk/config`）。

当前路径为 `/sdk/browser/{versions.browser}/openrum.min.js`，在 `window.OpenRUM` 暴露单例 API。接口返回 `Cache-Control: public, max-age=31536000, immutable`、`Access-Control-Allow-Origin: *` 和 `ETag`；修改内容必须发布新版本 URL。首选通过 npm 打包 `@openrum/browser`。采用 `<script>` 时，建议下载对应版本并托管至自己的 CDN 或对象存储，或在 `/sdk/*` 前配置 CDN 缓存，以便业务页面在 OpenRUM 维护期间继续加载脚本。见 [Browser SDK](/zh/docs/sdk/browser/)。

## Console API

Console API 由 Session Cookie、CSRF 和 RBAC 保护。Project ID 本身不是授权凭据，服务端始终检查成员关系。

紧急存储恢复使用三个仅供 Console 的维护接口：预览可清理分区、经 Instance Owner 重新认证后创建任务、查询最新任务。请优先使用[数据保留与磁盘管理](/zh/docs/self-hosting/storage-pressure/)中的引导流程，而不是将其当作公共自动化 API。

## MCP

`POST /mcp` 是基于 Streamable HTTP（无状态模式）的远程 [Model Context Protocol](https://modelcontextprotocol.io/) 服务。它只接受 `Authorization: Bearer orpat_…` 个人访问令牌，不接受会话 Cookie，是从自动化工具读取 OpenRUM 数据的受支持方式。工具、权限范围和客户端配置见 [AI 工具接入（MCP）](/zh/docs/product/mcp/)。

## 健康检查

在分布式部署中，各 Go 服务在各自内部端口暴露 `/health/live` 与 `/health/ready`（`api:8080`、`ingest:8081`、`consumer:8082`、`worker:8083`）；在单机部署与本地统一应用容器（`openrum-server`）下，`:8080` 上的 `/health/live` 与 `/health/ready` 会聚合所有依赖的健康状态。注意：本地 `up` 模式下 `http://127.0.0.1:4173/health/ready` 由 Console Web Nginx 容器直接响应，仅表示 Web Nginx 就绪，不会探测 `openrum` 或后端数据库。

检查本地后端就绪请直接请求 `:8080/health/ready`：

```sh
# 本地开发模式（`pnpm openrum dev` 或 `pnpm openrum up`，openrum 监听宿主机 8080 端口）
curl --fail http://127.0.0.1:8080/health/ready

# 或在本地 Compose 容器内检查（`pnpm openrum up`）
docker compose -f deploy/compose/docker-compose.yml exec openrum wget -qO- http://127.0.0.1:8080/health/ready
```

Alpha API 在首个稳定 Release 前可能变化；优先使用 Browser SDK、[MCP 端点](/zh/docs/product/mcp/)和文档化的 Console 流程，而不是直接调用 `/api/*`：Console API 不是公开的自动化 API。
