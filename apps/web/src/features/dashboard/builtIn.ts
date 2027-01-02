import { tr } from "@/i18n/dashboard";
import { libraryEntry } from "./library";
import type { DashboardSummary } from "@/lib/api/dashboards";
import { experienceDashboard, EXPERIENCE_ID } from "./experience";
import type { SDKPlatform } from "@/lib/api/projects";
import { ecommerceWidgets } from "./ecommerce";
import {
  createCatalogWidget,
  type DashboardConfig,
  type StatAppearance,
  type Widget,
} from "./model";

// Built-in dashboards are defined here in code and never stored. Everyone sees the same
// layouts until they change one; saving a change creates a personal dashboard and leaves
// the built-in copy untouched, for this person and everyone else.
export const BUILT_IN_DASHBOARD_ID = "default";
export const BUILT_IN_DASHBOARD_NAME = tr("默认仪表盘");
export const BUILT_IN_ECOMMERCE_DASHBOARD_ID = "ecommerce";
export const BUILT_IN_ECOMMERCE_DASHBOARD_NAME = tr("电商经营概览");
/** The name a personal dashboard saved from the default starts with. */
export const PERSONAL_DASHBOARD_NAME = tr("我的仪表盘");

export type BuiltInDashboard = {
  id: string;
  name: string;
  description: string;
  saveAsBaseName: string;
  build: (platform?: SDKPlatform) => { schemaVersion: 1; widgets: Widget[] };
};

// Fixed ids keep React keys and open details stable across renders. Ids only need to be
// unique within one dashboard, so a saved copy may keep them.
const fixed = (id: string, widget: Widget): Widget => ({ ...widget, id: `default-${id}` });
const fixedWith = (prefix: string, widgets: Widget[]): Widget[] =>
  widgets.map((widget, index) => ({ ...widget, id: `${prefix}-${index}` }));
const stat = (id: string, metric: string, title: string, appearance: StatAppearance) =>
  fixed(
    id,
    createCatalogWidget("stat", { metrics: [metric] }, { title, statAppearance: appearance }),
  );

const entry = (id: string, library: string) => fixed(id, libraryEntry(library).create());

/**
 * Health at a glance, then heterogeneous trends above the fold, then deeper Web Vitals,
 * diagnostics and ranked breakdowns. The default still demonstrates every module kind once
 * while keeping the first screen compact and balanced: 4 north-star stats (traffic, errors,
 * API, LCP), a two-column primary trend pair, and a three-column mix (share bar, ranked bars,
 * error bars), followed by full Web Vitals, Top Issues, Slow APIs and country overview.
 */
function webDashboard(): { schemaVersion: 1; widgets: Widget[] } {
  return {
    schemaVersion: 1,
    widgets: [
      // Row 1 (4 × compact): RUM four pillars, unified area-right sparkline style
      stat("sessions", "traffic.sessions", tr("会话数"), "area-right"),
      stat("error-rate", "traffic.errorRate", tr("错误率"), "area-right"),
      stat("api-failure-rate", "traffic.apiFailureRate", tr("API 失败率"), "area-right"),
      stat("lcp", "vitals.lcpP75", "LCP P75", "area-right"),

      // Row 2 (2 × half): traffic area+line paired with stacked device bars
      fixed(
        "traffic",
        createCatalogWidget(
          "timeseries",
          { metrics: ["traffic.pageViews", "traffic.uniqueUsers"] },
          { title: tr("访问量"), view: "area" },
        ),
      ),
      entry("devices", "device-traffic"),

      // Row 3 (3 × third): visually diverse breakdown + errors above the fold
      fixed(
        "browsers",
        createCatalogWidget(
          "breakdown",
          { metrics: ["traffic.pageViews"], dimension: "browser" },
          { title: tr("浏览器分布"), view: "composition", size: "third" },
        ),
      ),
      fixed(
        "countries",
        createCatalogWidget(
          "breakdown",
          { metrics: ["traffic.pageViews"], dimension: "country" },
          { title: tr("各国 PV"), view: "bar", size: "third" },
        ),
      ),
      fixed(
        "errors",
        createCatalogWidget(
          "timeseries",
          { metrics: ["traffic.errors"] },
          { title: tr("错误数"), view: "bar", size: "third" },
        ),
      ),

      // Row 4 (4 × compact): complete Web Vitals & traffic volume in unified plain style
      stat("inp", "vitals.inpP75", "INP P75", "plain"),
      stat("cls", "vitals.clsP75", "CLS P75", "plain"),
      stat("page-views", "traffic.pageViews", "PV", "plain"),
      stat("users", "traffic.uniqueUsers", "UV", "plain"),

      // Row 5 (2 × half): LCP trend (with previous period + thresholds) & API outcome mix
      fixed(
        "vitals",
        createCatalogWidget(
          "timeseries",
          { metrics: ["vitals.lcpP75"], compare: "previous" },
          { title: tr("LCP 趋势"), view: "line" },
        ),
      ),
      { ...entry("api-outcomes", "api-outcomes"), view: "line" },

      // Row 6 (2 × half): immediate diagnostics
      entry("issues", "top-issues"),
      entry("apis", "slow-apis"),

      // Row 7 (1 × full): full country health & Web Vitals matrix
      fixed(
        "country-overview",
        createCatalogWidget(
          "metric-table",
          {
            metrics: [
              "traffic.sessions",
              "traffic.errorRate",
              "vitals.lcpP75",
              "vitals.inpP75",
              "vitals.clsP75",
            ],
            dimension: "country",
          },
          { title: tr("各国概况"), size: "full" },
        ),
      ),

      // Row 8 (2 × half): ranked pages & release error breakdown
      entry("top-pages", "top-pages"),
      fixed(
        "releases",
        createCatalogWidget(
          "breakdown",
          { metrics: ["issues.events"], dimension: "release" },
          { title: tr("各版本错误事件"), view: "bar" },
        ),
      ),
    ],
  };
}

// Reuse the editable catalog widgets without carrying browser-only metrics
// into Flutter, HarmonyOS or Mini Program projects. Saved personal dashboards are unchanged.
export function defaultDashboard(platform?: SDKPlatform) {
  const config = webDashboard();
  if (platform !== "wechat-miniprogram" && platform !== "harmonyos" && platform !== "flutter")
    return config;
  const ids = [
    "traffic",
    "devices",
    "errors",
    "countries",
    "releases",
    "api-outcomes",
    "top-pages",
    "issues",
    "apis",
  ];
  config.widgets = ids.map((id) => {
    const widget = config.widgets.find((w) => w.id === "default-" + id)!;
    return id === "releases" ? { ...widget, size: "third" as const } : widget;
  });
  return config;
}

/** Built-in e-commerce overview with stable widget ids so renders never remount its cards. */
export function builtInEcommerceDashboard(): { schemaVersion: 1; widgets: Widget[] } {
  return {
    schemaVersion: 1,
    widgets: fixedWith("ecommerce", ecommerceWidgets()),
  };
}

/**
 * Built-in dashboards offered to every project, in switcher order. The first entry
 * (`default`) remains the initial dashboard when a user has no saved or last-used choice.
 */
export const builtInDashboards: BuiltInDashboard[] = [
  {
    id: BUILT_IN_DASHBOARD_ID,
    name: BUILT_IN_DASHBOARD_NAME,
    description: tr("内置默认仪表盘，修改后另存为你的专属仪表盘"),
    saveAsBaseName: PERSONAL_DASHBOARD_NAME,
    build: defaultDashboard,
  },
  {
    id: EXPERIENCE_ID,
    name: tr("体验概览"),
    description: tr("对照流量、稳定性与性能趋势，定位影响用户体验的问题"),
    saveAsBaseName: tr("我的{0}", tr("体验概览")),
    build: experienceDashboard,
  },
  {
    id: BUILT_IN_ECOMMERCE_DASHBOARD_ID,
    name: BUILT_IN_ECOMMERCE_DASHBOARD_NAME,
    description: tr("内置电商经营概览，修改后另存为你的专属仪表盘"),
    saveAsBaseName: tr("我的{0}", BUILT_IN_ECOMMERCE_DASHBOARD_NAME),
    build: builtInEcommerceDashboard,
  },
];

export function getBuiltInDashboard(id: string | undefined): BuiltInDashboard | undefined {
  return builtInDashboards.find((dashboard) => dashboard.id === id);
}

export function isBuiltInDashboard(id: string | undefined) {
  return getBuiltInDashboard(id) !== undefined;
}

export function builtInDashboardConfig(id: string | undefined): DashboardConfig | undefined {
  return getBuiltInDashboard(id)?.build();
}

/** Catalog metrics the default reads, so a template built from it can be gated on them. */
export function defaultDashboardMetrics(): string[] {
  const metrics = defaultDashboard().widgets.flatMap((widget) =>
    widget.data.source === "catalog" ? widget.data.metrics : [],
  );
  return [...new Set(metrics)];
}

/** A name no personal dashboard uses, and never any built-in dashboard's own name. */
export function uniqueDashboardName(base: string, existing: DashboardSummary[]) {
  const taken = new Set(existing.map((dashboard) => dashboard.name.toLowerCase()));
  for (const dashboard of builtInDashboards) {
    taken.add(dashboard.name.toLowerCase());
  }
  if (!taken.has(base.toLowerCase())) return base;
  for (let index = 2; index < 100; index++) {
    const candidate = `${base} ${index}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return base;
}
