import { tr } from "@/i18n/network";
import type { ResourceTrendPoint } from "@/lib/api/resources";
import { categoryColor } from "@/lib/charts/palette";
import { withPartialEdges } from "@/lib/charts/partialEdges";
import type { PlotData, SeriesDefinition, Unit } from "@/lib/charts/plotData";
import { formatFailurePercent } from "./resourceLevels";
import { continuousRows, partialBucketEdges } from "@/lib/charts/timeSeries";

// The Resources page's two trends: how many loads and how many failed, and how long the
// successful ones took. Both read the same trend points, so they cover the same buckets.

export type ResourceTrendRange = { from: string; to: string; intervalSeconds: number };

function define(
  key: string,
  label: string,
  unit: Unit,
  color: string,
  extra: Partial<SeriesDefinition> = {},
): SeriesDefinition {
  return { key, label, unit, color, ink: color, ...extra };
}

function plot(
  trend: readonly ResourceTrendPoint[],
  range: ResourceTrendRange,
  series: SeriesDefinition[],
  read: (point: ResourceTrendPoint) => Record<string, number | null>,
  note: string,
  empty: boolean,
): PlotData {
  const keys = series.map((item) => item.key);
  const seconds = range.intervalSeconds;
  // Absent buckets stay gaps rather than zeroes.
  const rows = continuousRows(
    trend.map((point) => ({ label: point.bucket, ...read(point) })),
    range.from,
    range.to,
    seconds,
    keys,
  );
  const lineKeys = series.filter((item) => item.renderAs !== "bar").map((item) => item.key);
  if (lineKeys.length !== keys.length) {
    const bounds = partialBucketEdges(
      rows.map((row) => Date.parse(String(row.label))),
      seconds,
      Date.parse(range.from),
      Date.parse(range.to),
    );
    if (bounds.first) rows[0].partialBucket = 1;
    if (bounds.last) rows[rows.length - 1].partialBucket = 1;
  }
  const edges = withPartialEdges({
    rows,
    keys: lineKeys,
    series,
    from: range.from,
    to: range.to,
    seconds,
  });
  return {
    kind: "series",
    series: edges.series,
    rows: edges.rows,
    intervalSeconds: seconds,
    rangeMs: Date.parse(range.to) - Date.parse(range.from),
    note,
    edgeNote: edges.edgeNote,
    empty,
  };
}

/**
 * Estimated loads on the left axis and the failure rate on the right. Successful loads are
 * sampled and weighted back up; failures are kept at the error rate, so the rate divides failures
 * by the estimated loads.
 */
export function resourceLoadsPlot(
  trend: readonly ResourceTrendPoint[],
  range: ResourceTrendRange,
): PlotData {
  return plot(
    trend,
    range,
    [
      define("loads", tr("加载次数（估算）"), "count", categoryColor(0), { renderAs: "bar" }),
      define("failureRate", tr("失败率"), "percent", "var(--ds-danger)", {
        axis: "right",
        formatValue: formatFailurePercent,
      }),
    ],
    (point) => ({
      loads: Math.round(point.estimated),
      failureRate: point.failureRate === null ? null : point.failureRate * 100,
    }),
    tr("按采样率估算"),
    trend.every((point) => point.loads === 0),
  );
}

/**
 * One resource's failures (left axis) and P95 (right axis), bucket by bucket: a spike that
 * starts at a release reads differently from a resource that is always slow.
 */
export function resourceDetailPlot(
  trend: readonly ResourceTrendPoint[],
  range: ResourceTrendRange,
): PlotData {
  return plot(
    trend,
    range,
    [
      define("failures", tr("失败次数"), "count", "var(--ds-danger)", { renderAs: "bar" }),
      define("p95", tr("P95 耗时"), "ms", categoryColor(2), { axis: "right" }),
    ],
    (point) => ({ failures: point.failures, p95: point.p95 }),
    tr("失败按错误采样率上报，P95 来自采样的成功加载"),
    trend.every((point) => point.loads === 0),
  );
}

/** P75 and P95 load time of the sampled successful loads, bucket by bucket. */
export function resourceLatencyPlot(
  trend: readonly ResourceTrendPoint[],
  range: ResourceTrendRange,
): PlotData {
  return plot(
    trend,
    range,
    [
      define("p95", "P95", "ms", categoryColor(2), { renderAs: "area" }),
      define("p75", "P75", "ms", categoryColor(1)),
    ],
    (point) => ({ p75: point.p75, p95: point.p95 }),
    tr("各时间桶独立计算分位数"),
    trend.every((point) => point.p95 === null),
  );
}
