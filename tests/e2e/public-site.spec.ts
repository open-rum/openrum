import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

for (const [width, prefix] of [
  [1280, ""],
  [390, "/zh"],
] as const) {
  test(`homepage benchmark floor and FAQ work at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${prefix}/`);
    const bench = page.locator("#benchmark");
    const tabs = bench.getByRole("tab");
    await expect(tabs).toHaveCount(4);
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(bench.locator('[data-bench="eps"]')).toContainText("10,000");
    await tabs.nth(3).click();
    await expect(tabs.nth(3)).toHaveAttribute("aria-selected", "true");
    await expect(bench.getByRole("tabpanel")).toHaveCount(1);
    await expect(bench.locator('[data-bench="eps"]')).toContainText("15,000");
    await expect(bench.locator('[data-bench="loss"]')).toContainText("0");
    await tabs.nth(3).press("ArrowRight");
    await expect(tabs.nth(0)).toBeFocused();
    await expect(bench.locator(".lp-bench-svg .ln")).toHaveCount(4);
    await expect(bench.locator(`a[href="${prefix}/docs/reference/benchmarks/"]`)).toBeVisible();
    const faq = page.locator(".lp-faq details");
    await faq.nth(0).locator("summary").click();
    await faq.nth(1).locator("summary").click();
    await expect(faq.nth(1)).toHaveAttribute("open", "");
    await expect(faq.nth(0)).not.toHaveAttribute("open", "");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
}

const keyPages = [
  "/",
  "/zh/",
  "/docs/",
  "/zh/docs/",
  "/docs/self-hosting/architecture/",
  "/docs/reference/benchmarks/",
];

for (const path of keyPages) {
  test(`${path} has metadata, one main heading and no blocking accessibility findings`, async ({
    page,
  }) => {
    // Light is requested explicitly. The site defaults to dark now, so leaving this
    // implicit would silently move the whole suite onto one theme and let a
    // light-only regression ship.
    await page.addInitScript(() => {
      localStorage.setItem("openrum-theme", "light");
      localStorage.setItem("starlight-theme", "light");
    });
    await page.goto(path);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page).toHaveTitle(/OpenRUM|Introduction|介绍|Architecture|Benchmarks/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /.+/);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /.+/);
    await expect(page.locator("[data-openrum-build]")).toContainText(/Release .+ · commit .+/);
    const result = await new AxeBuilder({ page }).analyze();
    // The unreadable current-page colour in the sidebar was a contrast finding, which
    // axe rates "serious"; a threshold of "critical" alone let it ship.
    const blocking = result.violations.filter(
      (violation) => violation.impact === "critical" || violation.impact === "serious",
    );
    expect(blocking.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  });
}

// The homepage is dark only. Its primary actions must never inherit body text, which
// is how an unlayered `a { color: inherit }` once made them unreadable.
test("homepage primary actions stay legible", async ({ page }) => {
  await page.goto("/");
  const colors = await page
    .locator(".lp-hero a.lp-button-primary")
    .first()
    .evaluate((node) => ({
      button: getComputedStyle(node).color,
      body: getComputedStyle(document.body).color,
    }));
  expect(colors.button).not.toBe(colors.body);
  const result = await new AxeBuilder({ page }).include(".lp").analyze();
  const blocking = result.violations.filter(
    (violation) => violation.impact === "critical" || violation.impact === "serious",
  );
  expect(blocking.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
});

for (const mode of ["reduced-motion", "animated"] as const) {
  test(`mobile homepage remains usable with ${mode}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    if (mode === "reduced-motion") {
      await page.emulateMedia({ reducedMotion: "reduce" });
    }
    await page.goto("/zh/");
    await expect(page.locator("#lp-hero-title")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await page
      .locator('.lp-hero a.lp-button-primary[href="/zh/docs/self-hosting/overview/"]')
      .click();
    await expect(page).toHaveURL(/\/zh\/docs\/self-hosting\/overview\/$/);
    expect(errors).toEqual([]);
  });
}

test("theme and equivalent language navigation work without a network tracker", async ({
  page,
  baseURL,
}) => {
  const foreignRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== new URL(baseURL!).origin)
      foreignRequests.push(request.url());
  });
  await page.addInitScript(() => localStorage.setItem("starlight-theme", "light"));
  await page.goto("/docs/product/investigation/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.locator("summary[aria-label='Select theme']").click();
  await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.locator("summary[aria-label='Select language']").click();
  await page.getByRole("menuitemradio", { name: "简体中文" }).click();
  await expect(page).toHaveURL(/\/zh\/docs\/product\/investigation\/?$/);
  expect(foreignRequests).toEqual([]);
});

test("docs language switch is site-wide and does not mix navigation locales", async ({ page }) => {
  await page.goto("/docs/");
  const tabs = page.locator(".docs-tabs");
  await expect(tabs.getByRole("link", { name: "Get started" })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "快速开始" })).toHaveCount(0);
  await page.locator("summary[aria-label='Select language']").click();
  await page.getByRole("menuitemradio", { name: "简体中文" }).click();
  await expect(page).toHaveURL(/\/zh\/docs\/?$/);
  const zhTabs = page.locator(".docs-tabs");
  await expect(zhTabs.getByRole("link", { name: "快速开始" })).toBeVisible();
  await expect(zhTabs.getByRole("link", { name: "Get started" })).toHaveCount(0);
});

test("the sidebar carries one section and the page says where it sits", async ({ page }) => {
  await page.goto("/docs/self-hosting/clickhouse/");
  const sidebar = page.locator("#starlight__sidebar");
  // The group holding the current page opens itself, so the reader can see where they are.
  await expect(sidebar.locator(".group-label", { hasText: "Dependency runbooks" })).toBeVisible();
  await expect(sidebar.locator('a[aria-current="page"]')).toHaveText("ClickHouse");
  // A page from a different tab must not be reachable from this sidebar.
  await expect(sidebar.getByRole("link", { name: "Browser SDK" })).toHaveCount(0);
  await expect(page.locator(".docs-tabs a[aria-current]")).toHaveText("Get started");
  await expect(page.locator(".docs-crumbs li")).toHaveText([
    "Docs",
    "Get started",
    "Operate",
    "Dependency runbooks",
    "ClickHouse",
  ]);
});

test("start sidebar groups collapse and preserve child pages across languages", async ({
  page,
}) => {
  await page.goto("/docs/self-hosting/overview/");
  const sidebar = page.locator("#starlight__sidebar");
  const selfHosting = sidebar
    .locator("details")
    .filter({ has: page.locator("summary", { hasText: /^Self-hosting$/ }) });
  // The group that holds the current page opens itself.
  await expect(selfHosting).toHaveAttribute("open", "");
  await selfHosting.locator("summary").first().click();
  await expect(selfHosting).not.toHaveAttribute("open");
  await selfHosting.locator("summary").first().click();
  const docker = selfHosting
    .locator("details")
    .filter({ has: page.locator("summary", { hasText: /^Docker \(single host\)$/ }) });
  await docker.locator("summary").click();
  await docker.locator('a[href="/docs/self-hosting/docker-production/"]').click();
  await expect(page).toHaveURL(/\/docs\/self-hosting\/docker-production\/$/);
  await page.locator("summary[aria-label='Select language']").click();
  await page.getByRole("menuitemradio", { name: "简体中文" }).click();
  await expect(page).toHaveURL(/\/zh\/docs\/self-hosting\/docker-production\/$/);
  await expect(sidebar.locator('a[aria-current="page"]')).toHaveAttribute(
    "href",
    "/zh/docs/self-hosting/docker-production/",
  );
});

for (const [width, theme, prefix] of [
  [1338, "light", ""],
  [390, "dark", "/zh"],
] as const) {
  test(`code blocks copy cleanly and narrow dark docs do not overflow at ${width}px in ${theme}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((value) => localStorage.setItem("starlight-theme", value), theme);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${prefix}/docs/getting-started/local-development/`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const block = page.locator(".expressive-code").first();
    await block.scrollIntoViewIfNeeded();
    await expect(block.locator(".frame.is-terminal > .header")).toBeVisible();
    expect((await block.locator(".header").boundingBox())!.height).toBeGreaterThan(20);
    await block.getByRole("button").click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.trim().length).toBeGreaterThan(0);
    expect(copied).not.toMatch(/^\$\s/m);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
}

// `a { color: inherit }` in global.css is unlayered and silently outranked Starlight's
// link colour, leaving prose links the exact colour of body text.
test("prose links are told apart from body text by more than one signal", async ({ page }) => {
  await page.goto("/docs/sdk/browser/");
  const link = page.locator('.sl-markdown-content p a[href^="/docs/"]').first();
  const style = await link.evaluate((node) => {
    const own = getComputedStyle(node);
    return {
      color: own.color,
      decoration: own.textDecorationLine,
      body: getComputedStyle(document.body).color,
    };
  });
  expect(style.decoration).toContain("underline");
  expect(style.color).not.toBe(style.body);
});

// Starlight does not wrap tables in a scroll container, so a wide one used to be clipped
// at the prose column with no way to reach the cells beyond it.
test("a wide reference table keeps every cell reachable", async ({ page }) => {
  await page.goto("/docs/reference/sdk-options/");
  const overflow = await page
    .locator(".sl-markdown-content table")
    .first()
    .evaluate((table) => ({
      hidden: table.scrollWidth - table.clientWidth,
      overflowX: getComputedStyle(table).overflowX,
    }));
  expect(overflow.overflowX).toBe("auto");
  expect(overflow.hidden).toBeLessThanOrEqual(0);
});

// The diagram is rendered to SVG before the build precisely so that it costs no script.
test("the architecture diagram is inline SVG that follows the theme", async ({ page }) => {
  await page.goto("/docs/self-hosting/architecture/");
  const diagram = page.locator(".docs-diagram svg.arch-diagram");
  await expect(diagram).toBeVisible();
  await expect(diagram).toHaveAccessibleName(/^OpenRUM architecture overview/);
  expect(await page.locator(".docs-diagram script").count()).toBe(0);

  const stroke = await diagram.evaluate(
    (svg) => getComputedStyle(svg.querySelector(".write")!).stroke,
  );
  expect(stroke).not.toBe("");
  expect(stroke).not.toContain("var(");
});

test("copy page hands over the page's own markdown", async ({ context, page }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/docs/");
  await page.getByRole("button", { name: "Copy page" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^## /m);
});

test("documentation search is local", async ({ page, baseURL }) => {
  const foreignRequests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== new URL(baseURL!).origin)
      foreignRequests.push(request.url());
  });
  await page.goto("/docs/");
  const search = page.getByRole("button", { name: /search/i }).first();
  await search.click();
  await page.getByRole("textbox").fill("Source Map");
  await expect(page.locator(".pagefind-ui__result").first()).toBeVisible();
  expect(foreignRequests).toEqual([]);
});
