---
title: Browser SDK 选项
description: "@openrum/browser 全部初始化选项的生成参考。"
appliesTo: "@openrum/browser {versions.browser}"
---

<!-- GENERATED: scripts/docs/generate-reference.mjs -->

本页根据 `packages/browser-sdk/src/client.ts` 生成，请勿手工修改。以下选项传给 `init()`，接入方式见 [Browser SDK](/zh/docs/sdk/browser/)。其他端请查看 [React Native SDK 配置选项与 API](/zh/docs/sdk/react-native/options-and-api/)、[Flutter SDK 配置选项与 API](/zh/docs/sdk/flutter/options-and-api/)、[HarmonyOS SDK 配置选项与 API](/zh/docs/sdk/harmonyos/options-and-api/)、[微信小程序 SDK 配置选项与 API](/zh/docs/sdk/wechat-miniprogram/options-and-api/)、[Android SDK](/zh/docs/sdk/android/) 与 [iOS SDK](/zh/docs/sdk/ios/)。

| 选项                  | 类型                             | 默认值         | 说明                                                                                                                          |
| --------------------- | -------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `dsn`                 | `string`                         | 必填           | 包含 Ingest URL 和只写 Client Key 的公开 Project 连接串                                                                       |
| `environment`         | `string`                         | `"production"` | 区分生产、测试等 Environment                                                                                                  |
| `release`             | `string`                         | 未设置         | 映射调用栈时必需，必须与上传产物的 Release 一致                                                                               |
| `dist`                | `string`                         | 未设置         | 区分共享同一 Release 的构建                                                                                                   |
| `eventSampleRate`     | `number`                         | `1`            | Page View、交互、Custom Event 和显式启用的 Log                                                                                |
| `apiSampleRate`       | `number`                         | `0.2`          | fetch 和 XHR 耗时，不超过 `eventSampleRate`                                                                                   |
| `errorSampleRate`     | `number`                         | `1`            | 错误和未处理 Promise 拒绝，可以高于 `eventSampleRate`，见下文                                                                 |
| `resourceSampleRate`  | `number`                         | `0.1`          | 成功加载的静态资源，不超过 `eventSampleRate`；加载失败按 `errorSampleRate` 保留，见[静态资源](/zh/docs/sdk/browser/#静态资源) |
| `captureResources`    | `boolean`                        | `true`         | 脚本、样式表、图片和字体；fetch 与 XHR 仍属 API Request。需要远程配置                                                         |
| `errorDedupeWindowMs` | `number`                         | `10000`        | 窗口内同一错误的重复只上报一次并带次数；`0` 关闭                                                                              |
| `maxErrorsPerMinute`  | `number`                         | `30`           | 超出预算的错误被丢弃，计入 `diagnostics().throttledErrors`                                                                    |
| `routeWaitMs`         | `number`                         | `0`            | Page View 等待 `setRoute` 的时长，超时按路径发送；最大 10000                                                                  |
| `captureClicks`       | `boolean`                        | `true`         | 采集经过隐私处理的交互元素描述                                                                                                |
| `enableLogs`          | `boolean`                        | 忽略           | 仅兼容旧配置；logger 和 `captureConsole` 分别显式启用                                                                         |
| `captureConsole`      | `ConsoleLogLevel[]`              | 未设置         | 可选 `debug`、`log`、`info`、`warn`、`error`                                                                                  |
| `beforeSendLog`       | `(log) => log \| null`           | 未设置         | 转换或丢弃 Log，最终隐私清洗仍会执行                                                                                          |
| `beforeSend`          | `(event, hint) => event \| null` | 未设置         | 在错误折叠、采样和限额之前修改任意 Event，返回 `null` 丢弃；见 [Browser SDK](/zh/docs/sdk/browser/#在发送前修改或丢弃-event)  |
| `debug`               | `boolean`                        | `false`        | `beforeSend` 抛错或返回无效值时在控制台告警                                                                                   |
| `flushIntervalMs`     | `number`                         | `5000`         | 页面隐藏、`pagehide` 和重新联网时也会 Flush，见[上报机制](/zh/docs/sdk/browser/#上报机制)                                     |
| `beaconEndpoint`      | `string`                         | 忽略           | 已弃用并忽略，`init()` 会输出警告；页面离开时改用 fetch keepalive 发到 DSN 地址                                               |
| `configEndpoint`      | `string \| false`                | DSN Origin     | 从 `/api/v1/sdk/config` 获取远程采样；`false` 禁用                                                                            |
| `replay`              | `Integration`                    | 未设置         | 来自 `@openrum/browser/replay` 的可选会话回放集成；详见 [Session Replay](/zh/docs/sdk/browser/session-replay/)              |
| `integrations`        | `Integration[]`                  | 内置集合       | 替换而不是追加默认 Integration                                                                                                |

0–1 之外的采样率会被忽略并使用内置默认值。每个采样率表示保留该类数据的 Session 比例，所有类型都用同一个按 Session 计算的值来判断，因此保留了 API Request 或错误的 Session 也一定保留了 Page View。只有错误可以高于 `eventSampleRate`：从未被采中的 Session 保留下来的错误带 `session_sampled: false`。

超出范围（0–60000 ms、1–10000 个错误）的错误限额同样会被忽略。`configEndpoint` 响应可以覆盖采样率、`errorDedupeWindowMs` 和 `maxErrorsPerMinute`；响应会缓存，无效远程配置不会覆盖本地值。传入 `integrations` 会完全替换默认集合，缺少 Page Integration 时将关闭自动 Page View。
