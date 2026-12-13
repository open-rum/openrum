import { tr } from "@/i18n/dashboard";
import { formatLocale } from "@/i18n";
import type { OverviewResponse } from "@/lib/api/client";
import type { BehaviorAnalyticsResponse } from "@/lib/api/analytics";
import type { OverviewFilters } from "@/lib/filters/schema";
import { metricLabel, type Widget } from "./model";
import { effectiveOverviewFilters, type DashboardData } from "./queries";
import { continuousRows, intervalSeconds } from "./chartDensity";
import { categoryColor } from "@/lib/charts/palette";
import {
  formatDetailedMetric,
  formatMetric,
  type PlotData,
  type SeriesDefinition,
  type Unit,
} from "@/lib/charts/plotData";

export { formatDetailedMetric, formatMetric };
export type { PlotData, SeriesDefinition, Unit };
import {
  adaptCatalogPlot,
  adaptCatalogStat,
  adaptMetricTable,
  adaptRankedTable,
  type MatrixData,
  type RankedData,
} from "./adaptCatalog";

export type ScalarData = {
  kind: "scalar";
  value: number | null;
  unit: Unit;
  detail: string;
  comparison?: { change: number | null; unit: "percent" | "points"; previous: number | null };
  insufficient?: boolean;
  trend?: PlotData;
  /** Which way is better, from the catalog. Classic metrics fall back to a fixed list. */
  direction?: "up" | "down" | "neutral";
};
export type AdaptedData =
  | ScalarData
  | PlotData
  | { kind: "issues"; issues: OverviewResponse["topIssues"]; filters: OverviewFilters }
  | RankedData
  | MatrixData;

function definition(widget: Widget, key: string, index: number): SeriesDefinition {
  const unit = widget.data.source === "overview" ? unitFor(key) : "count";
  const semantic =
    key === "errorRate"
      ? "var(--ds-danger)"
      : key === "apiFailureRate"
        ? "var(--ds-warning)"
        : undefined;
  return {
    key,
    label: metricLabel(widget.data, key),
    unit,
    color: semantic ?? categoryColor(index),
    ink: semantic ?? categoryColor(index),
  };
}
function unitFor(metric: string): Unit {
  return metric === "errorRate" || metric === "apiFailureRate"
    ? "percent"
    : metric === "lcp" || metric === "inp"
      ? "ms"
      : metric === "cls"
        ? "score"
        : "count";
}
function overviewValue(kpis: OverviewResponse["kpis"], metric: string): number | null {
  switch (metric) {
    case "pageViews":
      return kpis.pageViews.value;
    case "uniqueUsers":
      return kpis.uniqueUsers.value;
    case "errorRate":
      return kpis.errorRate.value === null ? null : kpis.errorRate.value * 100;
    case "apiFailureRate":
      return kpis.apiFailureRate.value === null ? null : kpis.apiFailureRate.value * 100;
    case "lcp":
    case "inp":
    case "cls":
      return kpis[metric].p75;
    default:
      return null;
  }
}

export function adaptStat(widget: Widget, data: DashboardData): ScalarData {
  if (data.source === "catalog") return adaptCatalogStat(widget, data.result);
  const metric = widget.data.metrics[0];
  const trend =
    widget.statAppearance && widget.statAppearance !== "plain"
      ? adaptPlot(widget, data)
      : undefined;
  if (data.source === "events") {
    const { totals } = data.result;
    return {
      kind: "scalar",
      trend,
      value: totals.events === 0 ? null : eventValue(totals, metric),
      unit: "count",
      detail: tr(
        "{0} 个采集样本{1}",
        totals.events.toLocaleString(formatLocale),
        metric === "estimated" ? tr(" · 采样估算") : totals.approximate ? tr(" · 近似去重") : "",
      ),
    };
  }
  if (data.source !== "overview") throw new Error("Expected overview metrics");
  const { kpis, comparison } = data.result;
  const changes: Record<string, number | null> = {
    pageViews: comparison.changes.pageViewsPercent,
    uniqueUsers: comparison.changes.uniqueUsersPercent,
    errorRate: comparison.changes.errorRatePoints,
    apiFailureRate: comparison.changes.apiFailureRatePoints,
    lcp: comparison.changes.lcpPercent,
    inp: comparison.changes.inpPercent,
    cls: comparison.changes.clsPercent,
  };
  let detail = "";
  let insufficient = false;
  if (metric === "pageViews")
    detail = tr("{0} 个采集样本 · 采样估算", kpis.pageViews.samples.toLocaleString(formatLocale));
  else if (metric === "uniqueUsers")
    detail = tr(
      "{0} 个会话样本{1}",
      kpis.uniqueUsers.samples.toLocaleString(formatLocale),
      kpis.uniqueUsers.approximate ? tr(" · 近似去重") : "",
    );
  else if (metric === "errorRate")
    detail = tr(
      "{0} 错误 / {1} PV",
      formatMetric(kpis.errorRate.numerator, "count"),
      formatMetric(kpis.errorRate.denominator, "count"),
    );
  else if (metric === "apiFailureRate")
    detail = tr(
      "{0} 失败 / {1} 请求",
      kpis.apiFailureRate.numeratorSamples.toLocaleString(formatLocale),
      kpis.apiFailureRate.denominatorSamples.toLocaleString(formatLocale),
    );
  else if (metric === "lcp" || metric === "inp" || metric === "cls") {
    detail = tr("{0} 个样本", kpis[metric].samples.toLocaleString(formatLocale));
    insufficient = !kpis[metric].sufficient;
  }
  return {
    kind: "scalar",
    trend,
    value:
      (metric === "pageViews" || metric === "uniqueUsers") && kpis[metric].samples === 0
        ? null
        : overviewValue(kpis, metric),
    unit: unitFor(metric),
    detail,
    insufficient,
    comparison: {
      change: changes[metric] ?? null,
      unit: unitFor(metric) === "percent" ? "points" : "percent",
      previous: overviewValue(comparison.previous, metric),
    },
  };
}

function eventValue(metric: BehaviorAnalyticsResponse["totals"], key: string): number {
  if (key === "uniqueUsers") return metric.uniqueUsers;
  if (key === "uniqueSessions") return metric.uniqueSessions;
  return metric.estimated;
}

export function adaptPlot(widget: Widget, data: DashboardData): PlotData {
  if (data.source === "catalog") return adaptCatalogPlot(widget, data.result);
  const series = widget.data.metrics.map((key, index) => definition(widget, key, index));
  if (data.source === "events") {
    const metric = widget.data.metrics[0];
    if (widget.type === "breakdown") {
      const rows = [...data.result.breakdown]
        .sort((a, b) => eventValue(b.metric, metric) - eventValue(a.metric, metric))
        .map((point) => ({
          label: point.value || tr("未知"),
          [metric]: eventValue(point.metric, metric),
        }));
      return {
        kind: "categories",
        rows,
        series,
        note: tr(
          "{0} · {1} 个采集样本{2} · 用户与会话可能跨分组重复",
          tr("已返回 {0} 个分组 · 查询上限 {1} 组", rows.length, data.result.rowLimit),
          data.result.sampleCount.toLocaleString(formatLocale),
          data.result.totals.approximate ? tr(" · 近似统计") : "",
        ),
        empty: rows.length === 0,
        distribution: {
          dimension: data.result.dimension,
          limitReached: data.result.breakdown.length >= data.result.rowLimit,
          rowLimit: data.result.rowLimit,
          nonAdditive: metric !== "estimated",
        },
      };
    }
    return {
      kind: "series",
      series,
      intervalSeconds: intervalSeconds(data.result.interval),
      rangeMs: Date.parse(data.result.to) - Date.parse(data.result.from),
      rows: continuousRows(
        data.result.trend.map((point) => ({
          label: point.bucket,
          [metric]: eventValue(point.metric, metric),
        })),
        data.result.from,
        data.result.to,
        intervalSeconds(data.result.interval),
        [metric],
      ),
      note: tr(
        "{0} 个采集样本 · {1}",
        data.result.sampleCount.toLocaleString(formatLocale),
        metric === "estimated"
          ? tr("事件次数按采样率估算")
          : tr("各时间桶独立去重，不能相加作为总数"),
      ),
      empty: data.result.totals.events === 0,
    };
  }
  if (data.source !== "overview") throw new Error("Expected overview series");
  const { result } = data;
  const key = widget.data.metrics[0];
  const vital = key === "lcp" || key === "inp" || key === "cls";
  const thresholds =
    key === "lcp"
      ? { good: 2500, poor: 4000 }
      : key === "inp"
        ? { good: 200, poor: 500 }
        : key === "cls"
          ? { good: 0.1, poor: 0.25 }
          : undefined;
  const empty = widget.data.metrics.every((metric) => {
    if (metric === "pageViews") return result.kpis.pageViews.samples === 0;
    if (metric === "uniqueUsers") return result.kpis.uniqueUsers.samples === 0;
    if (metric === "errorRate" || metric === "apiFailureRate")
      return result.kpis[metric].denominatorSamples === 0;
    return metric === "lcp" || metric === "inp" || metric === "cls"
      ? result.kpis[metric].samples === 0
      : true;
  });
  return {
    kind: "series",
    series,
    intervalSeconds: result.intervalSeconds,
    rangeMs: Date.parse(result.to) - Date.parse(result.from),
    thresholds,
    empty,
    rows: continuousRows(
      result.series.map((point) => {
        const row: Record<string, string | number | null> = { label: point.bucket };
        for (const metric of widget.data.metrics) row[metric] = overviewValue(point, metric);
        if (vital) row.samples = point[key].samples;
        return row;
      }),
      result.from,
      result.to,
      result.intervalSeconds,
      widget.data.metrics,
    ),
    note: vital
      ? tr(
          "{0} 个样本 · {1}",
          result.kpis[key].samples.toLocaleString(formatLocale),
          result.kpis[key].sufficient ? tr("每个时间桶独立计算 P75") : tr("样本不足，谨慎解读 P75"),
        )
      : key === "errorRate" || key === "apiFailureRate"
        ? tr("无流量的时间桶留空，不记为 0%")
        : tr("PV 按采样率估算 · UV 近似去重，各时间桶不能相加作为总 UV"),
  };
}

export function adaptTable(
  widget: Widget,
  data: DashboardData,
  filters: OverviewFilters,
): AdaptedData {
  if (data.source !== "catalog") throw new Error(tr("表格需要指标目录数据"));
  return widget.type === "metric-table"
    ? adaptMetricTable(data.result)
    : adaptRankedTable(data.result, filters);
}

export function adaptList(
  widget: Widget,
  data: DashboardData,
  filters: OverviewFilters,
): AdaptedData {
  if (data.source !== "overview" && data.source !== "topIssues")
    throw new Error(tr("列表需要概览数据"));
  const effective = effectiveOverviewFilters(widget, filters);
  return { kind: "issues", issues: data.result.topIssues, filters: effective };
}
