import { tr } from "@/i18n/performance";
import { formatLocale } from "@/i18n";
import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { timeAxis, valueAxis, VALUE_AXIS_MARGIN_TOP } from "@/lib/charts/axes";
import { Badge } from "@/components/ui/badge";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerClose,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { CircleHelpIcon, XIcon } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import { cn } from "@/lib/utils";
import { changeTone, formatChange, periodChange } from "@/lib/charts/comparison";
import { smoothCurve } from "@/lib/charts/smoothCurve";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatPerformanceMetric,
  performancePercentiles,
  type PerformanceMetricName,
  type PerformanceMetricKey,
  type PerformancePercentile,
  type PerformanceResponse,
} from "@/lib/api/performance";
import {
  overallPerformanceScore,
  performanceRating,
  performanceThresholds,
  ratingBadge,
  ratingLabel,
  scoreRating,
} from "./score";
import { formatTrendDate, trendAxisFormat } from "./trendTime";
import { CombinedVitalTrend } from "./CombinedVitalTrend";
import { PerformanceScoreRing } from "./PerformanceScoreRing";
import { vitalSeries } from "./combinedTrend";

const metricDescriptions = {
  LCP: tr("主要内容加载"),
  INP: tr("交互响应"),
  CLS: tr("视觉稳定性"),
  FCP: tr("首次内容绘制"),
  TTFB: tr("首字节响应"),
};

export function PerformanceOverview({
  summary,
  previousSummary,
  previousTrend,
  trend,
  range,
  percentile,
}: {
  summary: PerformanceResponse["summary"];
  previousTrend?: PerformanceResponse["trend"];
  previousSummary?: PerformanceResponse["summary"];
  trend: PerformanceResponse["trend"];
  range?: { from?: string; to?: string; intervalSeconds?: number };
  percentile: PerformancePercentile;
}) {
  const scoring = overallPerformanceScore(summary);
  const [hoveredMetric, setHoveredMetric] = useState<PerformanceMetricName | null>(null);
  const [lockedMetric, setLockedMetric] = useState<PerformanceMetricName | null>(null);
  const activeMetric = hoveredMetric ?? lockedMetric;
  const toggleLocked = (metric: PerformanceMetricName) => {
    setLockedMetric((current) => {
      if (current === metric) {
        setHoveredMetric(null);
        return null;
      }
      return metric;
    });
  };
  return (
    <section className="performance-summary" aria-label={tr("性能指标概览")}>
      <div className="performance-overview-top mb-4">
        <PerformanceScoreCard
          summary={summary}
          scoring={scoring}
          previous={overallPerformanceScore(previousSummary)}
          activeMetric={activeMetric}
          lockedMetric={lockedMetric}
          onHoverMetric={setHoveredMetric}
          onToggleMetric={toggleLocked}
        />
        <CombinedVitalTrend
          trend={trend}
          range={range}
          percentile={percentile}
          previousTrend={previousTrend}
          highlightedMetric={activeMetric}
          onSelectMetric={setLockedMetric}
        />
      </div>
      <PerformanceVitalCards
        summary={summary}
        previousSummary={previousSummary}
        percentile={percentile}
        activeMetric={activeMetric}
        lockedMetric={lockedMetric}
        setHoveredMetric={setHoveredMetric}
        toggleLocked={toggleLocked}
      />
    </section>
  );
}

export function PerformanceVitalCards({
  summary,
  previousSummary,
  percentile,
  activeMetric,
  lockedMetric,
  setHoveredMetric,
  toggleLocked,
}: {
  summary: PerformanceResponse["summary"];
  previousSummary?: PerformanceResponse["summary"];
  percentile: PerformancePercentile;
  activeMetric: PerformanceMetricName | null;
  lockedMetric: PerformanceMetricName | null;
  setHoveredMetric?: (name: PerformanceMetricName | null) => void;
  toggleLocked: (name: PerformanceMetricName) => void;
}) {
  return (
    <div
      role="group"
      aria-label={tr("选择指标")}
      className="performance-vitals overflow-hidden rounded-box border border-base-300 bg-base-300"
    >
      {vitalSeries.map(({ key, name }) => {
        const metric = summary?.[key];
        const rating = performanceRating(metric?.sufficient ? metric.p75 : null, name);
        const previous = previousSummary?.[key];
        const value = metric?.samples ? (metric[percentile] ?? null) : null;
        const change =
          metric?.sufficient && previous?.sufficient
            ? periodChange(value, previous[percentile], false)
            : null;
        const tone = changeTone(change, false, "down");
        const seconds = name !== "CLS" && value !== null && value >= 1000;
        const display =
          value === null
            ? "—"
            : name === "CLS"
              ? value.toFixed(3)
              : seconds
                ? (value / 1000).toFixed(2)
                : Math.round(value);
        const isActive = activeMetric === name;
        const isLocked = lockedMetric === name;
        return (
          <button
            key={name}
            type="button"
            className={cn(
              "stat performance-vital-stat flex min-w-0 cursor-pointer flex-col gap-2 bg-base-100 p-4 text-left transition-colors hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary",
              isActive && "bg-base-200",
              isLocked && "ring-1 ring-inset ring-primary/40",
            )}
            data-rating={rating}
            data-vital-metric={name}
            data-active={isActive ? "" : undefined}
            data-locked={isLocked ? "" : undefined}
            aria-pressed={isLocked}
            onPointerEnter={() => setHoveredMetric?.(name)}
            onPointerLeave={() => setHoveredMetric?.(null)}
            onFocus={() => setHoveredMetric?.(name)}
            onBlur={() => setHoveredMetric?.(null)}
            onClick={() => toggleLocked(name)}
          >
            <div className="stat-title flex flex-wrap items-center justify-between gap-1">
              <span className="font-semibold text-base-content">
                {name}
                <span className="sr-only"> {percentile.toUpperCase()}</span>
              </span>
              {/* The rating always comes from P75, so name that whenever another percentile is shown. */}
              <span
                className={cn(
                  "badge badge-sm badge-soft",
                  metric?.sufficient ? ratingBadge[rating] : "badge-ghost",
                )}
                title={metric?.sufficient ? tr("按 P75 判定，不随分位数切换") : undefined}
              >
                {metric?.sufficient
                  ? `${percentile === "p75" ? "" : "P75 "}${ratingLabel(rating)}`
                  : (metric?.samples ?? 0) > 0
                    ? tr("样本不足")
                    : tr("暂无数据")}
              </span>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
              <span className="stat-value whitespace-nowrap text-2xl">
                {display}
                {value !== null && name !== "CLS" && (
                  <span className="ml-1 text-sm font-normal text-base-content/70">
                    {seconds ? "s" : "ms"}
                  </span>
                )}
              </span>
              {change !== null && (
                <span
                  className={cn(
                    "whitespace-nowrap text-xs font-medium",
                    tone === "positive" && "text-success",
                    tone === "negative" && "text-error",
                    tone === "neutral" && "text-base-content/60",
                  )}
                  title={tr(
                    "上一周期 {0}",
                    formatPerformanceMetric(previous?.[percentile] ?? null, name),
                  )}
                >
                  <span className="sr-only">{tr("较上一周期")} </span>
                  {tone === "neutral" ? (
                    tr("持平")
                  ) : (
                    <>
                      {change < 0 ? "↓ " : "↑ "}
                      {formatChange(Math.abs(change), false).replace(/^\+/, "")}
                    </>
                  )}
                </span>
              )}
            </div>
            <VitalThresholdBar name={name} value={value} />
            <div className="stat-desc flex flex-wrap items-baseline gap-x-1 text-xs text-base-content/65">
              <span>{metricDescriptions[name]}</span>
              <span className="whitespace-nowrap">
                · {(metric?.samples ?? 0).toLocaleString(formatLocale)}
                {tr(" 样本")}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function PerformanceMethodology({ summary }: { summary: PerformanceResponse["summary"] }) {
  const scoring = overallPerformanceScore(summary);
  return (
    <DrawerContent
      aria-describedby={undefined}
      className="data-[vaul-drawer-direction=right]:w-full data-[vaul-drawer-direction=right]:sm:max-w-lg"
    >
      <DrawerHeader className="flex-row items-center justify-between border-b border-base-300">
        <DrawerTitle>{tr("评分口径与分位数对比")}</DrawerTitle>
        <DrawerClose asChild>
          <button className="btn btn-sm btn-ghost btn-circle" type="button" aria-label={tr("关闭")}>
            <XIcon className="size-4" />
          </button>
        </DrawerClose>
      </DrawerHeader>
      <div className="min-h-0 overflow-y-auto p-5 text-sm leading-relaxed">
        <h3 className="font-semibold">{tr("性能评分")}</h3>
        <p className="mt-2 text-base-content/75">
          {tr(
            "各指标按 P75 评分，良好阈值对应 90 分，较差阈值对应 50 分。总分按以下权重加权计算。",
          )}
        </p>
        <div className="my-4 grid grid-cols-5 gap-1 rounded-box bg-base-200 p-3 text-center">
          {scoring.metrics.map(({ name, weight }) => (
            <div key={name}>
              <div className="text-xs text-base-content/70">{name}</div>
              <strong className="tabular-nums">{weight}%</strong>
            </div>
          ))}
        </div>
        <p className="text-base-content/75">
          {tr(
            "缺失指标不计入总分，其余权重按比例分配。指标不全或任一指标少于 75 个样本时，评分仅供参考。切换分位数不改变评分。",
          )}
        </p>
        <h3 className="mt-6 font-semibold">{tr("分位数对比")}</h3>
        <p className="my-2 text-base-content/75">
          {tr(
            "P50 看典型体验，P75 用于判定，P95 看长尾。以下数值来自当前筛选范围内保留的原始样本。",
          )}
        </p>
        <Table className="table-sm tabular-nums [&_td:not(:first-child)]:text-right [&_th:not(:first-child)]:text-right">
          <TableHeader>
            <TableRow>
              <TableHead>{tr("指标")}</TableHead>
              {performancePercentiles.map((p) => (
                <TableHead key={p}>{p.toUpperCase()}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {vitalSeries.map(({ key, name }) => (
              <TableRow key={name}>
                <TableCell>{name}</TableCell>
                {performancePercentiles.map((p) => (
                  <TableCell key={p}>
                    {formatPerformanceMetric(summary?.[key]?.[p] ?? null, name)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </DrawerContent>
  );
}

function PerformanceScoreCard({
  summary,
  previous,
  scoring,
  activeMetric,
  lockedMetric,
  onHoverMetric,
  onToggleMetric,
}: {
  summary: PerformanceResponse["summary"];
  previous: ReturnType<typeof overallPerformanceScore>;
  scoring: ReturnType<typeof overallPerformanceScore>;
  activeMetric: PerformanceMetricName | null;
  lockedMetric: PerformanceMetricName | null;
  onHoverMetric: (metric: PerformanceMetricName | null) => void;
  onToggleMetric: (metric: PerformanceMetricName) => void;
}) {
  const rating = scoreRating(scoring.score);
  const delta =
    scoring.complete && previous.complete && scoring.score !== null && previous.score !== null
      ? scoring.score - previous.score
      : null;
  const priorities = scoring.metrics
    .map(({ name, weight, score, sufficient }) => ({
      name,
      loss: sufficient && score !== null && score < 90 ? (100 - score) * weight : 0,
    }))
    .filter(({ loss }) => loss > 0)
    .sort((a, b) => b.loss - a.loss)
    .slice(0, 2);
  return (
    <Card className="performance-summary-score">
      <CardHeader>
        <div className="flex items-center gap-1">
          <CardTitle>{tr("性能评分")}</CardTitle>
          <Drawer direction="right">
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DrawerTrigger asChild>
                    <button
                      type="button"
                      aria-label={tr("评分说明")}
                      className="rounded-full p-1 text-base-content/60 hover:text-base-content"
                    >
                      <CircleHelpIcon className="size-4" aria-hidden="true" />
                    </button>
                  </DrawerTrigger>
                </TooltipTrigger>
                <TooltipContent className="block">
                  {tr("按权重合成 · 固定按 P75")}
                  <br />
                  {tr("环段长度 = 权重 · 颜色按得分 · 悬停或点击联动趋势")}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <PerformanceMethodology summary={summary} />
          </Drawer>
        </div>
        <Badge
          variant={
            scoring.score === null || !scoring.complete
              ? "ghost"
              : rating === "good"
                ? "success"
                : rating === "poor"
                  ? "destructive"
                  : "warning"
          }
        >
          {scoring.score === null
            ? tr("暂无数据")
            : scoring.complete
              ? ratingLabel(rating)
              : tr("参考评分")}
        </Badge>
      </CardHeader>
      <CardContent>
        <PerformanceScoreRing
          scoring={scoring}
          activeMetric={activeMetric}
          lockedMetric={lockedMetric}
          onHoverMetric={onHoverMetric}
          onToggleMetric={onToggleMetric}
        />
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-base-content/70">
          {scoring.complete && (
            <span>
              {delta === null ? (
                previous.available > 0 ? (
                  tr("上一周期样本不足")
                ) : (
                  tr("上一周期无对比")
                )
              ) : (
                <>
                  {tr("较上一周期")}{" "}
                  <strong
                    className={cn(
                      "tabular-nums",
                      delta > 0 && "text-success",
                      delta < 0 && "text-error",
                    )}
                  >
                    {delta === 0
                      ? tr("持平")
                      : tr("{0} 分", delta > 0 ? "+" + delta : String(delta))}
                  </strong>
                </>
              )}
            </span>
          )}
          {priorities.length > 0 && (
            <span>
              {tr("优先优化")}{" "}
              <strong className="text-base-content">
                {priorities.map(({ name }) => name).join(" / ")}
              </strong>
            </span>
          )}
        </div>
        {!scoring.complete ? (
          <p className="text-xs text-base-content/70">
            {scoring.available}/{scoring.metrics.length}
            {tr(" 项有数据 · 仅供参考")}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function thresholdText(value: number, name: PerformanceMetricName) {
  if (name === "CLS") return String(value);
  return value >= 1000 ? `${value / 1000}s` : `${value}ms`;
}

/**
 * Good, needs-improvement and poor bands on one track, with the selected percentile as a marker. The track
 * runs to 1.5× the poor threshold; slower values pin to its end.
 */
export function VitalThresholdBar({
  name,
  value,
}: {
  name: PerformanceMetricName;
  value: number | null;
}) {
  const { good, poor } = performanceThresholds[name];
  const max = poor * 1.5;
  const overflow = value !== null && value > max;
  const limits = `${tr("良好")} ≤ ${thresholdText(good, name)} · ${tr("较差")} > ${thresholdText(poor, name)}`;
  const overflowNote = overflow ? tr("当前值超出刻度上限（{0}）", thresholdText(max, name)) : "";
  return (
    <div className="my-1 w-full" title={overflowNote ? limits + " · " + overflowNote : limits}>
      <div className="performance-threshold">
        <span className="bg-success" style={{ width: `${(good / max) * 100}%` }} />
        <span className="bg-warning" style={{ width: `${((poor - good) / max) * 100}%` }} />
        <span className="flex-1 bg-error" />
        {value === null ? null : (
          <i
            className={overflow ? "bg-error" : "bg-base-content"}
            data-threshold-marker=""
            data-threshold-overflow={overflow ? "" : undefined}
            style={{ left: `${Math.min(99, (value / max) * 100).toFixed(1)}%` }}
          />
        )}
      </div>
      <span className="sr-only">
        {limits}
        {overflow && <span data-threshold-overflow-badge=""> {overflowNote}</span>}
      </span>
    </div>
  );
}

// The project dashboard also consumes this chart with its P75-only response.
type TrendMetric = { p75: number | null; samples: number } & Partial<
  Record<PerformancePercentile, number | null>
>;
export function VitalTrendChart({
  trend,
  metric,
  percentile = "p75",
}: {
  trend: readonly {
    bucket: string;
    lcp: TrendMetric;
    inp: TrendMetric;
    cls: TrendMetric;
    fcp?: TrendMetric;
    ttfb?: TrendMetric;
  }[];
  metric: PerformanceMetricName;
  percentile?: PerformancePercentile;
}) {
  const animate = useChartMotion();
  const key = metric.toLowerCase() as PerformanceMetricKey;
  const data = trend.map((point) => ({
    bucket: point.bucket,
    value: point[key]?.[percentile] ?? null,
    samples: point[key]?.samples ?? 0,
  }));
  if (!data.some((point) => point.value !== null))
    return <div className="performance-metric-trend-empty">{tr("当前范围暂无趋势数据")}</div>;
  const config = {
    value: { label: `${metric} ${percentile.toUpperCase()}`, color: "var(--ds-chart-1)" },
  } satisfies ChartConfig;
  const threshold = performanceThresholds[metric];
  return (
    <ChartContainer
      className="performance-metric-trend"
      config={config}
      initialDimension={{ width: 360, height: 176 }}
      role="img"
      aria-label={tr("{0} {1} 日期趋势", metric, percentile.toUpperCase())}
    >
      <LineChart
        accessibilityLayer
        data={data}
        margin={{ top: VALUE_AXIS_MARGIN_TOP, right: 0, bottom: 0, left: 0 }}
      >
        <CartesianGrid vertical={false} stroke="var(--ds-border-soft)" strokeDasharray="2 3" />
        <XAxis
          dataKey="bucket"
          minTickGap={32}
          {...timeAxis((value) =>
            formatTrendDate(String(value), trendAxisFormat(data.map((point) => point.bucket))),
          )}
        />
        <YAxis
          domain={[0, "auto"]}
          {...valueAxis({
            unit: metric === "CLS" ? undefined : "ms",
            format: (value) =>
              metric === "CLS" ? value.toFixed(2) : Math.round(value).toLocaleString(formatLocale),
          })}
        />
        {percentile === "p75" ? (
          <>
            <ReferenceLine
              y={threshold.good}
              stroke="var(--ds-success)"
              strokeDasharray="3 3"
              ifOverflow="extendDomain"
            />
            <ReferenceLine
              y={threshold.poor}
              stroke="var(--ds-danger)"
              strokeDasharray="3 3"
              ifOverflow="extendDomain"
            />
          </>
        ) : null}
        <ChartTooltip
          cursor={{ stroke: "var(--ds-border)" }}
          content={({ active, payload }) => {
            const point = payload?.[0]?.payload as (typeof data)[number] | undefined;
            if (!active || !point) return null;
            return (
              <div className="performance-chart-tooltip">
                <strong>{formatTrendDate(point.bucket, true)}</strong>
                <span>
                  {formatPerformanceMetric(point.value, metric)} · {percentile.toUpperCase()}
                </span>
                <span>{tr("{0} 个样本", point.samples.toLocaleString(formatLocale))}</span>
              </div>
            );
          }}
        />
        <Line
          {...smoothCurve}
          dataKey="value"
          stroke="var(--color-value)"
          strokeWidth={2}
          dot={data.length === 1}
          activeDot={{ r: 3 }}
          connectNulls={false}
          isAnimationActive={animate}
        />
      </LineChart>
    </ChartContainer>
  );
}
