import { tr } from "@/i18n/performance";
import { formatLocale } from "@/i18n";
import { useState, useId } from "react";
import { CircleHelpIcon } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Switch } from "@/components/ui/switch";
import { PerformanceVitalCards } from "./PerformanceOverview";
import { timeAxis, valueAxis, VALUE_AXIS_MARGIN_TOP } from "@/lib/charts/axes";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Area,
  AreaChart,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import { withPartialEdges } from "@/lib/charts/partialEdges";
import { PARTIAL_SUFFIX } from "@/lib/charts/plotData";
import { smoothCurve } from "@/lib/charts/smoothCurve";
import { useBarRadiusTop } from "@/lib/charts/useBarRadius";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import { cn } from "@/lib/utils";
import { countryLabel, deviceLabel } from "@/features/filters/dimensionLabels";
import { sessionEventHref } from "@/lib/api/sessions";
import {
  formatPerformanceMetric,
  type PerformanceMetricKey,
  type PerformanceMetricName,
  type PerformancePercentile,
  type PerformanceResponse,
} from "@/lib/api/performance";
import { performanceRating, performanceThresholds, ratingBadge, ratingLabel } from "./score";
import { formatTrendDate, trendAxisFormat } from "./trendTime";
import {
  alignPrevious,
  bucketRating,
  denseDistribution,
  latestReleases,
  layoutReleaseMarkers,
  quantileMarks,
  ratingShares,
  releaseMarkers,
  trendGrid,
} from "./routeDetailModel";

type Detail = NonNullable<PerformanceResponse["detail"]>;
type Summary = PerformanceResponse["summary"];
type Metric = Detail["trend"][number]["metric"];

const ratingFill = {
  good: "var(--color-success)",
  "needs-improvement": "var(--color-warning)",
  poor: "var(--color-error)",
  unknown: "var(--color-base-300)",
} as const;

const keyOf = (name: PerformanceMetricName) => name.toLowerCase() as PerformanceMetricKey;

function compactMetric(value: number | null, metric: PerformanceMetricName) {
  return value !== null && metric !== "CLS" && value >= 1000
    ? `${(value / 1000).toFixed(2)} s`
    : formatPerformanceMetric(value, metric);
}
export function RouteDetail({
  projectId,
  detail,
  summary,
  previousSummary,
  previousTrend,
  durationMs,
  range,
  percentile,
  onMetricChange,
}: {
  projectId: string;
  detail: Detail;
  summary: Summary;
  /** Undefined while the previous window loads or when it fails; the page still renders. */
  previousSummary?: Summary;
  previousTrend?: Detail["trend"];
  durationMs: number;
  /** The response window and bucket width, used to keep empty buckets on the trend. */
  range?: { from?: string; to?: string; intervalSeconds?: number };
  percentile: PerformancePercentile;
  onMetricChange: (value: PerformanceMetricName) => void;
}) {
  const metric = detail.metric;
  const label = percentile.toUpperCase();
  const current = summary?.[keyOf(metric)];
  const [compare, setCompare] = useState(true);
  const hasPrevious = previousTrend?.some((point) => point.metric[percentile] != null);
  const grid = trendGrid(detail.trend, range);
  const releases = latestReleases(grid, detail.releases, percentile);
  const markers = releaseMarkers(grid, detail.releases);
  return (
    <div className="performance-detail">
      <section
        className="performance-summary"
        data-route-summary=""
        aria-label={tr("{0} 概况与指标选择", metric)}
      >
        <PerformanceVitalCards
          summary={summary}
          previousSummary={previousSummary}
          percentile={percentile}
          activeMetric={metric}
          lockedMetric={metric}
          toggleLocked={(name) => {
            if (name !== metric) onMetricChange(name);
          }}
        />
      </section>

      <div className="performance-analysis-grid">
        <Card className="flex flex-col">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-1">
                {metric} {label}
                {tr(" 趋势")}
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={tr("趋势说明")}
                        className="btn btn-circle btn-ghost btn-xs text-base-content/60"
                      >
                        <CircleHelpIcon className="size-4" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-72">
                      {tr(
                        "实线为本周期，灰色虚线为上一周期同一时段，竖线为版本在本范围内首次出现；每个时间桶独立计算，空缺不补零。",
                      )}
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </CardTitle>
              {hasPrevious && (
                <label className="flex items-center gap-2 text-xs text-base-content/70">
                  <span
                    className="w-5 border-t-2 border-dashed border-base-content/40"
                    aria-hidden="true"
                  />
                  {tr("上一周期")}
                  <Switch
                    size="sm"
                    checked={compare}
                    onCheckedChange={setCompare}
                    aria-label={tr("上一周期")}
                  />
                </label>
              )}
            </div>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-3">
            {releases ? (
              /* The two newest releases side by side; the reader draws the conclusion. */
              <div
                className="flex flex-wrap items-center gap-2 text-sm tabular-nums"
                data-release-compare=""
              >
                {releases.map((release, index) => (
                  <span key={release.value} className="inline-flex min-w-0 items-center gap-1.5">
                    {index ? <span className="text-base-content/50">vs</span> : null}
                    <span
                      title={release.value}
                      className="max-w-32 truncate font-mono text-xs text-base-content/70"
                    >
                      {release.value}
                    </span>
                    {compactMetric(release.metric[percentile] ?? null, metric)}
                  </span>
                ))}
              </div>
            ) : null}

            <div className="mt-auto">
              <RouteTrendChart
                trend={grid}
                previous={compare && hasPrevious ? previousTrend : undefined}
                durationMs={durationMs}
                range={range}
                metric={metric}
                percentile={percentile}
                releases={markers}
              />
            </div>
          </CardContent>
        </Card>
        <DistributionCard detail={detail} metric={current} />
      </div>

      <BreakdownCard detail={detail} percentile={percentile} />
      <SamplesCard
        key={JSON.stringify([projectId, detail.route, metric])}
        detail={detail}
        projectId={projectId}
      />
    </div>
  );
}

function RouteTrendChart({
  trend,
  previous,
  durationMs,
  range,
  metric,
  percentile,
  releases = [],
}: {
  trend: ReturnType<typeof trendGrid>;
  previous?: Detail["trend"];
  durationMs: number;
  range?: { from?: string; to?: string; intervalSeconds?: number };
  metric: PerformanceMetricName;
  percentile: PerformancePercentile;
  releases?: { bucket: string; release: string }[];
}) {
  const animate = useChartMotion();
  const gradient = useId();
  const baseData = alignPrevious(trend, previous, durationMs).map((point) => ({
    bucket: point.current.bucket,
    value: point.current.metric?.[percentile] ?? null,
    samples: point.current.metric?.samples ?? 0,
    previous: point.previous?.metric?.[percentile] ?? null,
  }));
  if (!baseData.some((point) => point.value !== null))
    return <div className="performance-metric-trend-empty">{tr("当前范围暂无趋势数据")}</div>;
  const partialKey = `value${PARTIAL_SUFFIX}` as const;
  const partialResult =
    range?.from && range?.to && range?.intervalSeconds
      ? withPartialEdges({
          rows: baseData.map((row) => ({ label: row.bucket, value: row.value })),
          keys: ["value"],
          series: [
            {
              key: "value",
              label: tr("本周期 {0}", percentile.toUpperCase()),
              unit: metric === "CLS" ? "score" : "ms",
              color: "var(--color-primary)",
              ink: "var(--color-primary)",
            },
          ],
          from: range.from,
          to: range.to,
          seconds: range.intervalSeconds,
        })
      : null;
  const data = partialResult
    ? baseData.map((row, index) => ({
        ...row,
        value: (partialResult.rows[index]?.value as number | null) ?? null,
        [partialKey]: (partialResult.rows[index]?.[partialKey] as number | null) ?? null,
        rawValue: row.value,
      }))
    : baseData.map((row) => ({
        ...row,
        [partialKey]: null as number | null,
        rawValue: row.value,
      }));
  const hasPartial = Boolean(partialResult?.series.some((item) => item.role === "partial"));

  const config = {
    value: { label: tr("本周期 {0}", percentile.toUpperCase()), color: "var(--color-primary)" },
    previous: { label: tr("上一周期"), color: "var(--color-base-content)" },
  } satisfies ChartConfig;
  // A real point with no neighbour on either side would otherwise vanish between gaps.
  const isolated = (key: "value" | "previous" | typeof partialKey, color: string, opacity = 1) =>
    function Dot({ cx, cy, index = -1 }: { cx?: number; cy?: number; index?: number }) {
      const has = (at: number) => data[at]?.[key] != null;
      return has(index) && !has(index - 1) && !has(index + 1) ? (
        <circle cx={cx} cy={cy} r={2.5} fill={color} fillOpacity={opacity} />
      ) : (
        <></>
      );
    };
  const threshold = performanceThresholds[metric];
  const axisMode = trendAxisFormat(data.map((point) => point.bucket));
  const placedReleases = layoutReleaseMarkers(data, releases);
  return (
    <>
      <ChartContainer
        className="performance-metric-trend"
        config={config}
        initialDimension={{ width: 360, height: 220 }}
        aria-label={
          previous
            ? tr("{0} {1} 趋势，与上一周期对比", metric, percentile.toUpperCase())
            : tr("{0} 趋势", metric + " " + percentile.toUpperCase())
        }
        role="img"
      >
        <AreaChart
          accessibilityLayer
          data={data}
          margin={{ top: VALUE_AXIS_MARGIN_TOP, right: 0, bottom: 0, left: 0 }}
        >
          <defs>
            {(["value", "previous"] as const).map((key) => (
              <linearGradient
                key={key}
                id={gradient + key}
                gradientUnits="userSpaceOnUse"
                x1="0"
                x2="0"
                y1="0"
                y2="85%"
              >
                <stop
                  offset="0%"
                  stopColor={config[key].color}
                  stopOpacity={key === "value" ? 0.3 : 0.12}
                />
                <stop offset="100%" stopColor={config[key].color} stopOpacity={0.01} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid vertical={false} stroke="var(--ds-border-soft)" strokeDasharray="2 3" />
          <XAxis
            dataKey="bucket"
            minTickGap={32}
            {...timeAxis((value) => formatTrendDate(String(value), axisMode))}
          />
          <YAxis
            domain={[0, "auto"]}
            {...valueAxis({
              unit: metric === "CLS" ? undefined : "ms",
              format: (value) =>
                metric === "CLS"
                  ? value.toFixed(2)
                  : Math.round(value).toLocaleString(formatLocale),
            })}
          />
          {percentile === "p75" ? (
            <>
              <ReferenceLine
                y={threshold.good}
                stroke="var(--color-success)"
                strokeDasharray="3 3"
              />
              <ReferenceLine y={threshold.poor} stroke="var(--color-error)" strokeDasharray="3 3" />
            </>
          ) : null}
          {placedReleases.map((marker) => (
            <ReferenceLine
              key={marker.release}
              x={marker.bucket}
              stroke="var(--color-base-content)"
              strokeOpacity={0.35}
              label={{
                value: marker.release,
                position: marker.position,
                dy: marker.row * 14,
                fontSize: 11,
                fill: "var(--color-base-content)",
              }}
            />
          ))}
          <ChartTooltip
            cursor={{ stroke: "var(--ds-border)" }}
            content={({ active, payload }) => {
              const point = payload?.[0]?.payload as (typeof data)[number] | undefined;
              if (!active || !point) return null;
              return (
                <div className="performance-chart-tooltip">
                  <strong>{formatTrendDate(point.bucket, true)}</strong>
                  <span>
                    {tr("本周期 ")}
                    {formatPerformanceMetric(point.rawValue, metric)} ·{" "}
                    {tr("{0} 个样本", point.samples.toLocaleString(formatLocale))}
                  </span>
                  {previous && (
                    <span>
                      {tr("上一周期")} {formatPerformanceMetric(point.previous, metric)}
                    </span>
                  )}
                </div>
              );
            }}
          />
          {previous && (
            <Area
              fill={`url(#${gradient}previous)`}
              fillOpacity={1}
              {...smoothCurve}
              dataKey="previous"
              stroke="var(--color-previous)"
              strokeOpacity={0.4}
              strokeWidth={1.5}
              strokeDasharray="4 4"
              dot={isolated("previous", "var(--color-previous)", 0.5)}
              activeDot={false}
              connectNulls={false}
              isAnimationActive={animate}
            />
          )}
          <Area
            {...smoothCurve}
            dataKey="value"
            fill={`url(#${gradient}value)`}
            fillOpacity={1}
            stroke="var(--color-value)"
            strokeWidth={2}
            dot={isolated("value", "var(--color-value)")}
            activeDot={{ r: 3 }}
            connectNulls={false}
            isAnimationActive={animate}
          />
          {hasPartial ? (
            <Area
              {...smoothCurve}
              dataKey={partialKey}
              fill={`url(#${gradient}value)`}
              fillOpacity={1}
              stroke="var(--color-value)"
              strokeWidth={2}
              strokeDasharray="4 4"
              dot={isolated(partialKey, "var(--color-value)")}
              activeDot={{ r: 3 }}
              connectNulls={false}
              isAnimationActive={animate}
              legendType="none"
            />
          ) : null}
        </AreaChart>
      </ChartContainer>
      {hasPartial && (
        <p className="mt-2 text-xs text-base-content/70">
          {tr("彩色虚线表示未满一个周期的数据。")}
        </p>
      )}
    </>
  );
}

function DistributionCard({ detail, metric: current }: { detail: Detail; metric?: Metric }) {
  const barRadius = useBarRadiusTop();
  const animate = useChartMotion();
  const metric = detail.metric;
  const shares = ratingShares(detail.distribution, metric);
  const dense = denseDistribution(detail.distribution);
  const marks = quantileMarks(dense, [
    { label: "P50", value: current?.p50 },
    { label: "P75", value: current?.p75 },
    { label: "P95", value: current?.p95 },
  ]);
  // Stagger neighbouring labels, including percentiles grouped into one bucket.
  const positions = marks.map(
    (mark) => dense.findIndex((bucket) => bucket.from === mark.from) / dense.length,
  );
  const levels: number[] = [];
  positions.forEach((position, index) => {
    const prior = positions.slice(0, index);
    levels.push(
      [0, 1, 2].find(
        (level) => !prior.some((x, i) => levels[i] === level && Math.abs(x - position) < 0.3),
      ) ?? 0,
    );
  });
  const distribution = dense.map((bucket) => ({
    ...bucket,
    rating: bucketRating(bucket, metric),
    label: bucket.overflow
      ? `≥ ${formatPerformanceMetric(bucket.from, metric)}`
      : `${formatPerformanceMetric(bucket.from, metric)} – ${formatPerformanceMetric(bucket.to, metric)}`,
  }));
  const percent = (value: number) =>
    `${shares?.approximate ? tr("约 ") : ""}${Math.round(value * 100)}%`;
  return (
    <Card className="flex flex-col">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{tr("样本分布")}</CardTitle>
          {shares && (
            <span className="text-xs text-base-content/70" title={tr("保留期内的原始样本")}>
              {tr("{0} 个样本", shares.total.toLocaleString(formatLocale))}
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        {shares ? (
          <div className="grid gap-2">
            <div
              className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums"
              data-rating-shares=""
            >
              {(
                [
                  ["good", shares.good],
                  ["needs-improvement", shares.needsImprovement],
                  ["poor", shares.poor],
                ] as const
              ).map(([rating, share]) => (
                <span key={rating} className="whitespace-nowrap">
                  <span
                    className="mr-1 inline-block size-2 rounded-full"
                    aria-hidden="true"
                    style={{ backgroundColor: ratingFill[rating] }}
                  />
                  {ratingLabel(rating)}{" "}
                  <strong className="text-base font-semibold">{percent(share)}</strong>
                </span>
              ))}
            </div>
            <div className="flex h-1.5 overflow-hidden rounded-full" aria-hidden="true">
              <span className="bg-success" style={{ width: shares.good * 100 + "%" }} />
              <span className="bg-warning" style={{ width: shares.needsImprovement * 100 + "%" }} />
              <span className="bg-error" style={{ width: shares.poor * 100 + "%" }} />
            </div>
          </div>
        ) : null}
        {distribution.length ? (
          <div className="mt-auto">
            <ChartContainer
              className="performance-metric-trend"
              config={{ samples: { label: tr("样本数"), color: "var(--color-base-content)" } }}
              initialDimension={{ width: 360, height: 220 }}
              role="img"
              aria-label={
                shares
                  ? tr(
                      "{0} 样本分布：良好 {1}，待优化 {2}，较差 {3}",
                      metric,
                      percent(shares.good),
                      percent(shares.needsImprovement),
                      percent(shares.poor),
                    )
                  : tr("{0} 样本分布", metric)
              }
            >
              <BarChart
                accessibilityLayer
                data={distribution}
                margin={{
                  top: 24 + Math.max(0, ...levels) * 14,
                  right: 0,
                  left: 0,
                }}
              >
                <CartesianGrid vertical={false} stroke="var(--ds-border-soft)" />
                <XAxis
                  dataKey="from"
                  minTickGap={30}
                  {...timeAxis(
                    (value) =>
                      `${distribution.find((bucket) => bucket.from === value)?.overflow ? "≥ " : ""}${compactMetric(Number(value), metric)}`,
                  )}
                />
                <YAxis allowDecimals={false} {...valueAxis({ unit: tr("个样本") })} />
                <ChartTooltip
                  cursor={{ fill: "var(--color-base-200)" }}
                  content={({ active, payload }) => {
                    const point = payload?.[0]?.payload as
                      (typeof distribution)[number] | undefined;
                    return active && point ? (
                      <div className="performance-chart-tooltip">
                        <strong>{point.label}</strong>
                        <span>
                          {point.samples}
                          {tr(" 个样本 ·")} {ratingLabel(point.rating)}
                        </span>
                      </div>
                    ) : null;
                  }}
                />
                {marks.map((mark, index) => (
                  <ReferenceLine
                    key={mark.from}
                    x={mark.from}
                    stroke="var(--color-base-content)"
                    strokeOpacity={0.7}
                    strokeDasharray="3 3"
                    label={{
                      value: mark.label,
                      position: positions[index] > 0.6 ? "insideTopRight" : "insideTopLeft",
                      dy: -20 - levels[index] * 14,
                      fontSize: 11,
                      fontWeight: 600,
                      fill: "var(--color-base-content)",
                    }}
                  />
                ))}
                <Bar dataKey="samples" radius={barRadius} isAnimationActive={animate}>
                  {distribution.map((bucket) => (
                    <Cell key={bucket.from} fill={ratingFill[bucket.rating]} fillOpacity={0.85} />
                  ))}
                </Bar>
              </BarChart>
            </ChartContainer>
          </div>
        ) : (
          <p className="performance-scope-note">{tr("当前范围没有原始分布样本。")}</p>
        )}
      </CardContent>
    </Card>
  );
}

const breakdowns = [
  { key: "deviceTypes", label: tr("设备"), format: deviceLabel },
  { key: "browsers", label: tr("浏览器"), format: (value: string) => value },
  { key: "countries", label: tr("地区"), format: countryLabel },
  { key: "releases", label: tr("版本"), format: (value: string) => value },
] as const;

// Keep scroll feedback local to the viewport so scrolling never rerenders the charts.
function observeBreakdown(viewport: HTMLDivElement | null) {
  if (!viewport) return;
  const update = () =>
    viewport.toggleAttribute(
      "data-more",
      viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop > 1,
    );
  const observer = new ResizeObserver(update);
  observer.observe(viewport);
  if (viewport.firstElementChild) observer.observe(viewport.firstElementChild);
  viewport.addEventListener("scroll", update, { passive: true });
  update();
  return () => {
    observer.disconnect();
    viewport.removeEventListener("scroll", update);
  };
}

function BreakdownCard({
  detail,
  percentile,
}: {
  detail: Detail;
  percentile: PerformancePercentile;
}) {
  const [dimension, setDimension] = useState<(typeof breakdowns)[number]["key"]>("deviceTypes");
  const metric = detail.metric;
  const label = percentile.toUpperCase();
  const rows = [...detail[dimension]].sort(
    (a, b) => (b.metric[percentile] ?? -1) - (a.metric[percentile] ?? -1),
  );
  const total = rows.reduce((sum, row) => sum + row.metric.samples, 0);
  const visibleRows = Math.min(5, Math.max(...breakdowns.map(({ key }) => detail[key].length)));
  const current = breakdowns.find((item) => item.key === dimension)!;
  return (
    <section className="card card-border bg-base-100" aria-labelledby="route-breakdown-title">
      <div className="card-body gap-3 pb-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 id="route-breakdown-title" className="card-title text-base">
            {tr("影响分析")}
            {rows.length >= 20 && (
              <span className="text-xs font-normal text-base-content/60">
                {tr("按样本数 Top 20")}
              </span>
            )}
          </h3>
          <ToggleGroup
            type="single"
            variant="segmented"
            size="sm"
            aria-label={tr("拆分维度")}
            value={dimension}
            onValueChange={(next) => {
              if (next) setDimension(next as (typeof breakdowns)[number]["key"]);
            }}
          >
            {breakdowns.map((item) => (
              <ToggleGroupItem key={item.key} value={item.key} className="whitespace-nowrap">
                {item.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div
          key={dimension}
          ref={observeBreakdown}
          role="region"
          aria-label={current.label}
          className="overflow-auto [scrollbar-width:thin] [scrollbar-gutter:stable] data-[more]:mask-b-from-[calc(100%-2.25rem)] [&>[data-slot=table-container]]:overflow-visible"
          style={{ height: `${2.5 + visibleRows * 3}rem` }}
        >
          {rows.length ? (
            <Table className="table-pin-rows [&_thead_tr]:h-10 [&_tbody_tr]:h-12 [&_td]:py-2 [&_th]:py-2">
              <TableHeader className="bg-base-100">
                <TableRow>
                  <TableHead>{current.label}</TableHead>
                  <TableHead className="text-right">{tr("样本占比")}</TableHead>
                  <TableHead className="text-right">
                    {metric} {label}
                  </TableHead>
                  <TableHead className="text-right">{tr("样本")}</TableHead>
                  <TableHead>
                    {percentile === "p75" ? "" : "P75 "}
                    {tr("判定")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const rating = performanceRating(
                    row.metric.sufficient ? row.metric.p75 : null,
                    metric,
                  );
                  return (
                    <TableRow key={row.value}>
                      <TableCell className="font-medium">
                        <span className="block max-w-64 truncate" title={row.value}>
                          {row.value ? current.format(row.value) : tr("未知")}
                        </span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {total ? (
                          <div className="flex items-center justify-end gap-2">
                            <progress
                              aria-hidden="true"
                              className="progress progress-primary h-1.5 w-24"
                              max={total}
                              value={row.metric.samples}
                            />
                            <span className="w-10">
                              {Math.round((row.metric.samples / total) * 100)}%
                            </span>
                          </div>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {compactMetric(row.metric[percentile] ?? null, metric)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.metric.samples.toLocaleString(formatLocale)}
                      </TableCell>
                      <TableCell>
                        <span
                          className={cn(
                            "badge badge-sm badge-soft",
                            row.metric.sufficient ? ratingBadge[rating] : "badge-ghost",
                          )}
                        >
                          {row.metric.sufficient ? ratingLabel(rating) : tr("样本不足")}
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <p className="grid h-full place-items-center text-xs text-base-content/65">
              {tr("当前范围没有可拆分的样本。")}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function samplePath(url: string) {
  if (!url) return "—";
  try {
    return new URL(url, "https://example.org").pathname;
  } catch {
    return url;
  }
}

function SamplesCard({ detail, projectId }: { detail: Detail; projectId: string }) {
  const [limit, setLimit] = useState(10);
  return (
    <section className="card card-border bg-base-100" aria-labelledby="route-samples-title">
      <div className="card-body gap-3 pb-2">
        <div className="flex items-center justify-between gap-2">
          <h3 id="route-samples-title" className="card-title text-base">
            {tr("最慢样本")}
          </h3>
          <span className="text-xs text-base-content/70">
            {tr("{0} 个样本", detail.samples.length)}
          </span>
        </div>
        {detail.samples.length ? (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tr("时间")}</TableHead>
                  <TableHead className="text-right">{detail.metric}</TableHead>
                  <TableHead>{tr("页面")}</TableHead>
                  <TableHead>{tr("设备 · 浏览器")}</TableHead>
                  <TableHead>{tr("地区")}</TableHead>
                  <TableHead>{tr("版本")}</TableHead>
                  <TableHead>
                    <span className="sr-only">{tr("会话")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.samples.slice(0, limit).map((sample) => (
                  <TableRow key={sample.eventId}>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {formatTrendDate(sample.timestamp, true)}
                    </TableCell>
                    <TableCell
                      title={formatPerformanceMetric(sample.value, detail.metric)}
                      className={cn(
                        "text-right font-semibold tabular-nums whitespace-nowrap",
                        sample.value > performanceThresholds[detail.metric].poor
                          ? "text-error"
                          : sample.value > performanceThresholds[detail.metric].good &&
                              "text-warning",
                      )}
                    >
                      {compactMetric(sample.value, detail.metric)}
                    </TableCell>
                    <TableCell>
                      <code className="block max-w-80 truncate text-xs" title={sample.pageUrl}>
                        {samplePath(sample.pageUrl)}
                      </code>
                    </TableCell>
                    <TableCell>
                      {[sample.deviceType && deviceLabel(sample.deviceType), sample.browser]
                        .filter(Boolean)
                        .join(" · ") || tr("未知")}
                    </TableCell>
                    <TableCell>{sample.country ? countryLabel(sample.country) : "—"}</TableCell>
                    <TableCell className="font-mono text-xs">{sample.release || "—"}</TableCell>
                    <TableCell className="text-right">
                      {sample.sessionId ? (
                        <a
                          className="link text-xs whitespace-nowrap"
                          href={sessionEventHref(
                            projectId,
                            sample.sessionId,
                            sample.timestamp,
                            sample.eventId,
                          )}
                        >
                          {tr("查看会话")}
                        </a>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {limit < detail.samples.length && (
              <div className="flex justify-center py-2">
                <button
                  className="btn btn-sm btn-ghost"
                  type="button"
                  onClick={() => setLimit((n) => n + 10)}
                >
                  {tr("加载更多")}
                </button>
              </div>
            )}
          </div>
        ) : (
          <p className="performance-scope-note">
            {tr("没有匹配的原始事件；聚合数据与原始事件保留期可能不同。")}
          </p>
        )}
      </div>
    </section>
  );
}
