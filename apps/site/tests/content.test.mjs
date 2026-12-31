import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import { currentReleaseLabel, substituteVersions, versions } from "../src/lib/versions.mjs";

async function contentFiles(root, prefix = "") {
  const entries = await readdir(root, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const url = new URL(`${entry.name}${entry.isDirectory() ? "/" : ""}`, root);
      return entry.isDirectory() ? contentFiles(url, relative) : relative;
    }),
  );
  return files
    .flat()
    .filter((file) => /\.mdx?$/.test(file))
    .sort();
}

test("English and Chinese documentation have exact page parity", async () => {
  const englishRoot = new URL("../src/content/docs/docs/", import.meta.url);
  const chineseRoot = new URL("../src/content/docs/zh/docs/", import.meta.url);
  const [english, chinese] = await Promise.all([
    contentFiles(englishRoot),
    contentFiles(chineseRoot),
  ]);
  assert.deepEqual(chinese, english);
  for (const file of chinese) {
    const source = await readFile(new URL(file, chineseRoot), "utf8");
    assert.doesNotMatch(source, /\]\(\/docs\//, `${file} contains an English internal link`);
  }
  for (const file of english) {
    const source = await readFile(new URL(file, englishRoot), "utf8");
    assert.doesNotMatch(source, /Alpha \/ main/, `${file} exposes an internal branch name`);
  }
  for (const component of ["SiteFooter.astro", "DocsFooter.astro"]) {
    const source = await readFile(
      new URL(`../src/components/${component}`, import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(source, /Alpha \/ main/, `${component} exposes an internal branch name`);
  }
});

test("English and Chinese blog posts are Markdown with covers, slug parity, and localized links", async () => {
  const englishRoot = new URL("../src/content/blog/en/", import.meta.url);
  const chineseRoot = new URL("../src/content/blog/zh/", import.meta.url);
  const publicRoot = new URL("../public/", import.meta.url);
  const [english, chinese] = await Promise.all([
    contentFiles(englishRoot),
    contentFiles(chineseRoot),
  ]);
  assert.ok(english.length > 0, "expected at least one blog post");
  assert.deepEqual(chinese, english);

  for (const [locale, root, files] of [
    ["en", englishRoot, english],
    ["zh", chineseRoot, chinese],
  ]) {
    for (const file of files) {
      assert.match(file, /\.md$/, `${locale}/${file} must use Markdown (.md)`);
      const source = await readFile(new URL(file, root), "utf8");
      const coverMatch = source.match(/^cover:\s*["']?(\/[^"'\n]+)["']?/m);
      assert.ok(coverMatch, `${locale}/${file} is missing a cover frontmatter field`);
      assert.match(source, /^coverAlt:\s*.+/m, `${locale}/${file} is missing coverAlt`);
      const coverAsset = new URL(coverMatch[1].replace(/^\/+/, ""), publicRoot);
      await access(coverAsset);
      if (locale === "zh") {
        assert.doesNotMatch(
          source,
          /\]\(\/(?:docs|blog)\//,
          `${file} contains an English internal link`,
        );
      } else {
        assert.doesNotMatch(
          source,
          /\]\(\/zh\/(?:docs|blog)\//,
          `${file} contains a Chinese internal link`,
        );
      }
    }
  }
});

test("docs print current release versions through versions.json", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../../../versions.json", import.meta.url), "utf8"),
  );
  assert.deepEqual(Object.keys(manifest).sort(), [
    "browser",
    "cli",
    "openrum",
    "reactNative",
    "sourcemap",
    "wechatMiniProgram",
  ]);
  assert.deepEqual(versions, manifest);
  assert.equal(
    substituteVersions("--version {versions.openrum} /sdk/browser/{versions.browser}/"),
    `--version ${versions.openrum} /sdk/browser/${versions.browser}/`,
  );
  assert.throws(() => substituteVersions("{versions.product}"), /Unknown version placeholder/);

  // A literal version in these spots goes stale at the next release; a release preparation pull
  // request only updates versions.json. Historical statements such as "later than 0.2.0" stay literal.
  const pinned = [
    /ghcr\.io\/open-rum\/openrum:\d/,
    /openrum-compose-\d/,
    /--version \d/,
    /\/sdk\/browser\/\d/,
    /appliesTo: "@openrum\/[a-z-]+ \d/,
  ];
  const root = new URL("../src/content/docs/", import.meta.url);
  for (const file of await contentFiles(root)) {
    const source = await readFile(new URL(file, root), "utf8");
    for (const pattern of pinned) {
      assert.doesNotMatch(source, pattern, `${file} pins a release version; use {versions.*}`);
    }
    for (const [, key] of source.matchAll(/\{versions\.([A-Za-z]+)\}/g)) {
      assert.ok(key in versions, `${file} uses unknown placeholder {versions.${key}}`);
    }
  }
});

test("published local benchmark gates agree with retained k6 evidence", async () => {
  const evidence = JSON.parse(
    await readFile(
      new URL("../src/content/evidence/local-capacity-2026-09-18.json", import.meta.url),
      "utf8",
    ),
  );
  const source = new URL("../../../docs/benchmarks/results/2026-09-18/", import.meta.url);
  const ingest = JSON.parse(await readFile(new URL("ingest.json", source), "utf8"));
  const query = JSON.parse(await readFile(new URL("query.json", source), "utf8"));
  assert.equal(evidence.productionClaim, false);
  assert.equal(evidence.hardware.memoryGiB, 24);
  assert.equal(evidence.acceptedEvents, ingest.metrics.openrum_accepted_events.count);
  assert.equal(evidence.acceptedEvents, evidence.storedEvents);
  assert.equal(evidence.storedEvents, evidence.uniqueEventIds);
  assert.equal(
    evidence.ingestP95Milliseconds,
    Math.round(ingest.metrics.http_req_duration["p(95)"] * 100) / 100,
  );
  assert.equal(
    evidence.queryP95Milliseconds,
    Math.round(query.metrics.http_req_duration["p(95)"] * 100) / 100,
  );
  // k6 summary exports true for a failed threshold, not for a passed one.
  const failed = [ingest, query].some((report) =>
    Object.values(report.metrics).some((metric) =>
      Object.values(metric.thresholds || {}).some(Boolean),
    ),
  );
  assert.equal(evidence.passed, !failed);
  assert.ok(evidence.attempts.some((attempt) => attempt.query.failurePercent > 1));
});

test("public landing page keeps deployment/GitHub adoption and avoids SaaS funnel claims", async () => {
  const source = await readFile(new URL("../src/pages/index.astro", import.meta.url), "utf8");
  assert.doesNotMatch(source, /pricing|start free trial|hosted demo/i);
  const landing = await readFile(
    new URL("../src/components/landing/LandingPage.astro", import.meta.url),
    "utf8",
  );
  assert.match(landing, /self-hosting\/overview\//);
  assert.match(landing, /GitHub/);
});

test("docs header uses compact public labels", async () => {
  const header = await readFile(
    new URL("../src/components/docs/DocsHeader.astro", import.meta.url),
    "utf8",
  );
  const sidebar = await readFile(
    new URL("../src/components/docs/DocsSidebar.astro", import.meta.url),
    "utf8",
  );
  const config = await readFile(new URL("../astro.config.mjs", import.meta.url), "utf8");
  assert.match(header, /<span class="docs-wordmark">Docs<\/span>/);
  assert.doesNotMatch(header, /BrandWordmark|OpenRUM 文档/);
  assert.match(header, /DocsThemeMenu|DocsLanguageMenu/);
  assert.doesNotMatch(sidebar, /docs-sidebar-topic/);
  assert.match(config, /label: "Get started"/);
  assert.match(config, /translations: \{ zh: "快速开始", "zh-CN": "快速开始" \}/);
  // Self-hosting holds its overview and one sub-group per deployment path.
  assert.match(config, /label: "Self-hosting"/);
  assert.match(config, /label: "Single-node deployment"/);
  assert.match(config, /label: "Distributed deployment"/);
});

test("landing page release label reads versions.json without needing Chart.yaml", async () => {
  assert.equal(currentReleaseLabel("Alpha"), `v${versions.openrum}`);
  assert.equal(currentReleaseLabel("v9.9.9-rc.1"), "v9.9.9-rc.1");
  assert.equal(currentReleaseLabel("Alpha", ""), "Alpha");
  const landing = await readFile(
    new URL("../src/components/landing/LandingPage.astro", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(landing, /Chart\.yaml/);
  assert.match(landing, /currentReleaseLabel/);
});

test("Open Graph source asset is static and privacy-safe", async () => {
  const og = await readFile(new URL("../public/og.svg", import.meta.url), "utf8");
  assert.doesNotMatch(og, /<script|(?:href|src)="https?:\/\//i);
});

test("Product guides offer Playground links and a dedicated event analysis tutorial", async () => {
  for (const prefix of ["", "zh/"]) {
    const root = new URL(`../src/content/docs/${prefix}docs/product/`, import.meta.url);
    for (const file of await contentFiles(root)) {
      const source = await readFile(new URL(file, root), "utf8");
      assert.doesNotMatch(source, /docs-console-shot|\/screenshots\//, file);
      assert.match(source, /<PlaygroundLink /, file);
    }
    const guide = await readFile(new URL("analytics/event-analysis.mdx", root), "utf8");
    assert.match(guide, /events\/analysis\?eventKind=custom&eventName=purchase/);
    assert.match(guide, /payment_failed/);
  }
});
