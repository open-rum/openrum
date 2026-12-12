// @vitest-environment jsdom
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
  vi.resetModules();
});

it("uses the browser language only if neither the URL nor storage selects a supported language", () => {
  expect(resolveLocale("", "zh-Hans", storage)).toBe("zh");
  expect(resolveLocale("", "en-GB", storage)).toBe("en");
  localStorage.setItem("openrum-language", "unsupported");
  expect(resolveLocale("?lang=invalid", "zh-CN", storage)).toBe("zh");
  expect(resolveLocale("", "fr-FR", unavailable)).toBe("en");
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
        text
          .match(/\{\d+\}/g)
          ?.sort()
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
