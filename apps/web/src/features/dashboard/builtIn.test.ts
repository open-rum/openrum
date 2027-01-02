import { describe, expect, it } from "vitest";
import { metricCatalogSchema } from "@/lib/api/metricsQuery";
import { randomUUID } from "@/lib/uuid";
import golden from "../../../../../internal/catalog/testdata/catalog.golden.json";
import { validateCatalogWidget } from "./catalogRules";
import {
  BUILT_IN_DASHBOARD_ID,
  BUILT_IN_ECOMMERCE_DASHBOARD_ID,
  builtInDashboards,
  builtInEcommerceDashboard,
  defaultDashboard,
  getBuiltInDashboard,
  isBuiltInDashboard,
  uniqueDashboardName,
} from "./builtIn";
import { EXPERIENCE_ID, experienceDashboard } from "./experience";
import { normalizeGroups } from "./groups";
import { MAX_WIDGETS, widgetSchema } from "./model";

const catalog = metricCatalogSchema.parse(golden);
const summary = (name: string) => ({
  id: randomUUID(),
  name,
  position: 0,
  revision: 1,
  widgetCount: 1,
  updatedAt: "2026-09-28T00:00:00Z",
});

describe("built-in default dashboard", () => {
  it.each(["wechat-miniprogram", "harmonyos", "flutter"] as const)(
    "keeps browser-only queries out of %s defaults and editable copies",
    (platform) => {
      const config = defaultDashboard(platform);
      for (const w of config.widgets) {
        expect(validateCatalogWidget(w, catalog)).toBeNull();
        if (w.data.source === "catalog") {
          expect(w.data.metrics.some((key) => key.startsWith("vitals."))).toBe(false);
          expect(w.data.dimension).not.toBe("browser");
        }
      }
      expect(defaultDashboard().widgets.length).toBeGreaterThan(config.widgets.length);
    },
  );
  it("is a valid, stable layout the backend would accept", () => {
    const first = defaultDashboard();
    expect(first.widgets.length).toBeLessThanOrEqual(MAX_WIDGETS);
    expect(new Set(first.widgets.map((widget) => widget.id)).size).toBe(first.widgets.length);
    for (const widget of first.widgets) {
      expect(widgetSchema.safeParse(widget).success).toBe(true);
      expect(validateCatalogWidget(widget, catalog)).toBeNull();
    }
    // Ids are fixed, so re-rendering the default never remounts its cards.
    expect(defaultDashboard().widgets.map((widget) => widget.id)).toEqual(
      first.widgets.map((widget) => widget.id),
    );
    // Headline numbers fill whole rows of the four-column grid.
    const stats = first.widgets.filter((widget) => widget.type === "stat");
    expect(stats.length % 4).toBe(0);
  });

  it("round-trips every browser distribution view without changing the data query", () => {
    const browsers = defaultDashboard().widgets.find((w) => w.id === "default-browsers")!;
    expect(browsers.view).toBe("composition");
    for (const view of ["composition", "donut", "bar", "table"]) {
      const saved = widgetSchema.parse(JSON.parse(JSON.stringify({ ...browsers, view })));
      expect(saved.view).toBe(view);
      expect(saved.data).toEqual(browsers.data);
      expect(validateCatalogWidget(saved, catalog)).toBeNull();
    }
  });

  it("covers the default overview module types", () => {
    const widgets = defaultDashboard().widgets;
    const kinds = new Set(widgets.map((widget) => `${widget.type}:${widget.view}`));
    for (const kind of [
      "stat:number",
      "timeseries:line",
      "timeseries:area",
      "timeseries:bar",
      "timeseries:stacked-bar",
      "breakdown:bar",
      "breakdown:composition",
      "ranked-table:table",
      "metric-table:table",
      "top-issues:table",
    ])
      expect(kinds, kind).toContain(kind);
    const appearances = new Set(widgets.map((widget) => widget.statAppearance).filter(Boolean));
    expect([...appearances].sort()).toEqual(["area-right", "plain"]);
    expect(widgets.some((widget) => widget.data.source === "catalog" && widget.data.compare)).toBe(
      true,
    );
    // Every row fills 12 grid columns cleanly (4×compact, 3×third, 2×half, or 1×full).
    const widthOf = { compact: 3, third: 4, half: 6, full: 12 } as const;
    let row = 0;
    for (const widget of widgets) {
      row += widthOf[widget.size];
      expect(row).toBeLessThanOrEqual(12);
      if (row === 12) row = 0;
    }
    expect(row).toBe(0);
  });

  it("includes the built-in e-commerce overview after the default dashboard with stable valid widgets", () => {
    expect(builtInDashboards.map((dashboard) => dashboard.id)).toEqual([
      BUILT_IN_DASHBOARD_ID,
      EXPERIENCE_ID,
      BUILT_IN_ECOMMERCE_DASHBOARD_ID,
    ]);
    expect(getBuiltInDashboard(BUILT_IN_ECOMMERCE_DASHBOARD_ID)?.name).toBe("电商经营概览");

    const first = builtInEcommerceDashboard();
    expect(first.widgets.length).toBeLessThanOrEqual(MAX_WIDGETS);
    expect(new Set(first.widgets.map((widget) => widget.id)).size).toBe(first.widgets.length);
    for (const widget of first.widgets) {
      expect(widgetSchema.safeParse(widget).success).toBe(true);
      expect(validateCatalogWidget(widget, catalog)).toBeNull();
    }
    // Stable ids avoid remounting cards across renders.
    expect(builtInEcommerceDashboard().widgets.map((widget) => widget.id)).toEqual(
      first.widgets.map((widget) => widget.id),
    );
  });

  it("never names a personal dashboard after any built-in one", () => {
    expect(isBuiltInDashboard("default")).toBe(true);
    expect(isBuiltInDashboard("ecommerce")).toBe(true);
    expect(isBuiltInDashboard("custom-id")).toBe(false);
    expect(uniqueDashboardName("我的仪表盘", [])).toBe("我的仪表盘");
    expect(uniqueDashboardName("我的仪表盘", [summary("我的仪表盘")])).toBe("我的仪表盘 2");
    expect(uniqueDashboardName("默认仪表盘", [])).toBe("默认仪表盘 2");
    expect(uniqueDashboardName("电商经营概览", [])).toBe("电商经营概览 2");
  });
});

describe("experience overview", () => {
  it.each([
    "javascript",
    "ios",
    "android",
    "react-native",
    "harmonyos",
    "flutter",
    "wechat-miniprogram",
  ] as const)("round-trips the %s layout without unsupported browser queries", (platform) => {
    const config = getBuiltInDashboard(EXPERIENCE_ID)!.build(platform);
    expect(config.widgets.length).toBeLessThanOrEqual(MAX_WIDGETS);
    const saved = config.widgets.map((w) => widgetSchema.parse(JSON.parse(JSON.stringify(w))));
    expect(normalizeGroups(saved)).toEqual(saved);
    expect(new Set(saved.map((w) => w.id)).size).toBe(saved.length);
    expect(saved).toEqual(experienceDashboard(platform).widgets);
    for (const w of saved) {
      expect(validateCatalogWidget(w, catalog), w.id).toBeNull();
      if (platform !== "javascript" && w.data.source === "catalog") {
        expect(w.data.dimension).not.toBe("browser");
        expect(w.data.metrics.some((m) => m.startsWith("vitals."))).toBe(false);
      }
    }
  });
});
