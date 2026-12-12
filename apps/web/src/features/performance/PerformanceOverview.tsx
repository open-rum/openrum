import { tr } from "@/i18n/performance";
import { formatLocale } from "@/i18n";
import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { timeAxis, valueAxis, VALUE_AXIS_MARGIN_TOP } from "@/lib/charts/axes";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import { cn } from "@/lib/utils";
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
  performanceScore,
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
  trend,
  range,
  percentile,
}: {
  summary: PerformanceResponse["summary"];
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
      <div className="performance-overview-top">
        <PerformanceScoreCard
          scoring={scoring}
          activeMetric={activeMetric}
          lockedMetric={lockedMetric}
          onHoverMetric={setHoveredMetric}
          onToggleMetric={toggleLocked}
        />
        <CombinedVitalTrend
          trend={trend}
          range={range}
          percentile={percentile}
          highlightedMetric={activeMetric}
        />
      </div>
      {/* daisyUI stats: one bordered group, a stat per vital with its thresholds drawn as a bar. */}
      <div className="stats stats-vertical mt-4 w-full border border-base-300 bg-base-100 lg:stats-horizontal">
        {vitalSeries.map(({ key, name }) => {
          const metric = summary?.[key];
          const rating = performanceRating(metric?.sufficient ? metric.p75 : null, name);
          const score = metric && metric.samples > 0 ? performanceScore(metric.p75, name) : null;
          const value = metric?.[percentile] ?? null;
          const isActive = activeMetric === name;
          const isLocked = lockedMetric === name;
          const isDimmed = activeMetric !== null && activeMetric !== name;
          return (
            <button
              key={name}
              type="button"
              className={cn(
                "stat performance-vital-stat min-w-0 cursor-pointer gap-1 text-left transition-colors hover:bg-base-200/50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary",
                isActive && "bg-base-200/60",
                isLocked && "ring-1 ring-inset ring-primary/40",
                isDimmed && "opacity-75",
              )}
              data-rating={rating}
              data-vital-metric={name}
              data-active={isActive ? "" : undefined}
              data-locked={isLocked ? "" : undefined}
              aria-pressed={isLocked}
              onPointerEnter={() => setHoveredMetric(name)}
              onPointerLeave={() => setHoveredMetric(null)}
              onFocus={() => setHoveredMetric(name)}
              onBlur={() => setHoveredMetric(null)}
              onClick={() => toggleLocked(name)}
            >
              <div className="stat-title flex items-center justify-between gap-2">
                <span>
                  {name} · {percentile.toUpperCase()}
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
              <div className="stat-value text-2xl tabular-nums">
                {value === null ? "—" : name === "CLS" ? value.toFixed(3) : Math.round(value)}
                {value !== null && name !== "CLS" ? (
                  <span className="ml-1 text-sm font-normal text-base-content/70">ms</span>
                ) : null}
              </div>
              <VitalThresholdBar name={name} value={value} />
              <div className="stat-desc whitespace-normal">
                {metricDescriptions[name]} · {(metric?.samples ?? 0).toLocaleString(formatLocale)}
                {tr(" 样本")}
                {score === null ? "" : tr(" · P75 {0} 分", score)}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Collapsible scoring methodology and P50/P75/P95 summary placed below the routes table. */
export function PerformanceMethodologyNote({
  summary,
}: {
  summary: PerformanceResponse["summary"];
}) {
  const scoring = overallPerformanceScore(summary);
  return (
    <details className="collapse collapse-arrow border border-base-300 bg-base-100">
      <summary className="collapse-title text-sm font-medium">{tr("评分口径与分位数对比")}</summary>
      <div className="collapse-content text-xs leading-relaxed text-base-content/70">
        <div className="grid gap-4">
          <p>
            {tr(
              "P50 看典型体验，P75 用于体验判定，P95 看长尾。图表展示原始值：耗时共用左侧毫秒轴，CLS 使用右侧无单位轴； 两轴独立缩放，曲线高低不可跨轴比较。时间桶缺失不补零。 整体值按当前筛选下保留期内的原始样本计算，不是路由分位数的平均；更长时间范围可能缺少历史样本。",
            )}
          </p>
          <p>
            {tr(
              "性能评分沿用 OpenRUM 原有 0–100 分曲线：良好阈值为 90 分，较差阈值为 50 分，再分段线性变化。整体 P75 分别评分后按 Sentry 默认权重加权：",
            )}
            {scoring.metrics.map(({ name, weight }) => `${name} ${weight}%`).join(tr("、"))}
            {tr(
              "。 评分环按默认权重分段，每段的填色比例表示单项得分，颜色按得分区间显示（90 分以上绿色、50–89 分黄色、50 分以下红色）；悬停或聚焦一段可看它为总分贡献了多少分。 切换分位数或隐藏曲线不会改变评分。 缺失项保留灰色环段，不填零或满分；总分按可用项权重重新归一。五项不全或任一项少于 75 个样本时仅显示参考评分。仅权重参考 Sentry，不采用其对数正态评分模型。 此分数不是 Sentry 或 Lighthouse 分数，也不等于 CWV 达标结论；建议分别筛选电脑与手机查看。",
            )}
          </p>
          <Table>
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
      </div>
    </details>
  );
}

function PerformanceScoreCard({
  scoring,
  activeMetric,
  lockedMetric,
  onHoverMetric,
  onToggleMetric,
}: {
  scoring: ReturnType<typeof overallPerformanceScore>;
  activeMetric: PerformanceMetricName | null;
  lockedMetric: PerformanceMetricName | null;
  onHoverMetric: (metric: PerformanceMetricName | null) => void;
  onToggleMetric: (metric: PerformanceMetricName) => void;
}) {
  const rating = scoreRating(scoring.score);
  return (
    <Card className="performance-summary-score">
      <CardHeader>
        <div>
          <CardTitle>{tr("性能评分")}</CardTitle>
          <CardDescription>{tr("按权重合成 · 固定按 P75")}</CardDescription>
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
        <p className="performance-ring-legend text-base-content/70">
          {tr("环段长度 = 权重 · 颜色按得分 · 悬停或点击联动趋势")}
        </p>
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
 * Good, needs-improvement and poor bands on one track, with the P75 as a marker. The track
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
  return (
    <div className="mt-1" aria-hidden="true">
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
      <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[11px] text-base-content/70">
        <span>≤ {thresholdText(good, name)}</span>
        <span className="inline-flex items-center gap-1">
          <span>&gt; {thresholdText(poor, name)}</span>
          {overflow ? (
            <span
              className="badge badge-xs badge-soft badge-error font-sans"
              data-threshold-overflow-badge=""
              title={tr("当前值超出刻度上限（{0}）", thresholdText(max, name))}
            >
              {tr("超出 ")}
              {thresholdText(max, name)}
            </span>
          ) : null}
        </span>
      </div>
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
                <span>
                  {point.samples.toLocaleString(formatLocale)}
                  {tr(" 个样本")}
                </span>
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
