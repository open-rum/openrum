import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { installAnalytics } from "../../../deploy/railway/install-analytics.mjs";

const loader = await readFile(
  new URL("../../../deploy/railway/site-analytics.js", import.meta.url),
  "utf8",
);

test("the Railway build covers nested pages once and skips redirect stubs", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "site-analytics-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "playground"));
  const page = join(dir, "playground/index.html");
  const redirect = join(dir, "old.html");
  const stub = '<head><meta http-equiv="refresh" content="0;url=/docs/"></head>';
  await writeFile(page, "<head></head>");
  await writeFile(redirect, stub);
  await installAnalytics(dir);
  await installAnalytics(dir);
  assert.equal((await readFile(page, "utf8")).match(/site-analytics\.js/g)?.length, 1);
  assert.equal(await readFile(join(dir, "site-analytics.js"), "utf8"), loader);
  assert.equal(await readFile(redirect, "utf8"), stub);
});

function visit({ origin = "https://openrum.dev", redirect, embedded, navigator = {} } = {}) {
  const requests = [];
  const window = { self: {} };
  window.top = embedded ? {} : window.self;
  runInNewContext(loader, {
    window,
    URL,
    navigator,
    location: new URL("/zh/blog/?secret=private#section", origin),
    document: {
      referrer: "https://example.org/private?token=secret",
      documentElement: { hasAttribute: () => redirect },
      createElement: () => ({}),
      head: { append: (tag) => requests.push(tag.src) },
    },
  });
  return { requests, queue: window.dataLayer };
}

test("previews, embedded pages, redirects and browser privacy signals do not contact Google", () => {
  for (const options of [
    { origin: "https://openrum.dev.example.org" },
    { origin: "http://localhost:4321" },
    { embedded: true },
    { redirect: true },
    { navigator: { globalPrivacyControl: true } },
    { navigator: { doNotTrack: "1" } },
  ]) {
    const { requests, queue } = visit(options);
    assert.equal(requests.length, 0);
    assert.equal(queue, undefined);
  }
});

test("initial page settings omit URL parameters, fragments and referrer paths", () => {
  const { requests, queue } = visit();
  assert.equal(requests.length, 1);
  const settings = queue.find(([command]) => command === "set")[1];
  assert.equal(settings.page_location, "https://openrum.dev/zh/blog/");
  assert.equal(settings.page_referrer, "https://example.org");
  assert.equal(
    queue.some(([command]) => command === "config"),
    false,
  );
});
