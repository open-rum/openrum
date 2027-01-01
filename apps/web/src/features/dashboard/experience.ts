import { tr } from "@/i18n/dashboard";
import { isNativeSDKPlatform, type SDKPlatform } from "@/lib/api/projects";
import { libraryEntry } from "./library";
import { createCatalogWidget, type Widget } from "./model";

export const EXPERIENCE_ID = "experience";
export const EXPERIENCE_MAP_ID = "experience-countries";

// Keep full widget titles in details and saved copies. The built-in groups use
// shorter tab labels so that adjacent dimensions remain readable on phones.
export const experienceTabLabels: Record<string, string> = {
  "experience-device": tr("设备"),
  "experience-browser": tr("浏览器"),
  "experience-release": tr("版本"),
  "experience-failing-apis": tr("失败率"),
  "experience-api-outcomes": tr("请求结果"),
};

export function experienceDashboard(platform?: SDKPlatform) {
  const web = !isNativeSDKPlatform(platform);
  const widgets: Widget[] = [];
  function add(id: string, widget: Widget, group?: string) {
    widgets.push({
      ...widget,
      id: "experience-" + id,
      ...(group && { groupId: "experience-" + group }),
    });
  }
  function entry(id: string, group?: string) {
    add(id, libraryEntry(id).create(), group);
  }
  function stat(metric: string, title: string, plain = false) {
    add(
      metric.replace(".", "-"),
      createCatalogWidget(
        "stat",
        { metrics: [metric] },
        { title, statAppearance: plain ? "plain" : "area-right" },
      ),
    );
  }
  stat("traffic.uniqueUsers", tr("用户数"));
  stat("traffic.sessions", tr("会话数"));
  stat("traffic.errorRate", tr("错误率"));
  stat("traffic.apiFailureRate", tr("API 失败率"));
  if (web) {
    stat("vitals.lcpP75", "LCP P75", true);
    stat("vitals.inpP75", "INP P75", true);
    stat("vitals.clsP75", "CLS P75", true);
    stat("api.durationP95", "API P95", true);
  }

  add(
    "traffic",
    createCatalogWidget(
      "timeseries",
      { metrics: ["traffic.pageViews", "traffic.uniqueUsers"] },
      { title: tr("访问量"), view: "area" },
    ),
    "traffic",
  );
  entry("sessions-trend", "traffic");
  add(
    "countries",
    createCatalogWidget(
      "breakdown",
      { metrics: ["traffic.uniqueUsers"], dimension: "country", topN: 250 },
      { title: tr("用户地域分布"), view: "bar" },
    ),
  );

  add(
    "errors",
    createCatalogWidget(
      "timeseries",
      { metrics: ["traffic.errorRate"], compare: "previous" },
      { title: tr("错误率趋势"), view: "line" },
    ),
    "errors",
  );
  entry("error-types", "errors");
  entry(web ? "vitals-trend" : "api-latency");
  entry("top-issues");
  entry(web ? "slowest-pages" : "top-pages");
  entry("slow-apis", "api");
  entry("failing-apis", "api");
  entry("api-outcomes", "api");
  for (const [dimension, title] of [
    ["device", tr("设备分布")],
    ...(web ? [["browser", tr("浏览器分布")]] : []),
    ["release", tr("版本分布")],
  ]) {
    add(
      dimension,
      createCatalogWidget(
        "breakdown",
        { metrics: ["traffic.pageViews"], dimension },
        { title, view: "composition" },
      ),
      "environment",
    );
  }
  return { schemaVersion: 1 as const, widgets };
}
