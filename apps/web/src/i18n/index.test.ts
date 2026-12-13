// @vitest-environment jsdom
import { createElement } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { render, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import golden from "../../../../internal/catalog/testdata/catalog.golden.json";
import { afterEach, expect, it, vi } from "vitest";
import { languageUrl, resolveLocale } from "./index";

const storage = () => window.localStorage;
const unavailable = () => {
  throw new Error("Storage disabled");
};

afterEach(() => {
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("uses the browser language only if neither the URL nor storage selects a supported language", () => {
  expect(resolveLocale("", "zh-Hans", storage)).toBe("zh");
  expect(resolveLocale("", "en-GB", storage)).toBe("en");
  localStorage.setItem("openrum-language", "unsupported");
  expect(resolveLocale("?lang=invalid", "zh-CN", storage)).toBe("zh");
  expect(resolveLocale("", "fr-FR", unavailable)).toBe("en");
});

it.each([
  [["zh-Hant", "en"], "en-US", "zh"],
  [["fr-FR", "zh"], "zh-CN", "en"],
  [[], "zh-TW", "zh"],
  [[], "en-GB", "en"],
] as const)(
  "uses the first browser choice %j or falls back to %s",
  async (languages, language, expected) => {
    vi.stubGlobal("navigator", { languages, language });
    vi.resetModules();
    expect((await import("./index")).locale).toBe(expected);
    expect(localStorage.getItem("openrum-language")).toBeNull();
  },
);

it("persists explicit URL choices, including on a later visit without lang", () => {
  expect(resolveLocale("?lang=en", "zh", storage)).toBe("en");
  expect(resolveLocale("", "zh", storage)).toBe("en");
  expect(resolveLocale("?lang=zh", "en", storage)).toBe("zh");
  expect(resolveLocale("?lang=bad", "en", storage)).toBe("zh");
  expect(resolveLocale("?lang=en", "zh", unavailable)).toBe("en");
});

it("persists switches without dropping query filters, return paths or fragments", () => {
  const url = new URL("http://192.168.1.3/login?returnTo=%2Fprojects&lang=zh#form");
  const next = new URL(languageUrl(url, "en", storage));
  expect(next.searchParams.get("returnTo")).toBe("/projects");
  expect(next.hash).toBe("#form");
  expect(resolveLocale("", "zh", storage)).toBe("en");
  expect(resolveLocale(url.search, "en", storage)).toBe("zh");
  expect(resolveLocale(next.search, "zh", unavailable)).toBe("en");
  languageUrl(next, "zh", storage);
  expect(resolveLocale("", "en", storage)).toBe("zh");
});

it.each(["en", "zh"] as const)(
  "loads %s before evaluating static labels, formatting and documentation links",
  async (lang) => {
    window.history.replaceState(null, "", "/?lang=" + lang);
    vi.resetModules();
    const { tr, formatLocale } = await import("./index");
    const { docsUrl } = await import("../lib/docs");
    const { ruleTemplates, ruleSummary, blankRule } = await import("../features/alerts/alertRules");
    const { metricCatalogSchema } = await import("../lib/api/metricsQuery");
    const catalog = metricCatalogSchema.parse(golden);
    expect(catalog.metrics.map((item) => item.id)).toEqual(golden.metrics.map((item) => item.id));
    if (lang === "en") expect(JSON.stringify(catalog)).not.toMatch(/\p{Script=Han}/u);
    const templates = ruleTemplates("production");
    expect(document.documentElement.lang).toBe(formatLocale);
    expect(formatLocale).toBe(lang === "en" ? "en-US" : "zh-CN");
    expect(docsUrl("product/mcp/")).toContain(
      lang === "en" ? ".dev/docs/product/mcp/" : ".dev/zh/docs/product/mcp/",
    );
    expect(tr("仪表盘")).toBe(lang === "en" ? "Dashboard" : "仪表盘");
    expect(templates).toHaveLength(17);
    const output = JSON.stringify([templates, ruleSummary(blankRule("production"), [])]);
    expect(/\p{Script=Han}/u.test(output)).toBe(lang === "zh");
  },
);

it("keeps English dictionaries free of untranslated text and preserves interpolation arguments", async () => {
  const dictionaries = import.meta.glob<Record<string, string>>("./en/*.ts", { import: "default" });
  const problems: string[] = [];
  for (const load of Object.values(dictionaries)) {
    for (const [key, value] of Object.entries(await load())) {
      const placeholders = (text: string) =>
        Array.from(text.matchAll(/\{(\d+)(?::[^{}|]+\|[^{}|]+)?\}/g), (match) => match[1])
          .sort()
          .join(",");
      if (
        !value.trim() ||
        /\p{Script=Han}/u.test(value) ||
        placeholders(key) !== placeholders(value)
      )
        problems.push(key);
    }
  }
  expect(problems).toEqual([]);
});

it("switches a signed-in Console from the account menu and restores the choice without lang", async () => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = () => {};
  const path = "/settings/instance";
  const user = userEvent.setup();
  async function openConsole(url: string) {
    window.history.replaceState(null, "", url);
    vi.resetModules();
    const { queryClient } = await import("../app/queryClient");
    const { router } = await import("../app/routes");
    const { ThemeProvider } = await import("../components/theme/ThemeProvider");
    queryClient.setQueryData(["auth", "session"], {
      userId: "owner",
      displayName: "Alex",
      email: "alex@example.com",
      instanceRole: "instance_owner",
    });
    queryClient.setQueryData(["organizations"], { organizations: [] });
    queryClient.setQueryData(["console-monitoring"], null);
    queryClient.setQueryData(["system", "version"], { currentVersion: "1.0.0" });
    queryClient.setQueryData(["storage-pressure"], { mode: "normal" });
    queryClient.setQueryData(["admin", "overview"], {
      version: "1.0.0",
      deploymentMode: "standalone",
      environment: "test",
      uptimeSeconds: 90,
      startedAt: "2026-10-01T00:00:00Z",
      lastMigrationAt: null,
      dependencies: [
        {
          id: "object-storage",
          status: "not_configured",
          label: "对象存储",
          latencyMs: null,
          detail: "可选能力未启用；核心监控不受影响",
        },
        {
          id: "worker",
          status: "healthy",
          label: "Worker",
          latencyMs: null,
          detail: "最近 45 秒内收到进程心跳；后台任务结果需单独检查",
        },
      ],
      pipeline: {
        latestEventAt: null,
        kafkaLag: null,
        failedJobs: null,
        capacity: {
          status: "unknown",
          mode: "unknown",
          pressure: "unknown",
          capacityBytes: null,
          usedPercent: null,
          detail: "容量暂时无法读取",
        },
      },
    });
    const view = render(
      createElement(ThemeProvider, {
        children: createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(RouterProvider, { router }),
        ),
      }),
    );
    return {
      view,
      close: () => {
        view.unmount();
        queryClient.clear();
        router.history.destroy();
      },
    };
  }
  const zh = await openConsole(path + "?lang=zh");
  try {
    expect(
      await zh.view.findByText("最近 45 秒内收到进程心跳；后台任务结果需单独检查"),
    ).toBeTruthy();
    expect(zh.view.queryByRole("button", { name: "English" })).toBeNull();
    const avatar = within(zh.view.getByRole("complementary", { name: "主导航" })).getByRole(
      "button",
      { name: "打开账户菜单" },
    );
    await user.click(avatar);
    expect(
      within(zh.view.getByRole("menu")).getByRole("combobox", { name: "语言" }).textContent,
    ).toBe("中文");
    await user.keyboard("{Escape}");
    await user.click(zh.view.getByRole("button", { name: "收起侧边栏" }));
    await user.click(avatar);
    await user.click(within(zh.view.getByRole("menu")).getByRole("combobox", { name: "语言" }));
    await user.click(await zh.view.findByRole("option", { name: "English" }));
    expect(localStorage.getItem("openrum-language")).toBe("en");
  } finally {
    zh.close();
  }
  // jsdom cannot navigate between documents. Reload the real route and its
  // module-level labels without a URL override to exercise persistence.
  const en = await openConsole(path);
  try {
    expect(
      await en.view.findByText(/Worker heartbeat received within the last 45 seconds/),
    ).toBeTruthy();
    expect(en.view.getByText("Capacity is temporarily unavailable.")).toBeTruthy();
    expect(en.view.getByText(/Optional storage is disabled/)).toBeTruthy();
    expect(en.view.container.textContent?.replaceAll("中文", "")).not.toMatch(/\p{Script=Han}/u);
    expect(document.title).toBe("Instance overview · OpenRUM");
    await user.click(en.view.getByRole("button", { name: "Open account menu" }));
    await user.click(within(en.view.getByRole("menu")).getByRole("combobox", { name: "Language" }));
    await user.click(await en.view.findByRole("option", { name: "中文" }));
    expect(localStorage.getItem("openrum-language")).toBe("zh");
  } finally {
    en.close();
  }
}, 15000);

it("localizes only system endpoint labels and fallback timeline titles", async () => {
  window.history.replaceState(null, "", "/?lang=en");
  vi.resetModules();
  const { endpointLabel, dependencyDetail } = await import("../features/admin/serverLabels");
  expect(endpointLabel("Alibaba OSS 默认区域 Endpoint")).toBe(
    "Default regional endpoint for Alibaba OSS",
  );
  expect(endpointLabel("Amazon S3 默认区域 Endpoint")).toBe(
    "Default regional endpoint for Amazon S3",
  );
  expect(endpointLabel("自定义 Endpoint")).toBe("Custom endpoint");
  for (const endpoint of [
    "https://storage.example.com:9443",
    "storage.example.com",
    "https://示例.cn",
  ])
    expect(endpointLabel(endpoint)).toBe(endpoint);
  expect(
    dependencyDetail({
      id: "worker",
      status: "unhealthy",
      detail: "60 秒内未收到心跳；请检查 Worker 服务及 REDIS_ADDR",
    }),
  ).toContain("No heartbeat for 60 seconds");
  expect(
    dependencyDetail({ id: "redis", status: "unhealthy", detail: "缓存服务不可用，请检查 Redis" }),
  ).toContain("Check Redis");
  const { localizeTimelineEvent } = await import("../features/sessions/timelineTitle");
  const event = {
    kind: "click",
    title: "元素点击",
    attributes: { name: "立即购买" },
    eventId: "e1",
    timestamp: "2026-11-01T00:00:00Z",
  } as const;
  expect(localizeTimelineEvent(event)).toEqual({ ...event, title: "Element click" });
  expect(localizeTimelineEvent({ ...event, kind: "custom" }).title).toBe("元素点击");
  expect(localizeTimelineEvent({ ...event, kind: "page_view", title: "页面访问" }).title).toBe(
    "Page view",
  );
  expect(
    localizeTimelineEvent({ ...event, kind: "page_view", title: "页面访问", route: "页面访问" })
      .title,
  ).toBe("页面访问");
  expect(
    localizeTimelineEvent({ ...event, kind: "error", title: "前端错误", errorType: "前端错误" })
      .title,
  ).toBe("前端错误");
});

it("selects English noun forms independently for each count", async () => {
  window.history.replaceState(null, "", "/?lang=en");
  vi.resetModules();
  const { tr } = await import("./index");
  expect(tr("{0} 个项目", 0)).toBe("0 projects");
  expect(tr("{0} 个项目", 1)).toBe("1 project");
  expect(tr("{0} 次 · {1} 位用户", "2", "1")).toBe("2 events · 1 user");
  expect(tr("{0} 次 · {1} 位用户", 1, 2)).toBe("1 event · 2 users");
});

it.each(["zh", "en"] as const)(
  "localizes default SSO labels and keeps the %s webhook example valid",
  async (lang) => {
    window.history.replaceState(null, "", "/?lang=" + lang);
    vi.resetModules();
    const { providerLabel } = await import("../lib/auth/providerLabel");
    const { channelKind } = await import("../features/settings/channels/channelKinds");
    const brand = lang === "zh" ? "飞书" : "Lark";
    for (const label of ["Feishu", "feishu", "飞书", "Feishu / Lark", "飞书 / Lark"]) {
      expect(providerLabel(label, "feishu")).toBe(brand);
    }
    expect(providerLabel("Feishu Enterprise", "feishu")).toBe("Feishu Enterprise");
    expect(providerLabel("Feishu", "oidc")).toBe("Feishu");
    const channel = channelKind("feishu")!;
    expect(channel.name).toBe(brand);
    const hook = channel.fields.find((field) => field.key === "webhookUrl")!;
    expect(new URL(hook.placeholder!).hostname).toBe(
      lang === "zh" ? "open.feishu.cn" : "open.larksuite.com",
    );
    expect(hook.validate!(hook.placeholder!.replace("…", "example"))).toBeNull();
  },
);
