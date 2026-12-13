import { tr } from "@/i18n/performance";
import { formatLocale } from "@/i18n";
import { useId, useMemo, useState } from "react";
import { timeAxis, valueAxis, VALUE_AXIS_MARGIN_TOP } from "@/lib/charts/axes";
import { Area, CartesianGrid, ComposedChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartSwitch } from "@/components/daisy/ChartSwitch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { Switch } from "@/components/ui/switch";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import { smoothCurve } from "@/lib/charts/smoothCurve";
import { isolatedDot } from "@/lib/charts/isolatedDot";
import { withPartialEdges } from "@/lib/charts/partialEdges";
import { PARTIAL_SUFFIX } from "@/lib/charts/plotData";
import { intervalLabel, type TimeSeriesRow } from "@/lib/charts/timeSeries";
import {
  formatPerformanceMetric,
  type PerformanceMetricName,
  type PerformancePercentile,
  type PerformanceResponse,
} from "@/lib/api/performance";
import { performanceThresholds } from "./score";
import { alignPrevious } from "./routeDetailModel";
import { combinedTrend, vitalSeries } from "./combinedTrend";
import { formatTrendDate, trendAxisFormat } from "./trendTime";

const config = Object.fromEntries(
  vitalSeries.map(({ key, name, color }) => [key, { label: name, color }]),
) satisfies ChartConfig;

const metrics = vitalSeries.map(({ name }) => [name, name] as const);
const previousColor = "color-mix(in oklab, var(--ds-text-muted) 68%, transparent)";

export function CombinedVitalTrend({
  trend,
  previousTrend,
  range,
  percentile,
  highlightedMetric = null,
  onSelectMetric,
}: {
  trend: PerformanceResponse["trend"];
  previousTrend?: PerformanceResponse["trend"];
  range?: { from?: string; to?: string; intervalSeconds?: number };
  percentile: PerformancePercentile;
  highlightedMetric?: PerformanceMetricName | null;
  onSelectMetric?: (name: PerformanceMetricName) => void;
}) {
  const animate = useChartMotion();
  const gradientId = useId().replace(/:/g, "");
  const [selected, setSelected] = useState<PerformanceMetricName>("LCP");
  const [compare, setCompare] = useState(true);
  const name = highlightedMetric ?? selected;
  const { key, color } = vitalSeries.find((item) => item.name === name)!;
  const { good, poor } = performanceThresholds[name];
  const { from, to, intervalSeconds } = range ?? {};
  const aligned = useMemo(() => {
    const current = combinedTrend(trend, percentile, { from, to, intervalSeconds });
    const duration = from && to ? Date.parse(to) - Date.parse(from) : 0;
    const previous = duration > 0 && previousTrend ? combinedTrend(previousTrend, percentile) : [];
    return alignPrevious(current, previous, duration);
  }, [trend, previousTrend, percentile, from, to, intervalSeconds]);
  const hasData = aligned.some(({ current }) => current[key] !== null);
  const hasPrevious = hasData && aligned.some(({ previous }) => previous?.[key] != null);
  const showPrevious = compare && hasPrevious;
  const rows = aligned.map(({ current, previous }) => ({
    label: current.bucket,
    [key]: current[key],
    previous: showPrevious ? (previous?.[key] ?? null) : null,
  }));
  const partial =
    from && to && intervalSeconds
      ? withPartialEdges({
          rows,
          keys: [key],
          series: [{ key, label: name, unit: key === "cls" ? "score" : "ms", color, ink: color }],
          from,
          to,
          seconds: intervalSeconds,
        })
      : null;
  const chartData = partial?.rows ?? rows;
  const partialKey = key + PARTIAL_SUFFIX;
  const axisMode = trendAxisFormat(rows.map((row) => row.label));
  const dot = (id: string, stroke: string = color) =>
    isolatedDot({ rows: chartData as TimeSeriesRow[] }, id, stroke);
  const unit = key === "cls" ? "" : "ms";
  const currentProps = {
    ...smoothCurve,
    dataKey: key,
    stroke: color,
    strokeWidth: 2,
    fill: `url(#${gradientId})`,
    fillOpacity: 1,
    dot: dot(key),
    activeDot: { r: 4 },
    connectNulls: false,
    isAnimationActive: animate,
  };
  return (
    <Card
      className="performance-combined-card"
      data-highlighted-metric={highlightedMetric ?? undefined}
    >
      <CardHeader>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <CardTitle>{tr("性能趋势")}</CardTitle>
          <CardDescription className="text-xs tabular-nums">
            {percentile.toUpperCase()}
            {intervalSeconds ? tr(" · 每 {0}", intervalLabel(intervalSeconds)) : ""}
          </CardDescription>
        </div>
        <ChartSwitch
          label={tr("显示趋势指标")}
          options={metrics}
          value={name}
          onChange={onSelectMetric ?? setSelected}
          className="max-w-full [&_button]:px-1.5 sm:[&_button]:px-2"
        />
      </CardHeader>
      <CardContent>
        {hasData ? (
          <ChartContainer
            className="performance-combined-chart"
            config={config}
            initialDimension={{ width: 640, height: 212 }}
            role="img"
            aria-label={tr("{0} {1} 趋势 · {2}", name, percentile.toUpperCase(), tr("面积图"))}
          >
            <ComposedChart
              accessibilityLayer
              data={chartData}
              margin={{ top: VALUE_AXIS_MARGIN_TOP, right: 0, bottom: 4, left: 0 }}
            >
              <defs>
                <linearGradient
                  id={gradientId}
                  gradientUnits="userSpaceOnUse"
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="85%"
                >
                  <stop offset="0%" stopColor={color} stopOpacity={0.3} />
                  <stop offset="100%" stopColor={color} stopOpacity={0.015} />
                </linearGradient>
                {showPrevious && (
                  <linearGradient id={gradientId + "-previous"} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--ds-text-muted)" stopOpacity={0.12} />
                    <stop offset="100%" stopColor="var(--ds-text-muted)" stopOpacity={0.01} />
                  </linearGradient>
                )}
              </defs>
              <CartesianGrid
                vertical={false}
                stroke="var(--ds-border-soft)"
                strokeDasharray="2 3"
              />
              <XAxis
                dataKey="label"
                minTickGap={20}
                interval="preserveStartEnd"
                {...timeAxis((value) => formatTrendDate(String(value), axisMode))}
              />
              <YAxis
                domain={[0, "auto"]}
                {...valueAxis({
                  unit: unit || "CLS",
                  format: (value) =>
                    key === "cls"
                      ? String(Number(value.toFixed(3)))
                      : Math.round(value).toLocaleString(formatLocale),
                })}
              />
              <ReferenceLine
                y={good}
                ifOverflow="extendDomain"
                stroke="var(--color-success)"
                strokeOpacity={0.65}
                strokeDasharray="3 4"
              />
              <ReferenceLine
                y={poor}
                ifOverflow="extendDomain"
                stroke="var(--color-error)"
                strokeOpacity={0.65}
                strokeDasharray="3 4"
              />
              <ChartTooltip
                cursor={{ stroke: "var(--ds-border)" }}
                content={({ active, payload }) => {
                  const label = payload?.[0]?.payload?.label;
                  const pair = aligned.find(({ current }) => current.bucket === label);
                  if (!active || !pair) return null;
                  const isPartial =
                    partial?.rows.find((row) => row.label === label)?.[key] === null &&
                    pair.current[key] != null;
                  return (
                    <div className="performance-chart-tooltip performance-combined-tooltip">
                      <strong>
                        {name} · {percentile.toUpperCase()}
                        {isPartial && " · " + tr("未满一个周期")}
                      </strong>
                      {[pair.current, ...(showPrevious ? [pair.previous] : [])].map(
                        (point, index) => (
                          <div key={index}>
                            <i style={{ background: index ? previousColor : color }} />
                            <span>
                              {index ? tr("上一周期") : tr("本周期")}{" "}
                              {point && formatTrendDate(point.bucket, true)}
                            </span>
                            <strong>{formatPerformanceMetric(point?.[key] ?? null, name)}</strong>
                            <small>
                              {(point?.raw[key]?.samples ?? 0).toLocaleString(formatLocale)}
                              {tr(" 样本")}
                            </small>
                          </div>
                        ),
                      )}
                    </div>
                  );
                }}
              />
              {showPrevious && (
                <Area
                  {...smoothCurve}
                  dataKey="previous"
                  fill={`url(#${gradientId}-previous)`}
                  fillOpacity={1}
                  stroke={previousColor}
                  strokeDasharray="5 4"
                  strokeWidth={1.5}
                  dot={dot("previous", previousColor)}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              )}
              <Area {...currentProps} />
              {partial?.edgeNote && (
                <Area
                  {...currentProps}
                  dataKey={partialKey}
                  dot={dot(partialKey)}
                  strokeDasharray="4 4"
                />
              )}
            </ComposedChart>
          </ChartContainer>
        ) : (
          <div className="performance-metric-trend-empty">{tr("当前显示的指标暂无趋势数据")}</div>
        )}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="performance-trend-thresholds flex flex-wrap gap-x-4 gap-y-1 text-xs text-base-content/70">
            <span>
              <span className="text-success">●</span> {tr("良好")}{" "}
              <span>
                ≤ {good}
                {unit}
              </span>
            </span>
            <span>
              <span className="text-warning">●</span> {tr("待优化")}{" "}
              <span>
                {good}–{poor}
                {unit}
              </span>
            </span>
            <span>
              <span className="text-error">●</span> {tr("较差")}{" "}
              <span>
                &gt; {poor}
                {unit}
              </span>
            </span>
          </div>
          <label className="flex items-center gap-2 text-xs text-base-content/70">
            <span
              className="w-5 border-t-2 border-dashed"
              style={{ borderColor: previousColor }}
              aria-hidden="true"
            />
            {hasPrevious ? tr("上一周期") : tr("上一周期无对比")}
            <Switch
              size="sm"
              checked={showPrevious}
              disabled={!hasPrevious}
              onCheckedChange={setCompare}
              aria-label={tr("上一周期")}
            />
          </label>
        </div>
      </CardContent>
    </Card>
  );
}
