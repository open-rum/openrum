import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

// How the Browser SDK delivers Events when a page goes away, is hidden, or was offline.
// Two real HTTP servers stand in for the application and the Instance, on different
// sites (127.0.0.1 and localhost), so requests are cross-site and keepalive behaves as it
// does in production; nothing is intercepted. Every scenario also checks that no Event
// reaches Ingest twice, including on the next visit.

let sdk = "";
let app: Server;
let ingest: Server;
let appOrigin = "";
let ingestOrigin = "";
/** event_id of every Event Ingest received, in arrival order, duplicates included. */
const received: string[] = [];

test.beforeAll(async () => {
  execFileSync("pnpm", ["--filter", "@openrum/browser", "build"], { stdio: "ignore" });
  sdk = readFileSync(join(__dirname, "../../packages/browser-sdk/dist/index.iife.js"), "utf8");
  ingest = await listen((request, response) => {
    response.setHeader("access-control-allow-origin", "*");
    response.setHeader("access-control-allow-headers", "*");
    response.setHeader("access-control-allow-methods", "*");
    if (request.method === "OPTIONS") return void response.writeHead(204).end();
    if (request.url?.startsWith("/api/v1/sdk/config")) return void response.writeHead(404).end();
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      let body = Buffer.concat(chunks);
      if (request.headers["content-encoding"] === "gzip") body = gunzipSync(body);
      const envelope = JSON.parse(body.toString("utf8")) as { events: Array<{ event_id: string }> };
      for (const event of envelope.events) received.push(event.event_id);
      response.writeHead(202, { "content-type": "application/json" }).end("{}");
    });
  }, "localhost");
  ingestOrigin = `http://localhost:${(ingest.address() as AddressInfo).port}`;
  app = await listen((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/next")
      return void response.writeHead(200, { "content-type": "text/html" }).end("next");
    response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>SDK</title>
<script>${sdk}</script>
<script>OpenRUM.init({ dsn: "http://orr_pk_e2e@${ingestOrigin.slice(7)}/ingest/v1/envelope",
  configEndpoint: false, captureClicks: false, integrations: [], flushIntervalMs: 60000 });</script>
<body>SDK delivery</body>`);
  }, "127.0.0.1");
  appOrigin = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await Promise.all([app, ingest].map((server) => new Promise((resolve) => server.close(resolve))));
});

test.beforeEach(() => {
  received.length = 0;
});

function listen(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
  host: string,
): Promise<Server> {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, host, () => resolve(server));
  });
}

/** Queues `count` Custom Events whose ids are returned; `padding` grows each Event. */
async function queueEvents(page: Page, count: number, padding = 0): Promise<string[]> {
  return page.evaluate(
    ({ count, padding }) => {
      const client = (window as unknown as { OpenRUM: OpenRUMGlobal }).OpenRUM.getClient();
      const ids: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const id = crypto.randomUUID();
        ids.push(id);
        client.capture({
          type: "custom",
          event_id: id,
          name: "delivery.check",
          attributes: { index: String(index), padding: "x".repeat(padding) },
        });
      }
      return ids;
    },
    { count, padding },
  );
}

type OpenRUMGlobal = {
  getClient(): { capture(event: Record<string, unknown>): void };
};

async function settle(page?: Page) {
  if (page) await page.waitForTimeout(800);
  else await new Promise((resolve) => setTimeout(resolve, 800));
}

/** Opens the page again, which sends whatever an earlier page left in storage. */
async function nextVisit(page: Page) {
  await page.goto(appOrigin);
  await settle(page);
}

function expectDeliveredOnce(ids: string[]) {
  expect(new Set(received).size, "no Event reached Ingest twice").toBe(received.length);
  expect(received.filter((id) => ids.includes(id)).sort()).toEqual([...ids].sort());
}

test("navigating away delivers the queue with keepalive", async ({ page }) => {
  await page.goto(appOrigin);
  const ids = await queueEvents(page, 20);
  await page.goto(`${appOrigin}/next`);
  await settle(page);
  expectDeliveredOnce(ids);
  await nextVisit(page);
  expectDeliveredOnce(ids);
});

test("closing the tab delivers the queue now or on the next visit, once", async ({ context }) => {
  const page = await context.newPage();
  await page.goto(appOrigin);
  const ids = await queueEvents(page, 20);
  await page.close({ runBeforeUnload: true });
  await settle();
  const atClose = received.length;
  const again = await context.newPage();
  await nextVisit(again);
  expectDeliveredOnce(ids);
  test.info().annotations.push({ type: "delivered at close", description: `${atClose}/20` });
});

test("a hidden page sends its queue before it is closed", async ({ context }) => {
  const page = await context.newPage();
  await page.goto(appOrigin);
  const ids = await queueEvents(page, 20);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  });
  await settle(page);
  expectDeliveredOnce(ids);
  await page.close();
});

test("a backlog beyond the keepalive budget sends the rest on the next visit, once", async ({
  page,
}) => {
  await page.goto(appOrigin);
  const ids = await queueEvents(page, 250, 1_200);
  await page.goto(`${appOrigin}/next`);
  await settle(page);
  const atExit = received.length;
  expect(atExit).toBeGreaterThan(0);
  expect(atExit).toBeLessThan(250);
  await nextVisit(page);
  expectDeliveredOnce(ids);
});

test("Events captured offline are kept across a reload and sent once when back online", async ({
  context,
  page,
}) => {
  await page.goto(appOrigin);
  await context.setOffline(true);
  const ids = await queueEvents(page, 30);
  // Reloading offline must keep them: pagehide writes the queue to storage.
  await page.reload().catch(() => undefined);
  await context.setOffline(false);
  await nextVisit(page);
  const more = await queueEvents(page, 10);
  await context.setOffline(true);
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await settle(page);
  expectDeliveredOnce([...ids, ...more]);
});
