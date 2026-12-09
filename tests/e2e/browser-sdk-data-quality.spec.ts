import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

// The Browser SDK's data-quality behaviour in a real browser: error repeats and the
// per-minute budget, setRoute, and one sampling decision per Session. The built IIFE
// bundle runs on a page served by the test; ingest and remote configuration are
// answered in-process, so no Instance is needed.

const sdkPath = join(__dirname, "../../packages/browser-sdk/dist/index.iife.js");
let sdk = "";

test.beforeAll(() => {
  // Built here so the spec always exercises the current source.
  execFileSync("pnpm", ["--filter", "@openrum/browser", "build"], { stdio: "ignore" });
  sdk = readFileSync(sdkPath, "utf8");
});

type Captured = {
  context: { session_id: string; page_id: string; page: { url: string; route?: string } };
  event: Record<string, unknown> & { type: string; error?: { message: string } };
};

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};

/** Opens a page running the SDK and returns every Event it sends. */
async function openSDKPage(
  page: Page,
  { config = {}, init = {}, before = "" }: { config?: object; init?: object; before?: string },
) {
  const events: Captured[] = [];
  await page.route("https://rum.example.test/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (request.url().endsWith("/api/v1/sdk/config")) {
      return route.fulfill({
        status: 200,
        headers: cors,
        contentType: "application/json",
        body: JSON.stringify({
          version: 1,
          effectiveAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
          refreshAfterSeconds: 300,
          eventSampleRate: 1,
          apiSampleRate: 1,
          errorSampleRate: 1,
          emergency: false,
          apiCapture: {},
          ...config,
        }),
      });
    }
    let body = request.postDataBuffer() ?? Buffer.alloc(0);
    if (request.headers()["content-encoding"] === "gzip") body = gunzipSync(body);
    const envelope = JSON.parse(body.toString("utf8")) as {
      context: Captured["context"];
      events: Captured["event"][];
    };
    for (const event of envelope.events) events.push({ context: envelope.context, event });
    return route.fulfill({
      status: 202,
      headers: cors,
      contentType: "application/json",
      body: JSON.stringify({ accepted: envelope.events.length, rejected: [] }),
    });
  });
  await page.route("https://app.example.test/**", (route) => {
    if (route.request().url().includes("/api/"))
      return route.fulfill({
        status: 200,
        headers: cors,
        contentType: "application/json",
        body: "{}",
      });
    return route.fulfill({
      status: 200,
      contentType: "text/html",
      body: `<!doctype html><title>SDK</title><script>${sdk}</script><script>${before}
OpenRUM.init(Object.assign({ dsn: "https://orr_pk_e2e@rum.example.test/ingest/v1/envelope",
  flushIntervalMs: 100, captureClicks: false }, ${JSON.stringify(init)}));
</script><body>SDK page</body>`,
    });
  });
  await page.goto("https://app.example.test/start");
  // Wait until the remote configuration has been applied.
  await page.waitForTimeout(300);
  return events;
}

async function closeSDK(page: Page) {
  await page.evaluate(() => (window as unknown as OpenRUMGlobal).OpenRUM.close());
}

type OpenRUMGlobal = {
  OpenRUM: {
    close(): Promise<void>;
    setRoute(route: string): void;
    captureEvent(name: string): void;
    getClient(): { diagnostics(): Record<string, number> };
  };
};

const errorsOf = (events: Captured[]) =>
  events.filter((captured) => captured.event.type === "error").map((captured) => captured.event);

test("repeats of one error are sent once with a count, and the minute's budget holds", async ({
  page,
}) => {
  const events = await openSDKPage(page, {
    config: {
      eventFields: ["repeat_count", "session_sampled"],
      errorDedupeWindowMs: 1000,
      maxErrorsPerMinute: 5,
    },
  });
  await page.evaluate(() => {
    const loop = () => {
      throw new TypeError("render loop");
    };
    for (let index = 0; index < 50; index += 1) setTimeout(loop, 0);
    for (let index = 0; index < 8; index += 1)
      setTimeout(() => {
        throw new Error(`distinct ${index}`);
      }, 5);
  });
  await expect
    .poll(() => errorsOf(events).filter((event) => event.repeat_count !== undefined).length, {
      timeout: 5_000,
    })
    .toBe(1);
  const diagnostics = await page.evaluate(() =>
    (window as unknown as OpenRUMGlobal).OpenRUM.getClient().diagnostics(),
  );
  const loop = errorsOf(events).filter((event) => event.error?.message.startsWith("render loop"));
  expect(loop.map((event) => event.repeat_count ?? 1)).toEqual([1, 49]);
  expect(loop[1]?.breadcrumbs).toBeUndefined();
  // Five a minute: the loop's first occurrence and four distinct errors.
  expect(
    errorsOf(events).filter((event) => event.error?.message.startsWith("distinct")),
  ).toHaveLength(4);
  expect(diagnostics).toMatchObject({ repeatedErrors: 49, throttledErrors: 4 });
  await closeSDK(page);
});

test("an ingest that does not list repeat_count only ever receives first occurrences", async ({
  page,
}) => {
  const events = await openSDKPage(page, { init: { errorDedupeWindowMs: 300 } });
  await page.evaluate(() => {
    for (let index = 0; index < 20; index += 1)
      setTimeout(() => {
        throw new TypeError("loop");
      }, 0);
  });
  await page.waitForTimeout(800);
  await closeSDK(page);
  const errors = errorsOf(events);
  expect(errors).toHaveLength(1);
  expect(errors[0]).not.toHaveProperty("repeat_count");
  expect(errors[0]).not.toHaveProperty("session_sampled");
});

test("setRoute names the page view of the navigation and the rest of that page", async ({
  page,
}) => {
  const events = await openSDKPage(page, {});
  await page.evaluate(() => {
    const { OpenRUM } = window as unknown as OpenRUMGlobal;
    history.pushState({}, "", "/orders/8812?tab=items");
    OpenRUM.setRoute("/orders/:orderId");
    OpenRUM.captureEvent("checkout");
  });
  await page.waitForTimeout(50);
  await page.evaluate(() => history.pushState({}, "", "/help/42"));
  await closeSDK(page);
  const order = events.filter((captured) => captured.context.page.url.endsWith("/orders/8812"));
  expect(order.map((captured) => captured.event.type)).toEqual(["page_view", "custom"]);
  for (const captured of order) expect(captured.context.page.route).toBe("/orders/:orderId");
  expect(new Set(order.map((captured) => captured.context.page_id)).size).toBe(1);
  const help = events.find((captured) => captured.context.page.url.endsWith("/help/42"));
  expect(help?.context.page.route).toBe("/help/42");
});

// Mirrors deterministicFraction in packages/browser-sdk/src/sampling.ts.
function sessionFraction(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0x1_0000_0000;
}

function sessionWhere(accept: (fraction: number) => boolean) {
  for (let index = 0; ; index += 1) {
    const id = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    if (accept(sessionFraction(id))) return id;
  }
}

for (const [label, sessionID, sampled] of [
  [
    "a sampled Session keeps page views, API Requests and errors together",
    sessionWhere((f) => f < 0.3),
    true,
  ],
  [
    "an unsampled Session keeps only its errors, marked as such",
    sessionWhere((f) => f >= 0.6),
    false,
  ],
] as const) {
  test(label, async ({ page }) => {
    const rates = { eventSampleRate: 0.5, apiSampleRate: 0.8, errorSampleRate: 1 };
    const events = await openSDKPage(page, {
      config: { eventFields: ["repeat_count", "session_sampled"], ...rates },
      init: rates,
      before: `sessionStorage.setItem("openrum.session.v1", JSON.stringify({ id: "${sessionID}", startedAt: Date.now(), lastActivityAt: Date.now() }));`,
    });
    await page.evaluate(async () => {
      history.pushState({}, "", "/next");
      await fetch("https://app.example.test/api/orders");
      setTimeout(() => {
        throw new Error("checkout failed");
      }, 0);
    });
    await page.waitForTimeout(300);
    await closeSDK(page);
    expect(events.every((captured) => captured.context.session_id === sessionID)).toBe(true);
    const types = new Set(events.map((captured) => captured.event.type));
    const error = errorsOf(events)[0];
    if (sampled) {
      expect([...types]).toEqual(expect.arrayContaining(["page_view", "api", "error"]));
      // apiSampleRate is capped at the event rate.
      expect(events.find((captured) => captured.event.type === "api")?.event.sample_rate).toBe(0.5);
      expect(error).not.toHaveProperty("session_sampled");
    } else {
      expect([...types]).toEqual(["error"]);
      expect(error?.session_sampled).toBe(false);
    }
  });
}
