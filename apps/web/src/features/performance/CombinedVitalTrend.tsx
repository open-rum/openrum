import { tr } from "@/i18n/performance";
import { formatLocale } from "@/i18n";
import { useId, useState } from "react";
import { timeAxis, valueAxis, VALUE_AXIS_MARGIN_TOP } from "@/lib/charts/axes";
import { ChartAreaIcon, ChartColumnIcon, ChartLineIcon } from "lucide-react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { ChartSwitch } from "@/components/daisy/ChartSwitch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useBarRadiusTop } from "@/lib/charts/useBarRadius";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import { smoothCurve } from "@/lib/charts/smoothCurve";
import { isolatedDot } from "@/lib/charts/isolatedDot";
import { withPartialEdges } from "@/lib/charts/partialEdges";
import { PARTIAL_SUFFIX } from "@/lib/charts/plotData";
import { intervalLabel, type TimeSeriesRow } from "@/lib/charts/timeSeries";
import {
  formatPerformanceMetric,
  type PerformanceMetricKey,
  type PerformanceMetricName,
  type PerformancePercentile,
  type PerformanceResponse,
} from "@/lib/api/performance";
import { cn } from "@/lib/utils";
import { combinedTrend, vitalSeries } from "./combinedTrend";
import { formatTrendDate, trendAxisFormat } from "./trendTime";

const config = Object.fromEntries(
  vitalSeries.map(({ key, name, color }) => [key, { label: name, color }]),
) satisfies ChartConfig;

export type VitalTrendView = "line" | "area" | "bar";

const viewNames = { line: tr("折线图"), area: tr("面积图"), bar: tr("柱状图") } as const;

const views = [
  [
    "line",
    <>
      <ChartLineIcon className="size-3.5" aria-hidden="true" />
      {tr("折线")}
    </>,
  ],
  [
    "area",
    <>
      <ChartAreaIcon className="size-3.5" aria-hidden="true" />
      {tr("面积")}
    </>,
  ],
  [
    "bar",
    <>
      <ChartColumnIcon className="size-3.5" aria-hidden="true" />
      {tr("柱状")}
    </>,
  ],
] as const satisfies readonly (readonly [VitalTrendView, unknown])[];

export function CombinedVitalTrend({
  trend,
  range,
  percentile,
  highlightedMetric = null,
}: {
  trend: PerformanceResponse["trend"];
  range?: { from?: string; to?: string; intervalSeconds?: number };
  percentile: PerformancePercentile;
  highlightedMetric?: PerformanceMetricName | null;
}) {
  const animate = useChartMotion();
  const barRadius = useBarRadiusTop();
  const gradientId = useId().replace(/:/g, "");
  const [view, setView] = useState<VitalTrendView>("line");
  const [visible, setVisible] = useState<string[]>(() =>
    vitalSeries.filter(({ core }) => core).map(({ key }) => key),
  );
  const highlightedKey = highlightedMetric
    ? (highlightedMetric.toLowerCase() as PerformanceMetricKey)
    : null;
  const effectiveVisible =
    highlightedKey && !visible.includes(highlightedKey) ? [...visible, highlightedKey] : visible;
  const data = combinedTrend(trend, percentile, range);
  const series = vitalSeries.filter(({ key }) => effectiveVisible.includes(key));
  const hasData = data.some((point) => series.some(({ key }) => point[key] !== null));
  const hasTiming = series.some(({ key }) => key !== "cls");
  const hasCLS = effectiveVisible.includes("cls");
  const rawByBucket = new Map(data.map((row) => [row.bucket, row]));
  const partialResult =
    view !== "bar" && range?.from && range?.to && range?.intervalSeconds
      ? withPartialEdges({
          rows: data.map((row) => ({
            label: row.bucket,
            lcp: row.lcp,
            inp: row.inp,
            cls: row.cls,
            fcp: row.fcp,
            ttfb: row.ttfb,
          })),
          keys: series.map(({ key }) => key),
          series: series.map(({ key, name, color }) => ({
            key,
            label: name,
            unit: key === "cls" ? "score" : "ms",
            color,
            ink: color,
          })),
          from: range.from,
          to: range.to,
          seconds: range.intervalSeconds,
        })
      : null;
  const chartData = partialResult
    ? partialResult.rows.map((row, index) => ({
        ...row,
        bucket: data[index]!.bucket,
        raw: data[index]!.raw,
      }))
    : data;
  const partialSeries = partialResult
    ? partialResult.series.filter((item) => item.role === "partial")
    : [];
  const edgeNote = partialResult?.edgeNote;
  const axisMode = trendAxisFormat(data.map((point) => point.bucket));
  return (
    <Card
      className="performance-combined-card"
      data-highlighted-metric={highlightedMetric ?? undefined}
    >
      <CardHeader>
        <div>
          <CardTitle>{tr("性能趋势")}</CardTitle>
          <CardDescription>
            {tr("真实指标值 · 越低越好")}
            {range?.intervalSeconds
              ? tr(" · 自动 · {0}", intervalLabel(range.intervalSeconds))
              : ""}
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ChartSwitch label={tr("图表类型")} options={views} value={view} onChange={setView} />
        </div>
      </CardHeader>
      <CardContent>
        {/* Units sit on the axes themselves ("3,400 ms", "0.1 CLS"), so no caption row. */}
        {hasData ? (
          <ChartContainer
            className="performance-combined-chart"
            config={config}
            initialDimension={{ width: 640, height: 240 }}
            role="img"
            aria-label={tr(
              "Web Vitals {0} 真实值趋势 · {1}",
              percentile.toUpperCase(),
              viewNames[view],
            )}
          >
            <ComposedChart
              accessibilityLayer
              data={chartData}
              margin={{ top: VALUE_AXIS_MARGIN_TOP, right: 0, bottom: 4, left: 0 }}
              barCategoryGap="25%"
              barGap={1}
            >
              <defs>
                {series.map(({ key, color }) => (
                  <linearGradient key={key} id={`${gradientId}-${key}`} x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor={color}
                      stopOpacity={series.length > 1 ? 0.3 : 0.55}
                    />
                    <stop offset="100%" stopColor={color} stopOpacity={0.04} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid
                vertical={false}
                stroke="var(--ds-border-soft)"
                strokeDasharray="2 3"
              />
              <XAxis
                dataKey="bucket"
                minTickGap={40}
                {...timeAxis((value) => formatTrendDate(String(value), axisMode))}
              />
              <YAxis
                yAxisId="time"
                hide={!hasTiming}
                domain={[0, "auto"]}
                {...valueAxis({
                  unit: "ms",
                  format: (value) => Math.round(value).toLocaleString(formatLocale),
                })}
              />
              <YAxis
                yAxisId="cls"
                hide={!hasCLS}
                domain={[0, "auto"]}
                {...valueAxis({
                  side: "right",
                  unit: "CLS",
                  format: (value) => Number(value.toFixed(3)).toString(),
                })}
              />
              <ChartTooltip
                cursor={
                  view === "bar"
                    ? { fill: "var(--color-base-200)" }
                    : { stroke: "var(--ds-border)" }
                }
                content={({ active, payload }) => {
                  const point = payload?.[0]?.payload as { bucket?: string } | undefined;
                  const original = point?.bucket ? rawByBucket.get(point.bucket) : undefined;
                  if (!active || !original) return null;
                  return (
                    <div className="performance-chart-tooltip performance-combined-tooltip">
                      <strong>
                        {formatTrendDate(original.bucket, true)} · {percentile.toUpperCase()}
                      </strong>
                      {series.map(({ key, name, color }) => (
                        <div key={key}>
                          <i style={{ background: color }} />
                          <span>{name}</span>
                          <strong>{formatPerformanceMetric(original[key], name)}</strong>
                          <small>
                            {(original.raw[key]?.samples ?? 0).toLocaleString(formatLocale)}
                            {tr(" 样本")}
                          </small>
                        </div>
                      ))}
                    </div>
                  );
                }}
              />
              {series.map(({ key, dash }) => {
                const axis = key === "cls" ? "cls" : "time";
                const color = `var(--color-${key})`;
                const isHighlighted = highlightedKey === key;
                const isDimmed = highlightedKey !== null && highlightedKey !== key;
                const dot = isolatedDot(
                  { rows: chartData as unknown as TimeSeriesRow[] },
                  key,
                  color,
                );
                if (view === "bar")
                  return (
                    <Bar
                      key={key}
                      yAxisId={axis}
                      dataKey={key}
                      fill={color}
                      fillOpacity={isDimmed ? 0.2 : 1}
                      radius={barRadius}
                      maxBarSize={12}
                      isAnimationActive={animate}
                    />
                  );
                if (view === "area")
                  return (
                    <Area
                      key={key}
                      yAxisId={axis}
                      {...smoothCurve}
                      dataKey={key}
                      stroke={color}
                      strokeDasharray={dash}
                      strokeOpacity={isDimmed ? 0.2 : 1}
                      fill={`url(#${gradientId}-${key})`}
                      fillOpacity={isDimmed ? 0.15 : 1}
                      strokeWidth={isHighlighted ? 2.5 : 1.5}
                      dot={dot}
                      activeDot={{ r: 4 }}
                      connectNulls={false}
                      isAnimationActive={animate}
                    />
                  );
                return (
                  <Line
                    key={key}
                    yAxisId={axis}
                    {...smoothCurve}
                    dataKey={key}
                    stroke={color}
                    strokeDasharray={dash}
                    strokeOpacity={isDimmed ? 0.2 : 1}
                    strokeWidth={isHighlighted ? 3 : 2}
                    dot={dot}
                    activeDot={{ r: 4 }}
                    connectNulls={false}
                    isAnimationActive={animate}
                  />
                );
              })}
              {partialSeries.map((item) => {
                const baseKey = item.key.slice(0, -PARTIAL_SUFFIX.length);
                const axis = baseKey === "cls" ? "cls" : "time";
                const color = `var(--color-${baseKey})`;
                const isHighlighted = highlightedKey === baseKey;
                const isDimmed = highlightedKey !== null && highlightedKey !== baseKey;
                const dot = isolatedDot(
                  { rows: chartData as unknown as TimeSeriesRow[] },
                  item.key,
                  color,
                );
                return (
                  <Line
                    key={item.key}
                    yAxisId={axis}
                    {...smoothCurve}
                    dataKey={item.key}
                    stroke={color}
                    strokeDasharray="4 4"
                    strokeOpacity={isDimmed ? 0.2 : 1}
                    strokeWidth={isHighlighted ? 3 : view === "area" ? 1.5 : 2}
                    dot={dot}
                    activeDot={{ r: 4 }}
                    connectNulls={false}
                    isAnimationActive={animate}
                    legendType="none"
                  />
                );
              })}
            </ComposedChart>
          </ChartContainer>
        ) : (
          <div className="performance-metric-trend-empty">{tr("当前显示的指标暂无趋势数据")}</div>
        )}
        {edgeNote ? (
          <p className="mt-1 text-center text-xs text-base-content/70">{edgeNote}</p>
        ) : null}
        <div className="performance-trend-legend">
          <ToggleGroup
            type="multiple"
            variant="legend"
            size="sm"
            spacing={1}
            value={visible}
            aria-label={tr("显示趋势指标")}
            onValueChange={(next) => {
              if (next.length) setVisible(next);
            }}
          >
            {vitalSeries.map(({ key, name, color, dash }) => {
              const isHighlighted = highlightedKey === key;
              const isDimmed = highlightedKey !== null && highlightedKey !== key;
              return (
                <ToggleGroupItem
                  key={key}
                  value={key}
                  aria-label={tr("{0} 趋势", name)}
                  data-highlighted={isHighlighted ? "" : undefined}
                  className={cn(
                    isHighlighted && "font-semibold text-base-content",
                    isDimmed && "opacity-50",
                  )}
                >
                  <svg viewBox="0 0 24 8" width="24" height="8" aria-hidden="true">
                    <line
                      x1="0"
                      x2="24"
                      y1="4"
                      y2="4"
                      stroke={color}
                      strokeWidth={isHighlighted ? "3" : "2"}
                      strokeDasharray={dash}
                    />
                  </svg>
                  {name}
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
        </div>
      </CardContent>
    </Card>
  );
}
