---
title: Ingest 响应码
description: Ingest 端点会返回的每个状态码和错误码、产生原因，以及 OpenRUM 各端 SDK 对它们的处理。
appliesTo: Alpha
---

OpenRUM 各端 SDK（Web、iOS、Android、React Native）把事件批次发送到 `POST /ingest/v1/envelope`。本页列出这个端点可能的应答，并补充说明 Session Replay 分片上报端点（`POST /ingest/v1/replay`）。当网络抓包里出现不认识的状态码，或者你要自己写一个直接访问 Ingest 的客户端时，可以查这里。各项检查的执行顺序见[事件链路](/zh/docs/self-hosting/event-pipeline/)。

## 请求要求

| 要求 | 说明 |
| --- | --- |
| 方法与路径 | `POST /ingest/v1/envelope` |
| Key | 一个 `X-OpenRUM-Key` 请求头，值为有效的 Project key |
| Content-Type | `application/json` |
| 编码 | 无，或 `gzip` |
| Origin | Web 项目必须携带 `Origin` 请求头，且匹配 Project 允许的 Origin 之一。原生与 React Native 移动项目（`ios`、`android`、`react-native`）可省略 `Origin`；若携带 `Origin`，仍须匹配白名单 |
| 请求体 | 一个包含 1 到 100 个 Event 的 Envelope |

请求体的大小限制：

| 限制 | 值 |
| --- | --- |
| 未压缩请求体 | 1 MiB |
| 压缩（`gzip`）请求体 | 256 KiB |
| 解压比 | 100 比 1 |

浏览器会先发送 `OPTIONS` 预检。带有效 `Origin` 的预检返回 `204` 和 CORS 头，否则返回 `403` `ORIGIN_REJECTED`。

## 成功响应

| 状态码 | 含义 |
| --- | --- |
| `202 Accepted` | 通常全部接收。存储保护硬停止时返回 `accepted: 0` 并丢弃整批 |
| `207 Multi-Status` | Envelope 有效，但部分 Event 无效。`rejected` 把每个无效 Event 列为 `{"eventId", "code"}`，其中 `code` 为 `INVALID_EVENT`，有效的 Event 已被接收。如果一个有效的都没有，`accepted` 为 `0`，也没有任何东西入队 |

只有正数的 `accepted` 才表示 Kafka 以 `acks=all` 确认了对应事件。何时可查还取决于[事件链路](/zh/docs/self-hosting/event-pipeline/)。

**存储压力。** 带有 `X-OpenRUM-Storage-Pressure: hard-stop` 头、`accepted` 为 `0` 的 `202`，表示 ClickHouse 已达到硬停止阈值，Instance 拒绝存储数据。它被有意设计成成功响应，这样浏览器会清空队列而不是不断重试。见[数据保留与磁盘管理](/zh/docs/self-hosting/storage-pressure/)。

## 错误响应

错误响应是一个 JSON 对象：

```json
{
  "error": {
    "code": "INVALID_KEY",
    "message": "The project key is invalid or revoked.",
    "requestId": "..."
  }
}
```

反馈问题时请带上 `requestId`，它同时也会作为 `X-Request-ID` 返回。

| 状态码 | `error.code` | 原因 | 是否重试 |
| --- | --- | --- | --- |
| `400` | `INVALID_BODY` | 无法读取请求体 | 否 |
| `400` | `INVALID_COMPRESSION` | `gzip` 请求体已损坏 | 否 |
| `400` | `INVALID_ENVELOPE` | Envelope 不符合 schema，或 Event 数为 0 或超过 100 | 否 |
| `400` | `ENVIRONMENT_MISMATCH` | 环境必须是 `development`、`test`、`staging`、`production` 之一 | 否，修正 SDK 的 `environment` |
| `401` | `INVALID_KEY` | key 缺失、重复、未知或已撤销 | 否 |
| `403` | `ORIGIN_REJECTED` | 请求的 `Origin` 不在 Project 允许的范围内 | 否，需在 Project 设置里添加 Origin |
| `413` | `PAYLOAD_TOO_LARGE` | 请求体超过大小限制或解压比 | 否 |
| `415` | `UNSUPPORTED_ENCODING` | `Content-Encoding` 不是 `gzip` | 否 |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | `Content-Type` 不是 `application/json` | 否 |
| `429` | `RATE_LIMITED` | 超过了按 IP 或 Project 的限制 | 是，等待 `Retry-After` 之后 |
| `503` | `INGEST_UNAVAILABLE` | 未取得 Kafka 确认 | 是，等待 `Retry-After` |

### 429 的响应头

`429` 带有三个响应头：

| 响应头 | 值 |
| --- | --- |
| `Retry-After` | `1`（秒） |
| `X-OpenRUM-RateLimit-Scope` | `ip` 或 `project` |
| `X-OpenRUM-RateLimit-Limit` | 拒绝这次请求的上限，单位为请求数每秒 |

默认上限是每个 IP 每秒 1,000 个请求、每个 Project 每秒 5,000 个请求。如何调整，以及如何排查持续的 `429`，见[速率限制](/zh/docs/product/rate-limits/)。

## OpenRUM SDK 的处理

| 响应 | SDK 行为 |
| --- | --- |
| `2xx` | 把该批次从队列中移除 |
| `401`、`403` | 视为永久性错误：SDK 清空队列，并停止发送，直到 SDK 被重新初始化 |
| `429`、`5xx` 或没有响应 | 批次保留在队列里并重试。会遵守 `Retry-After`（最多 60 秒），否则按指数退避加抖动，最多 60 秒 |
| 其他 `4xx` | 丢弃该批次，因为再发一次也会以同样方式失败 |

如果单个 Event 大到连独立成一个请求都放不下，SDK 会丢弃它，而不是阻塞队列。

## 按状态码排查

| 你看到的 | 先检查 |
| --- | --- |
| 刚配置完就出现 `401` | SDK 里的 write key 是否对应 Project 设置中仍有效的 key |
| 只有部分页面出现 `403` | Origin 列表。协议、主机和端口都必须匹配，且不允许带路径 |
| `400` `ENVIRONMENT_MISMATCH` | SDK 的 `environment` 是否属于四个固定环境 |
| `413` | 属性、面包屑或堆栈是否过大，减少发送的内容 |
| 反复出现 `429` | 先看 `X-OpenRUM-RateLimit-Scope`，再看[速率限制](/zh/docs/product/rate-limits/) |
| `503` | Kafka 的健康状况，见 [Kafka 运维要点](/zh/docs/self-hosting/dependencies/#kafka) |
| `202` 或 `207` 但查不到 | 先查 `accepted`、`rejected` 和 `X-OpenRUM-Storage-Pressure`，再排查[消费积压与过滤](/zh/docs/self-hosting/event-pipeline/) |

## Session Replay 分片上报（`POST /ingest/v1/replay`）

Browser SDK 的可选会话回放集成会独立将压缩后的录制分片发送到 `POST /ingest/v1/replay`，复用与 `/ingest/v1/envelope` 相同的 `X-OpenRUM-Key` 认证、`Origin` 白名单和限流链路（`application/json`、支持 `gzip` 且受 100:1 解压比保护，并依赖实例已配置对象存储）。回放分片受项目回放开关、单会话配额与存储硬停止门控。详见 [Session Replay](/zh/docs/sdk/browser/session-replay/)。
