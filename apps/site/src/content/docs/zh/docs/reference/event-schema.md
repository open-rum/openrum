---
title: Event Schema
description: OpenRUM Envelope V1 Schema 的完整展开：Web、iOS、Android、React Native SDK 及自定义客户端上报数据中每个字段、类型和限制。
appliesTo: schema 1.0
---

<!-- GENERATED: scripts/docs/generate-reference.mjs -->

本页根据 `packages/protocol/schema/envelope-v1.json` 生成，请勿手工修改。

Schema 版本 `1.0`。OpenRUM 各端 SDK（Web、iOS、Android、React Native）与自定义客户端每次向 `POST /ingest/v1/envelope` 发送一个 **Envelope**。Envelope 必须包含 `schema_version`、`sent_at`、`sdk`、`context`、`events`，并携带 1–100 个 Event。

## Envelope

请求体。

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `schema_version` | string | 是 | 固定为 `1.0` |
| `sent_at` | date-time | 是 | — |
| `sdk` | object | 是 | 字段见下方 |
| `context` | object | 是 | 字段见下方 |
| `events` | Event 数组 | 是 | 1–100 项；每一项是下面某一种 Event |

## `sdk`

是哪个 SDK 生成了这个 Envelope。

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `name` | string | 是 | 1–64 个字符 |
| `version` | string | 是 | 1–32 个字符 |

## `context`

对 Envelope 里每个 Event 都适用的信息。

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `environment` | string | 是 | 1–64 个字符 |
| `release` | string | 否 | 最多 128 个字符 |
| `dist` | string | 否 | 最多 64 个字符 |
| `session_id` | uuid | 是 | — |
| `page_id` | uuid | 是 | — |
| `anonymous_user_id` | string | 是 | 1–128 个字符 |
| `user_id` | string | 否 | 最多 128 个字符 |
| `page` | object | 是 | 字段见下方 |
| `device` | object | 否 | 字段见下方 |
| `app` | object | 否 | 字段见下方 |
| `trace` | object | 否 | 字段见下方 |
| `tags` | `map<string, string>` | 否 | 最多 20 项；键 1–64 个字符；值 最多 512 个字符 |

### `context.page`

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `url` | uri | 是 | 最多 2048 个字符 |
| `route` | string | 否 | 最多 512 个字符 |
| `title` | string | 否 | 最多 512 个字符 |
| `referrer` | uri | 否 | 最多 2048 个字符 |

### `context.device`

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `manufacturer` | string | 否 | 最多 64 个字符 |
| `model` | string | 否 | 最多 64 个字符 |
| `os_name` | string | 否 | 最多 32 个字符 |
| `os_version` | string | 否 | 最多 32 个字符 |
| `api_level` | integer | 否 | 1–100 |
| `device_type` | string | 否 | 取值：`mobile`、`tablet`、`desktop`、`tv`、`wearable`、`other` |
| `screen_width` | integer | 否 | 0–16384 |
| `screen_height` | integer | 否 | 0–16384 |
| `locale` | string | 否 | 最多 32 个字符 |
| `network_type` | string | 否 | 取值：`wifi`、`cellular`、`ethernet`、`none`、`unknown` |

### `context.app`

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `package_name` | string | 否 | 最多 128 个字符 |
| `version_name` | string | 否 | 最多 64 个字符 |
| `version_code` | string | 否 | 最多 32 个字符 |
| `build_type` | string | 否 | 最多 32 个字符 |
| `mapping_uuid` | string | 否 | 最多 64 个字符 |
| `in_foreground` | boolean | 否 | — |

### `context.trace`

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `trace_id` | string | 是 | 匹配 `^[a-f0-9]{32}$` |
| `span_id` | string | 否 | 匹配 `^[a-f0-9]{16}$` |

## Event

`events` 里有 8 种 Event，用 `type` 区分。每个 Event 都带有下面的公共字段，每种再各自增加字段。

| `type` | 记录什么 | 增加的字段（必填的加粗） |
| --- | --- | --- |
| `page_view` | 一次页面访问或路由切换 | **`navigation_type`** |
| `error` | 捕获到的错误，包括堆栈和导致它的操作 | **`error`**, `repeat_count`, `session_sampled`, `fingerprint`, `breadcrumbs` |
| `web_vital` | 一项 Core Web Vitals 指标 | **`metric`** |
| `api` | 客户端发出的一次 HTTP/API 请求 | **`request`** |
| `custom` | 项目自定义的业务 Event，带属性和度量 | **`name`**, `attributes`, `measurements` |
| `log` | 一条结构化的诊断日志 | **`level`**, **`message`**, `logger`, `attributes` |
| `resource` | 一次静态资源加载（脚本、样式表、图片、字体或其他） | **`resource`** |
| `mobile_vital` | 一项移动端性能指标（冷热启动、首屏渲染耗时或掉帧/卡顿率） | **`metric`** |

### 公共字段

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `event_id` | uuid | 是 | — |
| `type` | string | 是 | 取值：`page_view`、`error`、`web_vital`、`api`、`custom`、`log`、`resource`、`mobile_vital` |
| `timestamp` | date-time | 是 | — |
| `sample_rate` | number | 否 | > 0, ≤ 1 |

### `page_view`

一次页面访问或路由切换。

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `navigation_type` | string | 是 | 取值：`navigate`、`reload`、`back_forward`、`prerender`、`route_change`、`screen_change` |

### `error`

捕获到的错误，包括堆栈和导致它的操作。

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `error` | object | 是 | 字段见下方 |
| `repeat_count` | integer | 否 | 1–1000000 |
| `session_sampled` | boolean | 否 | — |
| `fingerprint` | string 数组 | 否 | 最多 10 项；每一项 最多 128 个字符 |
| `breadcrumbs` | object 数组 | 否 | 最多 50 项；每一项的字段见下方 |

#### `error` 的字段

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `name` | string | 是 | 1–128 个字符 |
| `message` | string | 是 | 最多 2048 个字符 |
| `stack` | string | 否 | 最多 65536 个字符 |
| `handled` | boolean | 是 | — |
| `mechanism` | string | 否 | 最多 64 个字符 |

#### `breadcrumbs` 每一项的字段

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `timestamp` | date-time | 是 | — |
| `category` | string | 是 | 最多 64 个字符 |
| `message` | string | 是 | 最多 512 个字符 |
| `level` | string | 否 | 取值：`debug`、`info`、`warning`、`error` |
| `data` | `map<string, string>` | 否 | 最多 20 项；键 1–64 个字符；值 最多 512 个字符 |

### `web_vital`

一项 Core Web Vitals 指标。

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `metric` | object | 是 | 字段见下方 |

#### `metric` 的字段

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `name` | string | 是 | 取值：`LCP`、`INP`、`CLS`、`FCP`、`TTFB` |
| `value` | number | 是 | ≥ 0 |
| `delta` | number | 否 | — |
| `rating` | string | 是 | 取值：`good`、`needs-improvement`、`poor` |
| `navigation_type` | string | 否 | 取值：`navigate`、`reload`、`back_forward`、`prerender`、`route_change` |

### `api`

客户端发出的一次 HTTP/API 请求。

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `request` | object | 是 | 字段见下方 |

#### `request` 的字段

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `method` | string | 是 | 取值：`GET`、`POST`、`PUT`、`PATCH`、`DELETE`、`HEAD`、`OPTIONS` |
| `url` | uri | 是 | 最多 2048 个字符 |
| `status` | integer | 否 | 0–599 |
| `duration_ms` | number | 是 | 0–3600000 |
| `transfer_size` | integer | 否 | ≥ 0 |
| `failure` | string | 否 | 取值：`network`、`timeout`、`abort`、`http` |
| `request_headers` | `map<string, string>` | 否 | 最多 20 项；键 1–64 个字符；值 最多 512 个字符 |
| `response_headers` | `map<string, string>` | 否 | 最多 20 项；键 1–64 个字符；值 最多 512 个字符 |
| `request_body` | string | 否 | 最多 8192 个字符 |
| `response_body` | string | 否 | 最多 8192 个字符 |

### `custom`

项目自定义的业务 Event，带属性和度量。

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `name` | string | 是 | 1–80 个字符 |
| `attributes` | `map<string, string>` | 否 | 最多 20 项；键 1–64 个字符；值 最多 512 个字符 |
| `measurements` | `map<string, number>` | 否 | 最多 20 项；键 1–64 个字符；值 数字 |

### `log`

一条结构化的诊断日志。

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `level` | string | 是 | 取值：`trace`、`debug`、`info`、`warn`、`error`、`fatal` |
| `message` | string | 是 | 1–4096 个字符 |
| `logger` | string | 否 | 最多 80 个字符 |
| `attributes` | `map<string, string>` | 否 | 最多 20 项；键 1–64 个字符；值 最多 512 个字符 |

### `resource`

一次静态资源加载（脚本、样式表、图片、字体或其他）。

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `resource` | object | 是 | 字段见下方 |

#### `resource` 的字段

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `resource_type` | string | 是 | 取值：`script`、`stylesheet`、`image`、`font`、`other` |
| `url` | uri | 是 | 最多 2048 个字符 |
| `host` | string | 是 | 1–255 个字符 |
| `duration_ms` | number | 是 | 0–3600000 |
| `transfer_size` | integer | 否 | ≥ 0 |
| `encoded_body_size` | integer | 否 | ≥ 0 |
| `cache_hit` | boolean | 是 | — |
| `status` | integer | 否 | 0–599 |
| `success` | boolean | 是 | — |

### `mobile_vital`

一项移动端性能指标（冷热启动、首屏渲染耗时或掉帧/卡顿率）。

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `metric` | object | 是 | 字段见下方 |

#### `metric` 的字段

| 字段 | 类型 | 必填 | 限制 |
| --- | --- | --- | --- |
| `name` | string | 是 | 取值：`APP_START_COLD`、`APP_START_WARM`、`TTID`、`TTFD`、`SLOW_FRAME_RATE`、`FROZEN_FRAME_RATE` |
| `value` | number | 是 | ≥ 0 |
| `delta` | number | 否 | — |
| `rating` | string | 是 | 取值：`good`、`needs-improvement`、`poor` |

## 服务端校验与清洗约定

- **页面 URL 协议：** `context.page.url` 仅接受 `http://`、`https://`，以及移动端专用的 `app://<package>/<path>`（例如 `app://com.example.shop/orders/12345`），其他 scheme 在标准化阶段会被拒收。
- **固定环境集合：** `context.environment` 必须属于四个固定环境之一：`development`、`test`、`staging`、`production`。
- **API Header 与 Body 过滤：** `request_headers`、`response_headers`、`request_body`、`response_body` 在 Schema 中合法，但消费端默认会清空，仅对项目在设置中显式开启采集规则的端点保留。
- **能力协商：** 扩展能力（`repeat_count`、`session_sampled`、`resource`、`device_context`、`screen_change`、`mobile_vital`）通过 `GET /api/v1/sdk/config` 返回的 `eventFields` 宣告，以确保新版 SDK 兼容旧版服务端。
- **HTTP 传输规范：** 上报路径、认证头（`X-OpenRUM-Key`）、压缩、体积上限与移动端 `Origin` 规则见[Ingest 响应码](/zh/docs/reference/ingest-responses/)。

边界和格式以权威 JSON Schema 为准；`pnpm run protocol:check` 会验证生成的 Go 校验代码。
