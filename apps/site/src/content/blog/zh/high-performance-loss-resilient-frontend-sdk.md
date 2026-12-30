---
title: "如何设计一个高性能且不丢数据的前端上报 SDK"
description: "从首屏加载到页面关闭，看看 OpenRUM 如何合并重复报错、缓存离线事件，在不拖慢页面的同时减少数据丢失。"
cover: "/blog/covers/sdk-cloud-courier.webp"
coverAlt: "戴着薄荷绿耳机的黄色小机器人乘着纸飞机，带着爱心信封飞过彩虹和粉色云朵，机翼上印着 OpenRUM 标志。"
publishedAt: 2026-12-29
author: "eijil"
authorUrl: "https://github.com/eijil"
tags: ["SDK", "Browser", "Performance", "Architecture"]
readingMinutes: 11
---

写一个“能把数据发给后端”的前端上报脚本，五十行代码就够了；但要做一个**既不拖慢宿主业务、又在真实线上环境里尽量不丢数据**的前端监控 SDK，难点完全不在采集本身，而在资源竞争与极端边界。

前端 SDK 寄生在别人的页面里，与业务代码共享同一条主线程、同一个浏览器并发连接池、同一份 `localStorage` 配额，还要面对随时被用户关掉的标签页、移动端切后台冻结、以及广告拦截器的静默拦截。只追求性能，最简单的办法是丢数据；只追求不丢，最简单的办法是同步发请求和频繁写盘。两者都要，就必须把加载、限流、缓冲、压缩和退出兜底设计成一条互相配合的链路。

这篇文章结合我们在 OpenRUM 开发 `@openrum/browser` 的真实实践与源码细节，系统拆解一套高性能、低丢包前端上报 SDK 的完整架构设计。

## 整体架构：把“低开销”和“不丢数据”拆成四道防线

在设计 `@openrum/browser` 时，我们没有把逻辑揉成一团，而是按职责划成了四层非常薄的管道，每一层只解决一类具体故障：

```text
  [1] <head> 内联 loader（306 B gz）
       │ 零阻塞接入，记录早期调用参数与原始 Date.now()，捕获加载前崩溃
       ▼
  [2] ErrorLimiter（errorLimits.ts）
       │ 在拼装完整上下文快照之前，用 O(1) 指纹折叠死循环报错风暴
       ▼
  [3] PersistentQueue（queue.ts）
       │ 入队时只序列化一次，1 秒防抖批量写 localStorage，
       │ 超过 1,000 条 / 1 MiB 按 low -> normal -> critical 淘汰
       ▼
  [4] Sender（sender.ts + envelope.ts）
       ├── 常规批量 ──► 原生 gzip（>= 1 KiB）──► fetch（<= 60 KiB 开启 keepalive）
       ├── 页面退出 ──► 同步原始 JSON + 对半切批 ──► fetch(keepalive)，剩余落盘
       └── 429 / 5xx ──► 尊重 Retry-After 或指数退避（1s..60s）重入队，online 立即恢复
       ▼
  OpenRUM Ingest
```

下面顺着事件流动的方向，逐层拆开每一处关键决策，以及那些只有踩过线上坑才会意识到的细节。

## 一、加载与冷启动：首屏零阻塞，同时不漏掉早期崩溃

前端监控接入遇到的第一个死结，就是**首屏性能**和**启动期捕获**的冲突：

- 把完整 SDK 同步放进 `<head>`，下载和解析会直接阻塞关键渲染路径，拖慢 FCP 和 LCP。
- 改成 `async`、`defer` 或业务代码里动态引入，首屏快了，但最致命的一类故障全漏掉了：语法错误、CDN chunk 加载失败、以及 SDK 还没加载完就触发的框架 Hydration 崩溃。

### 两段式启动：306 字节内联桩 + 异步主包

成熟的做法是把 SDK 拆成两段：一段极小的内联桩脚本（`dist/loader.min.js`）直接内联在 `<head>` 里，完整主包（`dist/index.js`）走异步加载。

内联桩代码只干两件事：

1. 暴露极简的 API 队列桩（`init`、`captureEvent`、`setUser`、`setTag`、`setRoute`、`addBreadcrumb`、`close` 以及 `logger.*`），每次业务调用只往数组里推一条 `[method, args, Date.now()]`，把**事件真实发生的时间戳**当场锁住。
2. 挂载 `window` 的 `error` 和 `unhandledrejection` 监听，把启动阶段的未捕获异常先暂存进同一个数组。

等异步主包下载执行完毕，调用 `drainLoader()` 接管：先卸载桩监听器避免重复捕获，再按原始时间戳顺序把暂存的调用和早期异常重放进真正的客户端实例。这样既没有阻塞首屏渲染，又完整保留了启动期的崩溃时间线。

### 体积纪律：按需拆包 + CI 硬门禁

包体积不会因为某一次大改动突然失控，通常是在半年里每次加一点工具函数悄悄涨起来的。我们在仓库里用 `pnpm run sdk:size` 把所有构建产物的 gzip 体积直接做成 CI 门禁，超预算就红灯，并且把 Session Replay 这类重型能力拆成完全独立的按需包：

| 构建产物               | 实测体积（gzip）       | CI 预算上限       | 定位与职责                                               |
| ---------------------- | ---------------------- | ----------------- | -------------------------------------------------------- |
| `dist/loader.min.js`   | 306 B（minified 后 465 B）  | 1,024 B           | `<head>` 内联队列 + 加载前早期异常捕获                   |
| `dist/index.js`（ESM） | 21,546 B（约 21.0 KB） | 30,720 B（30 KB） | 核心 RUM 能力（错误、Web Vitals、API、资源、日志、会话） |
| `dist/index.iife.js`   | 21,694 B（约 21.2 KB） | 30,720 B（30 KB） | CDN 直接引入版本                                         |
| React / Vue 适配入口   | +851 B / +779 B        | 按需引入          | 框架 ErrorBoundary 与路由集成                            |
| Session Replay 包      | 独立拆包加载           | 按需开启          | 不启用回放的应用付出 0 字节                              |

传输层使用浏览器原生 API 完成持久化和压缩，避免额外引入存储或 gzip 库。核心包仍依赖 `web-vitals` 采集 Web Vitals。

## 二、主线程保护：别让监控代码把业务页面卡死

很多自研监控平时好好的，一到真实流量高峰或线上出 Bug 时就开始拖垮页面。主线程卡顿最常见的两个源头，是**报错风暴**和**反复全量序列化**。

### 1. 错误折叠必须发生在“上下文快照”之前

一个写坏的 React `useEffect`、失控的 `requestAnimationFrame` 或报错的定时器，一秒钟能抛出上百个完全相同的异常。

如果你的 SDK 每次捕获异常都先采集完整的用户属性、路由、设备信息、最近 50 条面包屑，拼出一个大对象之后再去做去重，那么报错风暴发生时，监控 SDK 自己就会吃光主线程 CPU，把一个原本还能点击的页面彻底卡死。

我们的原则是：**在构建完整上下文快照之前，先过一遍轻量级 `ErrorLimiter`**（`packages/browser-sdk/src/errorLimits.ts`）。它只取五个极便宜的字段拼出一个稳定指纹键：

```ts
export function errorKey(event: Pick<ErrorEvent, "error" | "fingerprint">): string {
  const { name, message, stack } = event.error;
  return `${event.error.mechanism === "custom"}\n${name}\n${message.slice(0, 512)}\n${topFrame(stack)}\n${event.fingerprint?.join("\n") ?? ""}`;
}
```

其中 `topFrame(stack)` 兼容 Chrome（`at f (url:1:2)`）以及 Firefox / Safari（`f@url:1:2`）的栈帧格式，并在提取第一帧时剥离 URL 上的 `?query` 与 `#hash`，避免同一行代码因为带了随机查询参数被当成不同错误。

风暴来袭时，只要指纹命中已有窗口，就不用再为同一个异常拼一遍完整的上下文快照。具体怎么处理？

- **首次出现立刻上报**：排查线上问题不需要干等去重窗口结束。
- **窗口内重复只计数**：默认 `errorDedupeWindowMs = 10_000`（10 秒），重复报错只更新次数和最后一次发生的时间。
- **按窗口汇总**：窗口到期时，如果有重复报错，就发一条带有 `repeat_count` 和最后一次发生时间的汇总事件，再开启下一个窗口。即使定时器一直在报错，也不用等它停下来才能看到汇总。
- **每分钟硬配额兜底**：设置 `maxErrorsPerMinute = 30`（汇总事件不占配额），即便业务代码一分钟内抛出 30 种*互不相同*的异常，也不会把用户带宽和服务端写入打爆。

### 2. “只序列化一次”的本地持久化队列

为了防止弱网、断网或页面刷新丢数据，SDK 通常需要把待发事件镜像一份到 `localStorage`。但最朴素的写法隐藏着一个严重的性能陷阱：

```ts
// 常见反模式：首屏 200 条资源事件会触发 200 次 O(N) 全量序列化与同步写盘
queue.push(event);
localStorage.setItem(key, JSON.stringify(queue));
```

首屏加载瞬间，页面往往会一口气触发上百条资源计时和接口请求事件。如果每 `add()` 一条就对整个数组跑一次 `JSON.stringify` 并同步写 `localStorage`，最早入队的图片加载记录，就会随着后面每一条事件反复序列化。队列越长，主线程做的重复工作就越多，累计开销达到 `O(N²)`。

在 `PersistentQueue`（`packages/browser-sdk/src/transport/queue.ts`）中，我们用三个手段把热路径开销压到接近零：

1. **入队时只序列化一次**：事件进入 `add()` 的瞬间就完成序列化并缓存结果，之后算容量直接用缓存的字节数，落盘时拼接已有的 JSON 片段，省去了对整个队列反复跑 `JSON.stringify` 的开销。
2. **无分配 UTF-8 字节计数**：用简单的 `charCodeAt` 循环直接算 UTF-8 字节长度，不在热路径上反复分配 `TextEncoder` 和 `Uint8Array`。
3. **1 秒防抖合并写盘，出队立即落盘**：高频 `add()` 触发写入时合并到最多每秒落盘一次（`PERSIST_DELAY_MS = 1_000`），写入时直接拼接缓存好的 JSON 片段（`"[" + entries.map(e => e.json).join(",") + "]"`）；但**出队和失败重入队会立刻写盘**，避免状态漂移；页面触发 `visibilitychange`（隐藏）和 `pagehide` 时也会强制立刻刷盘。

```ts
interface Entry {
  item: CapturedEvent;
  json: string; // 仅在 add() 时序列化一次，后续落盘直接拼接
  bytes: number; // 预先算好 UTF-8 字节数，容量统计变成 O(1) 加减
  context: string;
}
```

此外，存储键不能写死成一个全局常量。如果同源下跑了主应用和多个微前端子应用，各自对应不同的 OpenRUM 项目，共用同一个 key 会互相覆盖队列。我们用 FNV-1a 对 `endpoint + writeKey` 做哈希，生成 `openrum.queue.v1.<hash>`，实现天然的同源多项目隔离。

### 3. 有界缓存与分级淘汰：保护致命错误不被噪声挤掉

本地存储空间有限，如果不设上限，用户长时间离线就会直接撑爆 `localStorage` 配额并拖累业务自己的缓存。`PersistentQueue` 严格限制了两个硬边界：**最多 `1,000` 条事件、总负载不超过 `1 MiB`（`1,048,576` 字节）**。

更关键的是**满载时先丢谁**。简单的 FIFO（先进先出）在真实场景里很糟糕：如果先发生了一次致命 JS 崩溃，紧接着页面又加载了一堆失败的图片和埋点日志，FIFO 会把最值钱的错误事件给挤掉。

因此我们按事件价值划分三级优先级，触达上限时严格按 **`low` → `normal` → `critical`** 顺序淘汰：

- `low`：资源加载（`resource`）、性能指标（`vitals`）等高噪统计类事件，最先被淘汰。
- `normal`：API 请求（`api`）、日志（`log`）、页面浏览（`view`）。
- `critical`：错误与崩溃（`error`），最后才会被触碰。

同时所有存储操作都包裹在异常捕获里，一旦遇到无痕模式禁用存储或 `QuotaExceededError`，自动降级为纯内存队列并记录内部诊断计数，绝不向宿主业务抛异常。

## 三、传输与压缩：省带宽、抗抖动、响应服务端反压

数据攒在队列里之后，传输层（`Sender` + `envelope.ts`）要同时处理网络效率、包体限制和后端过载保护。

### 1. 多维批量封包与自动二分降批

单条发请求太浪费连接，一次发太大又容易撞上代理层或浏览器限制。我们同时约束三个维度：

- **时间窗口**：默认每 `5,000 ms` 触发一次常规 flush。
- **单批条数**：上限 `MAX_BATCH_EVENTS = 100` 条。
- **单批体积**：未压缩不超过 `1 MiB`，压缩后不超过 `256 KiB`。

如果某批事件编码后超出了体积上限，`#fittingBatch()` 会把批次大小**对半切分**重新编码，直到刚好塞进上限为止。如果退化到只剩单条事件依然超标（比如业务塞了一个几兆的自定义字段），直接丢弃这条毒丸事件并记账，绝不让它永久卡死整个队列。

### 2. 按阈值启用原生 `CompressionStream("gzip")`

在浏览器端做请求体压缩，最容易犯的错是为了兼容老内核把一个 10 KB 的 JS gzip 库打包进 SDK，结果所有现代浏览器用户都要白白多下载 10 KB 代码。

我们的策略很克制：

- 优先调用浏览器原生 `CompressionStream("gzip")`，**零额外包体积**。
- 仅在原始 JSON 达到 **`1,024` 字节及以上**时才启用压缩；小包直接明文发出，省掉流式编排和 gzip 头开销。
- 压完之后拿压缩体积和原始体积比一下，**如果压完反而没变小，自动退回未压缩 JSON**。
- 遇到不支持 `CompressionStream` 的老旧环境，静默降级为明文 JSON，不引入 polyfill。

### 3. 明确的状态机处理后端反压与离线恢复

网络请求失败不能一刀切重试，不同状态码背后的语义完全不同：

| 响应状态               | 含义                   | SDK 处理策略                                                                                       |
| ---------------------- | ---------------------- | -------------------------------------------------------------------------------------------------- |
| `2xx`                  | 服务端已接收           | 确认送达，重置退避计数                                                                             |
| `401 / 403`            | 凭证无效或项目已停用   | **永久停用本次会话上报**，避免错误配置把接口打成死循环                                             |
| `429 / 5xx` 或网络异常 | 限流、服务端抖动或断网 | 优先解析 `Retry-After` 响应头；没有则走带随机抖动的指数退避（`1s` 起步，封顶 `60s`），事件重回队列 |
| 其他 `4xx`             | 协议或单批数据非法     | 丢弃该批避免阻塞后续合法数据                                                                       |

当设备断网时，暂停无效发包，待发事件暂存在 `PersistentQueue` 中；一旦浏览器触发 `online` 事件，就立即调度一次 flush，分批补发队列里积压的事件。

## 四、最难的一公里：页面退出时如何不丢、也不重复统计

绝大多数前端上报 SDK 丢数据，都丢在用户点击外链跳转、刷新页面、关闭标签页，或者在手机上直接把 App 切进后台的那一瞬间。

### 1. 告别 `unload` / `beforeunload`，改用 `visibilitychange` + `pagehide`

老文章里常写监听 `beforeunload` 或 `unload`，在现代浏览器里这已经是反模式：

- 在页面上注册 `unload` 会直接破坏浏览器的往返缓存（bfcache），让用户的“后退”变慢。
- 在 iOS Safari 和 Android Chrome 上，用户切回桌面后系统直接挂起或回收标签页，**`unload` 根本不会触发**。

真正可靠的组合是两个事件：

- **`visibilitychange`（`document.hidden === true`）**：用户切标签页或手机切后台时第一时间触发。此时立刻 `persist()` 刷盘，并趁着 JS 线程还活着发一次带 `keepalive` 的常规 flush。
- **`pagehide`**：页面真正卸载或进入 bfcache 前的最后机会（配合 `pageshow` 在从 bfcache 恢复时解除“正在离开”标记）。

### 2. 为什么我们放弃了 `navigator.sendBeacon()`

很多团队到了 `pagehide` 这步，第一反应是调 `navigator.sendBeacon()`。我们第一版也是这么做的，但在真实线上环境撞上了三个硬伤：

1. **隐私规则静默吞数据，API 却返回 `true`**：EasyPrivacy 等常见规则列表会按资源类型拦截跨站 `ping` 请求（浏览器正是把 `sendBeacon()` 标记为 `ping`）。致命之处在于，`sendBeacon()` 把请求交给网络层后就会立刻向 JS 返回 `true`，随后请求在网络层被拦截。SDK 以为发送成功，直接把队列清空了，连重入队的机会都没有。
2. **无法自定义请求头**：不能方便地携带标准认证 Header 或 `Content-Encoding: gzip`，逼着你把鉴权参数塞进 URL 查询串或改写 `Content-Type`。
3. **没有响应状态码反馈**：发出去之后完全不知道服务端返回的是 `200`、`401` 还是 `429 Retry-After`，反压和重试机制形同虚设。

因此我们把传输层统一收口到了 `fetch(..., { keepalive: true })`。但要把它用稳，必须解决三个很容易踩空的底层细节。

### 3. 用好 `fetch({ keepalive: true })` 的三个关键工程细节

#### 细节一：追踪全页面共享的 64 KiB keepalive 额度

浏览器规范对 `keepalive: true` 的请求体设了 **64 KiB** 的上限，而且这个上限是**当前文档所有在途 keepalive 请求共享的总和**，不是单次请求的限制。

如果前一批 40 KiB 的 keepalive 请求还在路上，第二批 30 KiB 又同时发出去，第二个 `fetch()` 返回的 Promise 就会被拒绝。`Sender` 用 `#keepaliveBytes` 记录自己发出的在途请求体大小，把自身预算控制在 **`MAX_KEEPALIVE_BYTES = 60 KiB`**。请求头不占这份额度。预留的 4 KiB 是给页面上其他脚本留的余量，但 SDK 无法知道它们实际用了多少。

#### 细节二：`pagehide` 必须走“同步、未压缩”的快速通道

这是一个非常隐蔽的竞态坑：常规上报里我们用 `await encodeEnvelope()` 跑异步 `CompressionStream("gzip")`。但如果在 `pagehide` 回调里也去 `await` 一次异步 gzip，只要把控制权交回事件循环，浏览器往往在 `fetch()` 还没调起来之前就把文档上下文销毁了。

所以 `#sendOnPageHide()` 必须**全程同步执行**：

1. 直接用同步的 `TextEncoder` 把当前批次编码成未压缩 JSON。
2. 如果超出剩余的 keepalive 预算（`60 KiB - #keepaliveBytes`），把批次对半切，直到塞得进为止。
3. 同步调起 `fetch(..., { keepalive: true })` 并立即将该批事件出队、累加 `#keepaliveBytes`。
4. 预算用尽后循环立刻结束，最后调用一次 `this.#queue.persist()`——**发出去的已经出队，发不出去的稳稳留在 `localStorage` 里**，等用户下次打开同源页面时自动补发。

#### 细节三：乐观出队 + `#pageHides` 世代号，根治重复统计

`keepalive` 请求的最大特性是“活得比页面久”。但这也带来一个经典的重复统计隐患：

假设你等到 `await fetch()` 返回 `200` 才把事件从 `localStorage` 里删掉。当用户在站点内点击跳转到下一页时，旧页面的 keepalive 请求已经在浏览器底层继续发往服务端了，但旧页面可能来不及处理响应。下一页刚一打开，`PersistentQueue` 就把这批“还在盘里”的事件原样读出来又发了一遍。如果服务端两次都收到了这批事件，**一次正常跳转就可能让同一条报错被统计两次**。

解决这个问题的核心是**乐观出队**，再用一个单调递增的 `#pageHides` 世代号，判断请求期间是否发生过页面跳转。它能告诉我们页面离开过，却无法证明请求已经送达。遇到这种结果不明的网络异常，我们选择不重发这批 keepalive 事件。

```ts
async #send({ events, encoded }: Batch): Promise<SendOutcome> {
  const bytes = encoded.body.byteLength;
  const keepalive = this.#fitsKeepalive(encoded);
  const pageHides = this.#pageHides;

  // 在发起 keepalive 请求前先出队并立刻落盘，
  // 防止页面跳转后下一页从 localStorage 读到同一批在途事件导致重复统计
  if (keepalive) {
    this.#keepaliveBytes += bytes;
    this.#queue.remove(events);
  }

  try {
    const response = await this.#post(encoded.body, encoded.compressed, keepalive);
    return this.#settle(events, classify(response, this.#runtime.now?.()));
  } catch {
    // 如果请求期间触发过 pagehide，大概率只是当前页面上下文被回收，
    // 底层 keepalive 请求仍在继续；此时重入队会在下次访问造成双倍计数。
    if (keepalive && this.#pageHides !== pageHides) return { kind: "rejected" };
    return this.#settle(events, { kind: "retry" });
  } finally {
    if (keepalive) this.#keepaliveBytes -= bytes;
  }
}
```

此外，在常规异步 `#drain()` 循环里，每当 `await` 完异步 gzip 准备发送前，我们还会检查一次 `#queue.includesAll(batch.events)` 和 `#leaving` 标记：如果刚才压缩期间刚好触发了 `pagehide`，说明同步兜底通道可能已经把这批事件发走了，异步循环直接跳过，避免把同一批事件再发一遍。

## 五、设计对照清单与诚实的边界取舍

把上面的方案收拢成一张速查表，方便你在设计或评审自己的上报 SDK 时逐项核对：

| 场景     | 常见做法的坑                                            | 我们的设计                                                                             | 残余边界与取舍                                               |
| -------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| 首屏加载 | 同步引入阻塞渲染；异步引入漏掉启动期报错                | 306 B `<head>` 内联桩队列 + 异步 21 KB 主包 `drainLoader()`                            | 需要业务在 HTML 模板里放一小段内联代码                       |
| 报错风暴 | 先拼全量上下文再去重，主线程被卡死                      | 快照前 `ErrorLimiter` 轻量指纹 + 10 秒折叠 `repeat_count` + 30/min 硬预算              | 每分钟超过 30 种*不同*错误时，超额部分只记诊断数             |
| 突发写盘 | 每次 `add()` 全量 `JSON.stringify` 写 `localStorage`    | 入队单次序列化 + 缓存字节数 + 1 秒防抖合并写盘 + FNV-1a 键隔离                         | 无痕模式禁用 `localStorage` 时降级为纯内存队列               |
| 离线积压 | 无上限写爆配额，或 FIFO 把错误挤掉                      | `1,000` 条 / `1 MiB` 硬边界，按 `low → normal → critical` 淘汰                         | 极端长期离线时，低优资源/性能数据会先被丢弃                  |
| 带宽压缩 | 引入 JS gzip 库拖大包体积，或小包也强行压缩             | `>= 1 KiB` 才用原生 `CompressionStream`，无收益自动回退明文                            | 不支持原生 `CompressionStream` 的旧内核发未压缩 JSON         |
| 页面退出 | `unload` 破坏 bfcache；`sendBeacon` 被拦截仍返回 `true` | `visibilitychange` + `pagehide` 同步无压缩 `fetch(keepalive)` + 60 KiB 预算 + 乐观出队 | 强关标签页且积压超过 60 KiB 时，超出部分需等下次同源访问补发 |

没有任何前端方案能在**不依赖服务端配合且不阻塞用户关闭浏览器**的前提下做到数学意义上的 100% 必达。比如，当用户关闭标签页的那一毫秒刚好断网，乐观出队的那一批数据确实会丢；当离线积压超过 60 KiB 且用户永远不再打开这个域名，留在 `localStorage` 里的尾批数据也不会到达。

这也是我们把“发出去”和“收到确认”分开讨论的原因。页面还在时，明确失败的请求可以重试。页面已经离开、请求结果又无法确认时，我们宁愿承担这一次漏报的风险，也不让下一页把还在路上的事件再发一遍。

## 源码与延伸阅读

上述四层机制分布在 OpenRUM 仓库的五个 TypeScript 文件中，可以直接翻阅实现与单元测试：

- 内联加载桩：[packages/browser-sdk/src/loader/snippet.ts](https://github.com/open-rum/openrum/blob/main/packages/browser-sdk/src/loader/snippet.ts)
- 报错风暴限流：[packages/browser-sdk/src/errorLimits.ts](https://github.com/open-rum/openrum/blob/main/packages/browser-sdk/src/errorLimits.ts)
- 单次序列化优先级队列：[packages/browser-sdk/src/transport/queue.ts](https://github.com/open-rum/openrum/blob/main/packages/browser-sdk/src/transport/queue.ts)
- 压缩封包与 Keepalive 传输：[packages/browser-sdk/src/transport/envelope.ts](https://github.com/open-rum/openrum/blob/main/packages/browser-sdk/src/transport/envelope.ts)、[packages/browser-sdk/src/transport/sender.ts](https://github.com/open-rum/openrum/blob/main/packages/browser-sdk/src/transport/sender.ts)

如果你想把这套 SDK 接入自己的前端项目，可以查看[浏览器 SDK 文档](/zh/docs/sdk/browser/)；如果在实际浏览器内核里遇到过更刁钻的 `pagehide`、`bfcache` 或 `keepalive` 边界问题，欢迎在 [GitHub Issues](https://github.com/open-rum/openrum/issues) 一起讨论。
