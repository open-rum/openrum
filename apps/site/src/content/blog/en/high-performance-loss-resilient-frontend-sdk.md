---
title: "How to Design a High-Performance, Loss-Resilient Frontend Telemetry SDK"
description: "See how OpenRUM groups repeated errors, queues events offline, and sends data as the page closes without slowing it down."
cover: "/blog/covers/sdk-cloud-courier.webp"
coverAlt: "A yellow robot in mint headphones rides a paper plane with the OpenRUM logo, carrying heart-sealed letters over a rainbow and pink clouds."
publishedAt: 2026-12-29
author: "eijil"
authorUrl: "https://github.com/eijil"
tags: ["SDK", "Browser", "Performance", "Architecture"]
readingMinutes: 11
---

Writing a browser script that posts JSON to an endpoint takes fifty lines. Building a frontend telemetry SDK that stays off the critical path while surviving closed tabs, offline spells, ad blockers, and error storms is a different engineering problem altogether.

A browser SDK is a guest inside someone else's application. It shares the main thread, the browser's connection pool, `localStorage` quota, and an unpredictable mobile page lifecycle. Making an SDK fast is easy if you drop events. Making it never drop events is easy if you block the main thread and spam the network. Doing both requires treating loading, deduplication, buffering, compression, and page-exit delivery as one coordinated system.

This guide walks through the full architecture we built for `@openrum/browser` in OpenRUM, the concrete failure modes behind each layer, and the trade-offs we still accept.

## The 4-layer architecture at a glance

Rather than hiding every responsibility behind one monolithic transport class, we split the pipeline into four thin layers. Each layer owns one failure mode:

```text
  [1] <head> inline loader (306 B gz)
       │ zero render blocking; queues early calls with original Date.now()
       ▼
  [2] ErrorLimiter (errorLimits.ts)
       │ folds burst repeats in O(1) before snapshotting full context
       ▼
  [3] PersistentQueue (queue.ts)
       │ serializes once, debounces localStorage writes (1s),
       │ evicts low -> normal -> critical under 1,000 events / 1 MiB
       ▼
  [4] Sender (sender.ts + envelope.ts)
       ├── normal flush ──► native gzip (>= 1 KiB) ──► fetch (keepalive if <= 60 KiB)
       ├── pagehide     ──► sync raw JSON + halving ──► fetch(keepalive), rest to storage
       └── 429 / 5xx    ──► Retry-After or jittered backoff (1s..60s), flush on online
       ▼
  OpenRUM Ingest
```

Let's walk through each layer in the order an event travels.

## 1. Cold start: zero render blocking without missing boot-time crashes

Every monitoring integration starts with the same tension between paint speed and early visibility.

If you load the full SDK synchronously in `<head>`, you delay FCP and LCP. If you load it with `async`, `defer`, or a late dynamic import, you miss the exact failures that hurt users most: syntax errors, broken chunk downloads, and framework hydration crashes that fire before the SDK arrives.

### Two-stage boot: a 306-byte inline stub plus an async core bundle

The clean escape hatch is splitting initialization into a tiny inline stub (`dist/loader.min.js`) inside `<head>` and an asynchronously loaded core bundle (`dist/index.js`).

The inline stub does only two things:

1. It exposes lightweight queue stubs (`init`, `captureEvent`, `setUser`, `setTag`, `setRoute`, `addBreadcrumb`, `close`, and `logger.*`) that append `[method, args, Date.now()]` tuples onto an array, locking in the true timestamp of every call.
2. It registers passive `window` listeners for `error` and `unhandledrejection` so boot-time crashes land in the same queue.

Once the async bundle loads, `drainLoader()` detaches the stub listeners to avoid duplicates and replays the buffered calls and crashes in chronological order using their original timestamps. Your app pays virtually zero render-blocking cost and still captures early boot failures.

### Bundle discipline: opt-in splitting and CI size gates

SDK bundles rarely bloat in a single PR. They creep up over six months of small helpers. We enforce hard gzip size budgets in CI via `pnpm run sdk:size` and keep heavy opt-in features such as Session Replay in separate bundles so apps that do not enable replay pay zero bytes:

| Build artifact        | Measured size (gzipped) | CI budget        | Responsibility                                                    |
| --------------------- | ----------------------- | ---------------- | ----------------------------------------------------------------- |
| `dist/loader.min.js`  | 306 B (465 B minified)  | 1,024 B          | Inline `<head>` queue + early crash capture                       |
| `dist/index.js` (ESM) | 21,546 B (~21.0 KB)     | 30,720 B (30 KB) | Core RUM SDK (errors, Web Vitals, API, resources, logs, sessions) |
| `dist/index.iife.js`  | 21,694 B (~21.2 KB)     | 30,720 B (30 KB) | CDN drop-in bundle                                                |
| React / Vue entries   | +851 B / +779 B         | Opt-in           | Framework error boundaries and router hooks                       |
| Session Replay bundle | Separate chunk          | Opt-in           | 0 bytes paid when replay is disabled                              |

The transport layers use browser-native APIs for persistence and compression, avoiding extra storage or gzip libraries. The core SDK still depends on `web-vitals` for Web Vitals collection.

## 2. Protecting the main thread under error storms and event bursts

Most homemade telemetry scripts feel fine in staging and then stall real user tabs under two predictable spikes: infinite error loops and page-load resource bursts.

### Fold error storms before taking a context snapshot

A broken React `useEffect`, a failing `requestAnimationFrame`, or a tight polling loop can throw the same error hundreds of times per second.

If your SDK collects breadcrumbs, user metadata, route state, and device context on every exception and deduplicates afterward, the monitoring library turns a noisy bug into a frozen tab.

Our rule is to run `ErrorLimiter` (`packages/browser-sdk/src/errorLimits.ts`) **before** snapshotting full context. It builds a compact identity key from five cheap fields:

```ts
export function errorKey(event: Pick<ErrorEvent, "error" | "fingerprint">): string {
  const { name, message, stack } = event.error;
  return `${event.error.mechanism === "custom"}\n${name}\n${message.slice(0, 512)}\n${topFrame(stack)}\n${event.fingerprint?.join("\n") ?? ""}`;
}
```

`topFrame(stack)` handles Chrome (`at f (url:1:2)`) as well as Firefox and Safari (`f@url:1:2`) frames, stripping `?query` and `#hash` from script URLs so cache-busting query strings do not split one crash into thousands of fake keys.

During a storm, a matching fingerprint lets us skip building another full context snapshot.

- **First occurrence sends immediately** so you never wait out a timer to see a fresh failure.
- **Repeats inside the window are only counted.** `errorDedupeWindowMs` defaults to `10,000` ms and each repeat updates the count and the last occurrence time.
- **Summarize at the end of each window.** If there were repeats, the SDK sends a summary with `repeat_count` and the last occurrence time, then opens another window. You get summaries even while the timer keeps throwing.
- **A per-minute hard cap (`maxErrorsPerMinute = 30`)** bounds worst-case egress even if broken code throws 30 _distinct_ exceptions in sixty seconds (summary events are excluded from the budget).

### Serialize once in `PersistentQueue`

Mirroring queued events to `localStorage` keeps telemetry alive across reloads and offline periods. The naive version hides an `O(N²)` main-thread stall:

```ts
// Anti-pattern: 200 resource timing events trigger 200 full-array serializations
queue.push(event);
localStorage.setItem(key, JSON.stringify(queue));
```

During page load, an app can emit hundreds of resource timing and API events in a single second. With each `add()`, the main thread serializes the first image timing all over again, even though that record hasn’t changed. The work adds up to `O(N²)` as the queue grows.

`PersistentQueue` (`packages/browser-sdk/src/transport/queue.ts`) eliminates repeated work in three ways:

1. **Serialize once on `add()`.** Every entry caches its serialized JSON string, byte length, and context key when inserted. Limit checks, batching, and storage writes never call `JSON.stringify` on the queue again.
2. **Allocation-free UTF-8 byte accounting.** A tight `charCodeAt` loop computes UTF-8 byte size directly instead of allocating `TextEncoder` buffers on every event.
3. **Debounced writes on bursts, immediate writes on removals.** Bursts of `add()` calls coalesce into at most one `localStorage.setItem()` per second (`PERSIST_DELAY_MS = 1_000`), joining pre-serialized strings (`"[" + entries.map(e => e.json).join(",") + "]"`). Removals and requeues persist immediately so optimistic dequeue stays consistent, and `visibilitychange` (hidden) plus `pagehide` force an immediate flush to disk.

```ts
interface Entry {
  item: CapturedEvent;
  json: string; // computed once on add(); reused for every persist
  bytes: number; // precomputed UTF-8 byte count for O(1) limit tracking
  context: string;
}
```

Storage keys should also never be a single global constant. If a host app and an embedded micro-frontend share an origin while reporting to different projects, a shared key causes them to overwrite each other's buffers. Hashing `endpoint + writeKey` with FNV-1a into `openrum.queue.v1.<hash>` keeps queues cleanly isolated.

### Bounded storage with priority eviction

Unbounded offline queues eventually hit browser storage quotas and break the host app's own persistence. `PersistentQueue` enforces two hard ceilings: **`1,000` events** and **`1 MiB` (`1,048,576` bytes)**.

Equally important is **what gets dropped first**. Plain FIFO eviction is the wrong default for RUM: if an uncaught crash happens and an image gallery then fires 900 resource events while offline, FIFO evicts the crash.

Instead, eviction follows strict priority tiers from **`low` to `normal` to `critical`**:

- `low`: high-volume telemetry (`resource`, `vitals`) evicted first.
- `normal`: `api`, `log`, and `view` events.
- `critical`: `error` events, evicted only as a last resort.

All storage reads and writes catch `QuotaExceededError` and `SecurityError`, degrading silently to an in-memory queue and incrementing `persistenceErrors` so telemetry never breaks private browsing sessions.

## 3. Batching, native compression, and backpressure

Once events sit safely in the queue, the transport layer (`Sender` and `envelope.ts`) balances request count, payload size, and server health.

### Multi-dimensional batching with automatic halving

Flush timing and payload caps work together:

- **Interval trigger**: flushes every `5,000` ms while active.
- **Event cap**: `MAX_BATCH_EVENTS = 100` events per envelope.
- **Byte cap**: `1 MiB` uncompressed and `256 KiB` compressed.

When an encoded batch exceeds the limit, `#fittingBatch()` halves the batch size and re-encodes until it fits. If a single event is still too large on its own, the sender drops that poison-pill event and records a rejection instead of wedging the queue forever.

### Threshold-gated native `CompressionStream("gzip")`

Bundling a 10 KB JavaScript gzip library into a monitoring SDK forces every modern browser user to download code their browser already ships natively.

Our compression rules are deliberately pragmatic:

- Use native `CompressionStream("gzip")` with zero bundle cost.
- Skip compression below **`1,024` bytes** because gzip headers and stream setup rarely pay off on tiny heartbeats.
- Compare byte lengths after compression and **fall back to raw JSON if gzip is not smaller**.
- On older runtimes without `CompressionStream`, send plain JSON instead of shipping a polyfill.

### Explicit HTTP state machine for retries and rate limits

Failed batches should never retry blindly. Different HTTP statuses require different responses:

| Response                     | Meaning                        | SDK action                                                                                       |
| ---------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------ |
| `2xx`                        | Batch accepted                 | Clear retry attempt counter                                                                      |
| `401 / 403`                  | Invalid or revoked write key   | **Disable sender for the session** so misconfigured keys never hammer the server                 |
| `429 / 5xx` or network error | Rate limit, outage, or offline | Respect `Retry-After` if present, else jittered exponential backoff (`1s` to `60s`), and requeue |
| Other `4xx`                  | Malformed payload              | Drop the bad batch so later valid events keep flowing                                            |

While `navigator.onLine` is false, the sender stops burning retries and lets `PersistentQueue` buffer safely. As soon as the browser fires `online`, `Sender` schedules an immediate flush.

## 4. The hardest mile: page exits without data loss or double counting

Most real-world telemetry loss happens in the final milliseconds of a visit: clicking an outbound link, refreshing, closing a tab, or switching apps on mobile.

### Leave `unload` behind; build on `visibilitychange` and `pagehide`

Classic tutorials wire flushes to `beforeunload` or `unload`. In modern browsers, both are liabilities:

- Registering an `unload` listener disables back-forward cache (bfcache), slowing down browser navigation.
- On iOS Safari and Android Chrome, backgrounded tabs are frozen or killed by the OS without ever firing `unload`.

Two lifecycle signals cover modern desktop and mobile reliably:

- **`visibilitychange` (`document.hidden === true`)**: fires the moment a user switches tabs or backgrounds the browser. Persist the queue immediately and trigger a keepalive flush while the JS runtime is still alive.
- **`pagehide`**: the last hook before unload or bfcache entry (paired with `pageshow` to clear the leaving flag if the page is later restored from bfcache).

### Why we stopped using `navigator.sendBeacon()`

Our first transport used `navigator.sendBeacon()` on exit, just like most guides recommend. Production traffic exposed three problems that made us delete it:

1. **Privacy lists silently drop `ping` requests while the browser still returns `true`.** EasyPrivacy blocks cross-site requests tagged with resource type `ping` (the type browsers assign to `sendBeacon()`). Because the browser hands the request off before filtering it, `sendBeacon()` still returns `true` to JavaScript. Your SDK assumes delivery succeeded, deletes the batch, and never retries.
2. **No custom headers.** Sending standard auth headers or `Content-Encoding: gzip` cleanly is awkward without pushing tokens into query strings.
3. **Zero status feedback.** You cannot tell `200`, `401`, and `429 Retry-After` apart, breaking both authentication cutoffs and server backpressure.

Replacing `sendBeacon()` with `fetch(..., { keepalive: true })` solved all three, and immediately surfaced three subtler edge cases.

### Three details that make `fetch({ keepalive: true })` reliable

#### Detail 1: Track the document-wide 64 KiB keepalive ceiling

The Fetch spec caps `keepalive: true` payloads at **64 KiB across all in-flight keepalive requests for the entire document**, not per call.

If a 40 KiB keepalive request is still in flight and you fire a 30 KiB keepalive request beside it, the second `fetch()` returns a rejected promise. `Sender` tracks its own in-flight body bytes in `#keepaliveBytes` and caps its budget at **`MAX_KEEPALIVE_BYTES = 60 KiB`**. Headers don’t count toward this limit. The remaining 4 KiB leaves some room for other scripts, whose usage the SDK can’t track.

#### Detail 2: Run a synchronous, uncompressed fast path on `pagehide`

Normal flushes `await encodeEnvelope()` to run async `CompressionStream("gzip")`. Inside a `pagehide` handler, awaiting an async stream yields back to the event loop and gives the browser time to tear down the document before `fetch()` even starts.

So `#sendOnPageHide()` runs strictly synchronously:

1. Encode the batch with synchronous `TextEncoder` as uncompressed JSON.
2. If the encoded bytes exceed the remaining keepalive budget (`60 KiB - #keepaliveBytes`), halve the batch until it fits.
3. Fire `fetch(..., { keepalive: true })` synchronously, dequeue those events, and add their size to `#keepaliveBytes`.
4. Stop once the budget is spent and call `this.#queue.persist()` so whatever did not fit stays safely in `localStorage` for the next visit to your origin.

#### Detail 3: Optimistic dequeue plus a `#pageHides` generation counter

Because a keepalive request outlives the document, leaving its events in `localStorage` until the `Promise` settles creates a nasty duplicate-delivery bug.

When a user navigates to the next page on your site, the old tab's keepalive request continues to the server in the browser process, while the JS execution context is torn down before `await fetch()` resolves. The next page boots up, reads the still-persisted events from `localStorage`, and sends the entire batch a second time, doubling PV, session metrics, and error counts in ClickHouse.

The fix is **optimistic dequeue** paired with a monotonically increasing `#pageHides` counter that tells us whether the page left during the request. The counter can’t tell us whether the server received the batch. If a keepalive request fails with a network error after the page leaves, we skip the retry.

```ts
async #send({ events, encoded }: Batch): Promise<SendOutcome> {
  const bytes = encoded.body.byteLength;
  const keepalive = this.#fitsKeepalive(encoded);
  const pageHides = this.#pageHides;

  // Dequeue and persist before awaiting fetch so the next page does not
  // resend a keepalive batch that is already in flight after navigation.
  if (keepalive) {
    this.#keepaliveBytes += bytes;
    this.#queue.remove(events);
  }

  try {
    const response = await this.#post(encoded.body, encoded.compressed, keepalive);
    return this.#settle(events, classify(response, this.#runtime.now?.()));
  } catch {
    // If pagehide fired mid-flight, the JS context was likely torn down while
    // the keepalive request kept going; requeueing would double-count rollups.
    if (keepalive && this.#pageHides !== pageHides) return { kind: "rejected" };
    return this.#settle(events, { kind: "retry" });
  } finally {
    if (keepalive) this.#keepaliveBytes -= bytes;
  }
}
```

In the async `#drain()` loop, we also check `#queue.includesAll(batch.events)` and `#leaving` right after `await` completes: if `pagehide` fired while gzip was running and already flushed those events synchronously, the async loop skips them cleanly.

## 5. Design checklist and honest trade-offs

Here is the full decision matrix we use when reviewing changes to `@openrum/browser`:

| Scenario          | Common trap                                                  | Our design                                                                                    | Remaining boundary                                                      |
| ----------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Cold start        | Sync `<script>` slows paint; async misses boot crashes       | 306 B inline `<head>` queue + 21 KB async core + `drainLoader()`                              | Requires placing a tiny inline snippet in the HTML template             |
| Error storms      | Deduplicating after building full context freezes the tab    | Pre-snapshot `ErrorLimiter` + 10s `repeat_count` folding + 30/min cap                         | Over 30 _distinct_ errors/min only increment drop diagnostics           |
| Burst persistence | Full-array `JSON.stringify` on every `add()`                 | Serialize once + cached UTF-8 bytes + 1s debounced writes + FNV-1a key                        | Private windows without `localStorage` degrade to in-memory             |
| Offline backlog   | Unbounded growth or FIFO evicting crashes                    | `1,000` events / `1 MiB` cap, evicting `low` then `normal` then `critical`                    | Very long offline periods shed low-priority resource/vital events first |
| Compression       | Shipping a JS gzip library or compressing tiny payloads      | Native `CompressionStream` at `>= 1 KiB`, raw fallback if no gain                             | Legacy browsers without `CompressionStream` send raw JSON               |
| Page exit         | `unload` breaks bfcache; blocked `sendBeacon` returns `true` | `visibilitychange` + sync uncompressed `pagehide` keepalive + 60 KiB cap + optimistic dequeue | Hard tab closes over 60 KiB wait for the next same-origin visit         |

No browser SDK can promise mathematically guaranteed delivery without blocking tab close or double-counting normal navigation. If a user loses Wi-Fi at the exact millisecond they close the tab, an optimistically dequeued exit batch will be lost. If they generate 150 KiB of events and never revisit your origin, the tail persisted in `localStorage` stays local.

While the page is active, we can retry transient failures. When the page leaves and the outcome is unknown, we accept the risk of losing a report to avoid sending the same in-flight event again on the next page.

## Read the source or try it yourself

The four layers are implemented across five TypeScript modules in the OpenRUM repository:

- Inline boot loader: [packages/browser-sdk/src/loader/snippet.ts](https://github.com/open-rum/openrum/blob/main/packages/browser-sdk/src/loader/snippet.ts)
- Pre-snapshot error limiter: [packages/browser-sdk/src/errorLimits.ts](https://github.com/open-rum/openrum/blob/main/packages/browser-sdk/src/errorLimits.ts)
- Serialize-once priority queue: [packages/browser-sdk/src/transport/queue.ts](https://github.com/open-rum/openrum/blob/main/packages/browser-sdk/src/transport/queue.ts)
- Compression and keepalive transport: [packages/browser-sdk/src/transport/envelope.ts](https://github.com/open-rum/openrum/blob/main/packages/browser-sdk/src/transport/envelope.ts), [packages/browser-sdk/src/transport/sender.ts](https://github.com/open-rum/openrum/blob/main/packages/browser-sdk/src/transport/sender.ts)

To wire `@openrum/browser` into an application, start with the [Browser SDK documentation](/docs/sdk/browser/). If you have run into a weirder `pagehide`, `bfcache`, or `keepalive` edge case in production browsers, open an issue on [GitHub](https://github.com/open-rum/openrum/issues).
