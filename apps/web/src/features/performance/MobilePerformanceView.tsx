import { NativeSelect } from "@/components/ui/native-select";
import { WeChatExperience } from "./WeChatExperience";
import { wechatVitals } from "./wechat";
import { locale, formatLocale } from "@/i18n";
import { useId, useMemo, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ActivityIcon, ExternalLinkIcon, SearchIcon } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";
import {
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
} from "@/components/layout/ConsolePage";
import { AsyncError } from "@/components/ui/AsyncState";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import {
  ChartCardSkeleton,
  KpiGridSkeleton,
  Skeleton,
  SkeletonGroup,
  TableCardSkeleton,
} from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ProjectPlatformIcon } from "@/features/projects/projectPlatforms";
import {
  formatMobileVital,
  getMobilePerformance,
  MOBILE_SCREEN_VITALS,
  MOBILE_VITALS,
  mobileMetricValue,
  mobileVitalRating,
  type MobileDistributionBucket,
  type MobileFacetRow,
  type MobileMetricValue,
  type MobilePerformanceResponse,
  type MobileRating,
  type MobileVitalDefinition,
  type MobileVitalGroup,
  type MobileVitalKey,
} from "@/lib/api/mobilePerformance";
import type { PerformancePercentile } from "@/lib/api/performance";
import type { Project } from "@/lib/api/projects";
import { timeAxis, VALUE_AXIS_MARGIN_TOP, valueAxis } from "@/lib/charts/axes";
import { changeTone, formatChange, periodChange } from "@/lib/charts/comparison";
import { smoothCurve } from "@/lib/charts/smoothCurve";
import { intervalLabel } from "@/lib/charts/timeSeries";
import { useBarRadiusTop } from "@/lib/charts/useBarRadius";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import { resolveSearchRange } from "@/lib/filters/timeRange";
import { useMinuteClock } from "@/lib/filters/useMinuteClock";
import { cn } from "@/lib/utils";
import {
  mobileBucketRating,
  mobileRatingShares,
  overallMobileScore,
  type MobileOverallScore,
} from "./mobileScore";
import { PercentileSelect } from "./PerformanceControls";
import { alignPrevious, denseDistribution, previousRange, quantileMarks } from "./routeDetailModel";
import { scoreRating, type PerformanceRating } from "./score";
import { formatTrendDate, trendAxisFormat } from "./trendTime";
import "./performance.css";

const RING_CENTER = 150;
const RING_RADIUS = 96;
const RING_GAP = 10;

const RATING_COLOR: Record<PerformanceRating, string> = {
  good: "var(--color-success)",
  "needs-improvement": "var(--color-warning)",
  poor: "var(--color-error)",
  unknown: "var(--color-base-300)",
};

const MOBILE_RATING_COLOR: Record<MobileRating, string> = {
  good: "var(--color-success)",
  "needs-improvement": "var(--color-warning)",
  poor: "var(--color-error)",
  none: "var(--color-base-300)",
};

const MOBILE_GROUPS: readonly {
  id: MobileVitalGroup;
  title: string;
  scopeTag: string;
}[] = [
  { id: "launch", title: "应用启动", scopeTag: "App 级" },
  { id: "screen", title: "页面呈现", scopeTag: "页面级" },
  { id: "frames", title: "渲染流畅度", scopeTag: "页面级" },
];

function subscribeLocation(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener("openrum:locationchange", notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener("openrum:locationchange", notify);
  };
}

function ratingBadgeClass(rating: MobileRating): string {
  switch (rating) {
    case "good":
      return "badge-success";
    case "needs-improvement":
      return "badge-warning";
    case "poor":
      return "badge-error";
    default:
      return "badge-ghost";
  }
}

function ratingBadgeVariant(
  rating: MobileRating,
): "success" | "warning" | "destructive" | "secondary" {
  switch (rating) {
    case "good":
      return "success";
    case "needs-improvement":
      return "warning";
    case "poor":
      return "destructive";
    default:
      return "secondary";
  }
}

function ratingDotClass(rating: MobileRating): string {
  switch (rating) {
    case "good":
      return "bg-success";
    case "needs-improvement":
      return "bg-warning";
    case "poor":
      return "bg-error";
    default:
      return "bg-base-300";
  }
}

function ratingText(rating: MobileRating): string {
  switch (rating) {
    case "good":
      return "良好";
    case "needs-improvement":
      return "待优化";
    case "poor":
      return "较差";
    default:
      return "无数据";
  }
}

function scoreRatingText(rating: PerformanceRating): string {
  switch (rating) {
    case "good":
      return "良好";
    case "needs-improvement":
      return "待优化";
    case "poor":
      return "较差";
    default:
      return "暂无数据";
  }
}

function formatSampleTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function formatShortDate(iso?: string): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toLocaleDateString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
  });
}

function ringPoint(distance: number, angle: number) {
  const radians = (angle * Math.PI) / 180;
  return {
    x: Number((RING_CENTER + Math.cos(radians) * distance).toFixed(2)),
    y: Number((RING_CENTER + Math.sin(radians) * distance).toFixed(2)),
  };
}

function MobileScoreRing({
  scoring,
  startupLabel,
  activeMetric,
  selectedMetric,
  onHoverMetric,
  onSelectMetric,
}: {
  scoring: MobileOverallScore;
  startupLabel: string;
  activeMetric: MobileVitalKey | null;
  selectedMetric: MobileVitalKey;
  onHoverMetric: (key: MobileVitalKey | null) => void;
  onSelectMetric: (key: MobileVitalKey) => void;
}) {
  const descriptionId = useId();
  const animate = useChartMotion();
  const availableWeight = scoring.metrics.reduce(
    (sum, item) => sum + (item.score === null ? 0 : item.weight),
    0,
  );
  const sectors = scoring.metrics.map((metric, index) => {
    const before = scoring.metrics.slice(0, index).reduce((sum, item) => sum + item.weight, 0);
    const angle = -90 + (before / 100) * 360;
    const sweep = (metric.weight / 100) * 360;
    const start = ringPoint(RING_RADIUS, angle + RING_GAP / 2);
    const end = ringPoint(RING_RADIUS, angle + sweep - RING_GAP / 2);
    const middle = ((angle + sweep / 2) * Math.PI) / 180;
    const cos = Math.cos(middle);
    const sin = Math.sin(middle);
    return {
      ...metric,
      label: metric.key === "appStartCold" ? startupLabel : metric.label,
      color: RATING_COLOR[scoreRating(metric.score)],
      contribution:
        metric.score === null || !availableWeight
          ? null
          : Math.round((metric.score * metric.weight) / availableWeight),
      path: `M ${start.x} ${start.y} A ${RING_RADIUS} ${RING_RADIUS} 0 ${sweep - RING_GAP > 180 ? 1 : 0} 1 ${end.x} ${end.y}`,
      x: Number((RING_CENTER + cos * (RING_RADIUS + 24)).toFixed(2)),
      y: Number((RING_CENTER + sin * (RING_RADIUS + 24)).toFixed(2)),
      anchor: (Math.abs(cos) < 0.25 ? "middle" : cos > 0 ? "start" : "end") as
        "middle" | "start" | "end",
    };
  });
  const focused = sectors.find((sector) => sector.key === activeMetric);
  const totalColor = RATING_COLOR[scoreRating(scoring.score)];

  return (
    <svg
      className="performance-score-ring"
      viewBox="-36 10 372 280"
      role="img"
      aria-label={`移动端性能评分 ${scoring.score ?? "暂无数据"} / 100`}
      aria-describedby={descriptionId}
      data-animate={animate}
      data-active={focused?.key ?? undefined}
    >
      <desc id={descriptionId}>
        环段长度表示权重，填色比例表示单项得分，按{startupLabel} 30%、TTID 25%、慢帧率 25%、冻结帧率
        20% 加权计算。
      </desc>
      <circle
        className="performance-ring-disc"
        cx={RING_CENTER}
        cy={RING_CENTER}
        r={RING_RADIUS - 14}
        fill={focused ? focused.color : totalColor}
      />
      {sectors.map((sector) => (
        <g
          key={sector.key}
          className="performance-ring-sector"
          data-active={activeMetric === sector.key ? "" : undefined}
          data-locked={selectedMetric === sector.key ? "" : undefined}
          role="button"
          aria-pressed={selectedMetric === sector.key}
          tabIndex={0}
          aria-label={`${sector.label} · 权重 ${sector.weight}% · ${
            sector.score === null ? "暂无数据" : `${sector.score} 分`
          }`}
          onPointerEnter={() => onHoverMetric(sector.key)}
          onPointerLeave={() => onHoverMetric(null)}
          onFocus={() => onHoverMetric(sector.key)}
          onBlur={() => onHoverMetric(null)}
          onClick={() => onSelectMetric(sector.key)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onSelectMetric(sector.key);
            }
          }}
        >
          <path className="performance-ring-hit" d={sector.path} />
          <path className="performance-ring-track" d={sector.path} stroke={sector.color} />
          {sector.score !== null && (
            <path
              key={sector.score}
              className="performance-ring-score"
              d={sector.path}
              pathLength={100}
              stroke={sector.color}
              strokeDasharray={`${sector.score} 100`}
            />
          )}
          <text
            className="performance-ring-name"
            x={sector.x}
            y={sector.y}
            textAnchor={sector.anchor}
            dominantBaseline="central"
          >
            {sector.label}
          </text>
        </g>
      ))}
      {focused ? (
        <>
          <text
            className="performance-ring-contribution"
            x={RING_CENTER}
            y={RING_CENTER - 8}
            textAnchor="middle"
            dominantBaseline="central"
            fill={focused.color}
          >
            {focused.contribution === null ? "—" : `+${focused.contribution}`}
          </text>
          <text
            className="performance-ring-caption"
            x={RING_CENTER}
            y={RING_CENTER + 26}
            textAnchor="middle"
          >
            {focused.label} · {focused.score === null ? "暂无数据" : `${focused.score} 分`} · 权重{" "}
            {focused.weight}%
          </text>
        </>
      ) : (
        <text
          className="performance-ring-total"
          x={RING_CENTER}
          y={RING_CENTER}
          textAnchor="middle"
          dominantBaseline="central"
          fill={scoring.score === null ? "currentColor" : totalColor}
        >
          {scoring.score ?? "—"}
        </text>
      )}
    </svg>
  );
}

function buildFullTrendGrid(
  trend: MobilePerformanceResponse["trend"],
  fromIso: string,
  toIso: string,
  intervalSeconds: number,
  metricKey: MobileVitalKey,
) {
  const step = intervalSeconds * 1000;
  const start = Math.floor(Date.parse(fromIso) / step) * step;
  const end = Date.parse(toIso);
  if (!step || !Number.isFinite(start) || !Number.isFinite(end) || (end - start) / step > 1000) {
    return trend.map((point) => ({ bucket: point.bucket, metric: point[metricKey] }));
  }
  const byTime = new Map(trend.map((point) => [Date.parse(point.bucket), point[metricKey]]));
  const grid: { bucket: string; metric?: MobileMetricValue }[] = [];
  for (let at = start; at < end; at += step) {
    grid.push({ bucket: new Date(at).toISOString(), metric: byTime.get(at) });
  }
  return grid;
}

function MobileTrendCard({
  data,
  previousData,
  def,
  percentile,
  durationMs,
  className,
}: {
  data: MobilePerformanceResponse;
  previousData?: MobilePerformanceResponse;
  def: MobileVitalDefinition;
  percentile: PerformancePercentile;
  durationMs: number;
  className?: string;
}) {
  const [compare, setCompare] = useState(true);
  const animate = useChartMotion();
  const gradient = useId();

  const currentGrid = useMemo(
    () => buildFullTrendGrid(data.trend, data.from, data.to, data.intervalSeconds, def.key),
    [data.trend, data.from, data.to, data.intervalSeconds, def.key],
  );
  const previousPoints = useMemo(
    () =>
      previousData?.trend.map((point) => ({
        bucket: point.bucket,
        metric: point[def.key],
      })),
    [previousData?.trend, def.key],
  );
  const hasPrevious = Boolean(
    previousPoints?.some((point) => mobileMetricValue(point.metric, percentile) !== null),
  );

  const chartRows = useMemo(
    () =>
      alignPrevious(
        currentGrid,
        compare && hasPrevious ? previousPoints : undefined,
        durationMs,
      ).map((pair) => ({
        bucket: pair.current.bucket,
        value: mobileMetricValue(pair.current.metric, percentile),
        samples: pair.current.metric?.samples ?? 0,
        previous: mobileMetricValue(pair.previous?.metric, percentile),
      })),
    [currentGrid, previousPoints, compare, hasPrevious, durationMs, percentile],
  );

  const axisMode = trendAxisFormat(chartRows.map((row) => row.bucket));
  const chartConfig = {
    value: { label: `本周期 ${percentile.toUpperCase()}`, color: "var(--color-primary)" },
    previous: { label: "上一周期", color: "var(--color-base-content)" },
  } satisfies ChartConfig;

  const hasCurrentData = chartRows.some((row) => row.value !== null);

  return (
    <Card className={cn("flex flex-col", className)}>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">
              {def.label}趋势（{percentile.toUpperCase()}）
            </CardTitle>
            <p className="mt-0.5 text-xs text-base-content/70">
              良好 ≤ {def.good}
              {def.unit} · 较差 &gt; {def.poor}
              {def.unit} · 自动 {intervalLabel(data.intervalSeconds)}
            </p>
          </div>
          {hasPrevious && (
            <label className="flex items-center gap-2 text-xs text-base-content/70">
              <span
                className="w-5 border-t-2 border-dashed border-base-content/40"
                aria-hidden="true"
              />
              上一周期
              <Switch
                size="sm"
                checked={compare}
                onCheckedChange={setCompare}
                aria-label="显示上一周期对比"
              />
            </label>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col justify-end pt-2">
        {!hasCurrentData ? (
          <div className="flex h-56 items-center justify-center text-sm text-base-content/60">
            当前范围暂无趋势数据
          </div>
        ) : (
          <ChartContainer
            className="h-56 w-full aspect-auto"
            config={chartConfig}
            initialDimension={{ width: 420, height: 224 }}
            role="img"
            aria-label={`${def.label} ${percentile.toUpperCase()} 趋势`}
          >
            <AreaChart
              accessibilityLayer
              data={chartRows}
              margin={{ top: VALUE_AXIS_MARGIN_TOP, right: 8, bottom: 0, left: 0 }}
            >
              <defs>
                <linearGradient
                  id={`${gradient}-value`}
                  gradientUnits="userSpaceOnUse"
                  x1="0"
                  x2="0"
                  y1="0"
                  y2="85%"
                >
                  <stop offset="0%" stopColor="var(--color-primary)" stopOpacity={0.25} />
                  <stop offset="100%" stopColor="var(--color-primary)" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid
                vertical={false}
                stroke="var(--ds-border-soft)"
                strokeDasharray="2 3"
              />
              <XAxis
                dataKey="bucket"
                minTickGap={32}
                {...timeAxis((value) => formatTrendDate(String(value), axisMode))}
              />
              <YAxis
                domain={[0, "auto"]}
                {...valueAxis({
                  unit: def.unit,
                  format: (v) => (def.unit === "%" ? v.toFixed(1) : String(Math.round(v))),
                })}
              />
              {percentile === "p75" && (
                <>
                  <ReferenceLine
                    y={def.good}
                    stroke="var(--color-success)"
                    strokeDasharray="3 3"
                    strokeOpacity={0.7}
                  />
                  <ReferenceLine
                    y={def.poor}
                    stroke="var(--color-error)"
                    strokeDasharray="3 3"
                    strokeOpacity={0.6}
                  />
                </>
              )}
              <ChartTooltip
                cursor={{ stroke: "var(--ds-border)" }}
                content={({ active, payload }) => {
                  const point = payload?.[0]?.payload as (typeof chartRows)[number] | undefined;
                  if (!active || !point) return null;
                  return (
                    <div className="performance-chart-tooltip">
                      <strong>{formatTrendDate(point.bucket, true)}</strong>
                      <span>
                        本周期 {formatMobileVital(def.unit, point.value)} ·{" "}
                        {point.samples.toLocaleString("zh-CN")} 样本
                      </span>
                      {compare && hasPrevious && (
                        <span>上一周期 {formatMobileVital(def.unit, point.previous)}</span>
                      )}
                    </div>
                  );
                }}
              />
              {compare && hasPrevious && (
                <Area
                  {...smoothCurve}
                  dataKey="previous"
                  fill="none"
                  stroke="var(--color-base-content)"
                  strokeOpacity={0.4}
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  dot={false}
                  activeDot={false}
                  connectNulls={false}
                  isAnimationActive={animate}
                />
              )}
              <Area
                {...smoothCurve}
                dataKey="value"
                fill={`url(#${gradient}-value)`}
                fillOpacity={1}
                stroke="var(--color-primary)"
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 3.5 }}
                connectNulls={false}
                isAnimationActive={animate}
              />
            </AreaChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}

function MobileDistributionCard({
  distribution,
  metric,
  def,
}: {
  distribution: MobileDistributionBucket[];
  metric?: MobileMetricValue;
  def: MobileVitalDefinition;
}) {
  const barRadius = useBarRadiusTop();
  const animate = useChartMotion();
  const shares = mobileRatingShares(distribution, def);
  const dense = denseDistribution(distribution);
  const marks = quantileMarks(dense, [
    { label: "P50", value: metric?.p50 },
    { label: "P75", value: metric?.p75 },
    { label: "P95", value: metric?.p95 },
  ]);
  const positions = marks.map(
    (mark) => dense.findIndex((bucket) => bucket.from === mark.from) / Math.max(1, dense.length),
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
  const rows = dense.map((bucket) => ({
    ...bucket,
    rating: mobileBucketRating(bucket, def),
    label: bucket.overflow
      ? `≥ ${formatMobileVital(def.unit, bucket.from)}`
      : `${formatMobileVital(def.unit, bucket.from)} – ${formatMobileVital(def.unit, bucket.to)}`,
  }));
  const formatShare = (value: number) =>
    `${shares?.approximate ? "约 " : ""}${Math.round(value * 100)}%`;

  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">样本分布</CardTitle>
          {shares && (
            <span className="text-xs text-base-content/70 tabular-nums">
              {shares.total.toLocaleString("zh-CN")} 个样本
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3 pt-2">
        {shares && (
          <div className="grid gap-2">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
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
                    style={{ backgroundColor: MOBILE_RATING_COLOR[rating] }}
                  />
                  {ratingText(rating)}{" "}
                  <strong className="text-sm font-semibold">{formatShare(share)}</strong>
                </span>
              ))}
            </div>
            <div className="flex h-1.5 overflow-hidden rounded-full bg-base-200" aria-hidden="true">
              <span className="bg-success" style={{ width: `${shares.good * 100}%` }} />
              <span className="bg-warning" style={{ width: `${shares.needsImprovement * 100}%` }} />
              <span className="bg-error" style={{ width: `${shares.poor * 100}%` }} />
            </div>
          </div>
        )}
        {rows.length > 0 ? (
          <div className="mt-auto">
            <ChartContainer
              className="h-52 w-full aspect-auto"
              config={{ samples: { label: "样本数", color: "var(--color-base-content)" } }}
              initialDimension={{ width: 380, height: 208 }}
              role="img"
              aria-label={`${def.label} 样本分布`}
            >
              <BarChart
                accessibilityLayer
                data={rows}
                margin={{
                  top: 24 + Math.max(0, ...levels) * 14,
                  right: 8,
                  left: 0,
                  bottom: 0,
                }}
              >
                <CartesianGrid vertical={false} stroke="var(--ds-border-soft)" />
                <XAxis
                  dataKey="from"
                  minTickGap={30}
                  {...timeAxis((value) => {
                    const bucket = rows.find((item) => item.from === value);
                    return `${bucket?.overflow ? "≥ " : ""}${formatMobileVital(def.unit, Number(value))}`;
                  })}
                />
                <YAxis allowDecimals={false} {...valueAxis({ unit: "个样本" })} />
                <ChartTooltip
                  cursor={{ fill: "var(--color-base-200)" }}
                  content={({ active, payload }) => {
                    const point = payload?.[0]?.payload as (typeof rows)[number] | undefined;
                    return active && point ? (
                      <div className="performance-chart-tooltip">
                        <strong>{point.label}</strong>
                        <span>
                          {point.samples.toLocaleString("zh-CN")} 个样本 ·{" "}
                          {ratingText(point.rating)}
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
                  {rows.map((bucket) => (
                    <Cell
                      key={bucket.from}
                      fill={MOBILE_RATING_COLOR[bucket.rating]}
                      fillOpacity={0.85}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ChartContainer>
          </div>
        ) : (
          <div className="flex h-52 items-center justify-center text-xs text-base-content/60">
            当前范围暂无原始分布样本
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function VitalMetricButton({
  def,
  metric,
  previousMetric,
  percentile,
  isSelected,
  onSelect,
  onHover,
}: {
  def: MobileVitalDefinition;
  metric: MobileMetricValue;
  previousMetric?: MobileMetricValue;
  percentile: PerformancePercentile;
  isSelected: boolean;
  onSelect: () => void;
  onHover?: (hovering: boolean) => void;
}) {
  const value = mobileMetricValue(metric, percentile);
  const p75Value = mobileMetricValue(metric, "p75");
  const rating = mobileVitalRating(def, p75Value);
  const prevValue = mobileMetricValue(previousMetric, percentile);
  const change =
    value !== null && prevValue !== null ? periodChange(value, prevValue, false) : null;
  const tone = changeTone(change, false, "down");

  return (
    <button
      type="button"
      onClick={onSelect}
      onPointerEnter={() => onHover?.(true)}
      onPointerLeave={() => onHover?.(false)}
      aria-pressed={isSelected}
      className={cn(
        "flex min-w-0 flex-col gap-2 bg-base-100 p-4 text-left transition-colors cursor-pointer hover:bg-base-200/70 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary",
        isSelected && "bg-base-200/60 ring-1 ring-inset ring-primary/40",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-medium text-base-content">{def.shortLabel}</span>
        <span className={cn("badge badge-sm badge-soft shrink-0", ratingBadgeClass(rating))}>
          {ratingText(rating)}
        </span>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
        <span className="text-2xl font-semibold text-base-content whitespace-nowrap">
          {formatMobileVital(def.unit, value)}
        </span>
        {change !== null && (
          <span
            className={cn(
              "text-xs font-medium whitespace-nowrap",
              tone === "positive" && "text-success",
              tone === "negative" && "text-error",
              tone === "neutral" && "text-base-content/60",
            )}
            title="较上一周期变化"
          >
            {formatChange(change, false)}
          </span>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 text-xs text-base-content/65">
        <span className="truncate" title={def.description}>
          {def.description}
        </span>
        <span className="shrink-0 tabular-nums">{metric.samples.toLocaleString("zh-CN")} 样本</span>
      </div>
    </button>
  );
}

function BreakdownCard({
  title,
  rows,
  def,
  percentile,
  showFirstSeen,
}: {
  title: string;
  rows: MobileFacetRow[];
  def: MobileVitalDefinition;
  percentile: PerformancePercentile;
  showFirstSeen?: boolean;
}) {
  return (
    <section className="card card-border bg-base-100">
      <div className="card-body p-5 gap-3">
        <h3 className="text-sm font-semibold text-base-content">{title}</h3>
        {rows.length === 0 ? (
          <p className="text-xs text-base-content/70">暂无数据</p>
        ) : (
          <div className="space-y-2">
            {rows.map((row) => {
              const value = mobileMetricValue(row.metric, percentile);
              const rating = mobileVitalRating(def, value);
              const firstSeenDate = showFirstSeen ? formatShortDate(row.firstSeen) : null;
              return (
                <div
                  key={row.value}
                  className="flex items-center justify-between gap-3 text-xs py-1 border-b border-base-200/70 last:border-b-0"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="font-mono truncate text-base-content">{row.value}</span>
                    {firstSeenDate && (
                      <span className="shrink-0 text-[11px] text-base-content/50">
                        首见 {firstSeenDate}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-base-content/70 tabular-nums">
                      {row.metric.samples.toLocaleString("zh-CN")} 样本
                    </span>
                    <Badge variant={ratingBadgeVariant(rating)}>
                      {formatMobileVital(def.unit, value)}
                    </Badge>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

const zh = locale === "zh";
const rnVitals = MOBILE_VITALS.filter((def) => def.key !== "appStartWarm").map((def) => {
  switch (def.key) {
    case "appStartCold":
      return {
        ...def,
        label: zh ? "JS 启动" : "JS startup",
        shortLabel: zh ? "JS 启动" : "JS startup",
        description: zh ? "SDK 模块加载至首次记录页面" : "SDK load to first screen event",
      };
    case "ttid":
      return {
        ...def,
        description: zh ? "记录页面至下次 JS 帧回调" : "Screen event to next JS frame callback",
      };
    case "ttfd":
      return {
        ...def,
        description: zh ? "记录页面至手动标记可交互" : "Screen event to manual interactive mark",
      };
    case "slowFrameRate":
      return {
        ...def,
        description: zh ? "JS 帧间隔超过 16.7 ms 的比例" : "JS frame intervals above 16.7 ms",
      };
    case "frozenFrameRate":
      return {
        ...def,
        description: zh ? "JS 帧间隔超过 700 ms 的比例" : "JS frame intervals above 700 ms",
      };
    default:
      return def;
  }
});
const wxScreens = wechatVitals.filter((d) => d.scope === "screen");
const rnScreens = rnVitals.filter((def) => def.scope === "screen");

function NativeBuildHealth({
  rows,
}: {
  rows: NonNullable<MobilePerformanceResponse["nativeBuilds"]>;
}) {
  function rate(total: number, crashed: number) {
    if (!total || crashed > total) return "—";
    return (
      <>
        {((100 * (total - crashed)) / total).toFixed(2)}%{" "}
        <span className="text-xs text-base-content/70">
          ({(total - crashed).toLocaleString(formatLocale)}/{total.toLocaleString(formatLocale)})
        </span>
      </>
    );
  }
  return (
    <section className="card card-border bg-base-100">
      <div className="card-body gap-4">
        <div>
          <h2 className="text-base font-semibold">
            {zh ? "原生崩溃率分析" : "Native crash-free rates"}
          </h2>
          <p className="mt-1 text-xs text-base-content/70">
            {zh
              ? "按原生监控会话数展示前 10 个构建。分母为所选时段开始监控的会话及其去重匿名用户。仅统计原生崩溃，补报可能延迟到下次启动。"
              : "Top 10 builds by monitored sessions. Counts include sessions that started native monitoring in this window and their distinct anonymous users. Native crashes may arrive on the next launch."}
          </p>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{zh ? "系统" : "OS"}</TableHead>
                <TableHead>{zh ? "应用版本" : "Release"}</TableHead>
                <TableHead>{zh ? "构建号" : "Build"}</TableHead>
                <TableHead className="text-right">
                  {zh ? "无原生崩溃用户占比" : "Crash-free users"}
                </TableHead>
                <TableHead className="text-right">
                  {zh ? "无原生崩溃会话占比" : "Crash-free sessions"}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={JSON.stringify([row.os, row.release, row.dist])}>
                  <TableCell>{row.os || "—"}</TableCell>
                  <TableCell>{row.release || "—"}</TableCell>
                  <TableCell>{row.dist || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {rate(row.users, row.crashedUsers)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {rate(row.sessions, row.crashedSessions)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </section>
  );
}

function ReleaseHealth({
  rows,
  percentile,
  nativeJS,
  wxmp,
}: {
  rows: NonNullable<MobilePerformanceResponse["releases"]>;
  percentile: PerformancePercentile;
  nativeJS: boolean;
  wxmp: boolean;
}) {
  const metrics = wxmp
    ? wechatVitals
    : (nativeJS ? rnVitals : MOBILE_VITALS).filter((def) =>
        ["appStartCold", "ttid", "slowFrameRate", "frozenFrameRate"].includes(def.key),
      );
  return (
    <section className="card card-border bg-base-100">
      <div className="card-body gap-4">
        <div>
          <h2 className="text-base font-semibold">{zh ? "版本健康度" : "Release health"}</h2>
          <p className="mt-1 text-xs text-base-content/70">
            {zh
              ? "按页面浏览量展示前 10 个版本。错误会话指记录过错误的会话，包含已处理异常。"
              : "Top 10 releases by screen views. Sessions with errors include handled exceptions."}
          </p>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{zh ? "应用版本" : "Release"}</TableHead>
                <TableHead className="text-right">{zh ? "访客" : "Visitors"}</TableHead>
                <TableHead className="text-right">{zh ? "会话" : "Sessions"}</TableHead>
                <TableHead className="text-right">
                  {zh ? "错误会话占比" : "Sessions with errors"}
                </TableHead>
                {metrics.map((def) => (
                  <TableHead key={def.key} className="text-right">
                    {zh
                      ? def.shortLabel
                      : def.key === "appStartCold" && nativeJS
                        ? "JS startup"
                        : def.code}{" "}
                    · {percentile.toUpperCase()}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.release}>
                  <TableCell className="font-mono">{row.release}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.visitors?.toLocaleString(formatLocale) ?? "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.sessions?.toLocaleString(formatLocale) ?? "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.sessions && row.errorSessions !== undefined ? (
                      <>
                        {((100 * row.errorSessions) / row.sessions).toFixed(2)}%{" "}
                        <span className="text-xs text-base-content/70">
                          ({row.errorSessions.toLocaleString(formatLocale)})
                        </span>
                      </>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  {metrics.map((def) => {
                    const metric = row.metrics[def.key];
                    const value = mobileMetricValue(metric, percentile);
                    return (
                      <TableCell key={def.key} className="text-right tabular-nums">
                        {value === null ? (
                          "—"
                        ) : (
                          <Badge
                            variant={
                              metric.sufficient
                                ? ratingBadgeVariant(mobileVitalRating(def, value))
                                : "secondary"
                            }
                          >
                            {formatMobileVital(def.unit, value)}
                            {metric.sufficient ? "" : " *"}
                          </Badge>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="text-xs text-base-content/70">
          {zh
            ? "访客与错误按重叠会话统计，归入会话最后使用的版本。* 表示样本较少，— 表示暂无数据。"
            : "Visitors and errors use overlapping sessions grouped by last release. * indicates limited samples. — indicates missing data."}
        </p>
      </div>
    </section>
  );
}

export function MobilePerformanceView({ project }: { project: Project }) {
  const search = useSyncExternalStore(
    subscribeLocation,
    () => window.location.search,
    () => "",
  );
  const minute = useMinuteClock(5);
  // Keep a rolling window aligned with the global status bar.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh on five-minute tick
  const now = useMemo(() => new Date(), [minute]);

  const { from, to, environment, activeRoute } = useMemo(() => {
    const params = new URLSearchParams(search);
    const resolved = resolveSearchRange(params, now, { requireOffset: true });
    return {
      from: resolved.from,
      to: resolved.to,
      environment: params.get("environment")?.trim() || undefined,
      activeRoute: params.get("route")?.trim() || undefined,
    };
  }, [search, now]);

  const [percentile, setPercentile] = useState<PerformancePercentile>("p75");
  const [overviewMetric, setOverviewMetric] = useState<MobileVitalKey>("appStartCold");
  const [detailMetric, setDetailMetric] = useState<MobileVitalKey>("ttid");
  const [hoveredScoreMetric, setHoveredScoreMetric] = useState<MobileVitalKey | null>(null);
  const [routeSearch, setRouteSearch] = useState("");

  const rn = project.sdkPlatform === "react-native";
  const wxmp = project.sdkPlatform === "wechat-miniprogram";
  const definitions = wxmp ? wechatVitals : rn ? rnVitals : MOBILE_VITALS;
  const screenVitals = wxmp ? wxScreens : rn ? rnScreens : MOBILE_SCREEN_VITALS;
  const requestedMetric = activeRoute ? detailMetric : overviewMetric;
  const selectedMetric = definitions.some((d) => d.key === requestedMetric)
    ? requestedMetric
    : activeRoute
      ? "ttid"
      : "appStartCold";
  const setSelectedMetric = (next: MobileVitalKey) => {
    if (activeRoute) setDetailMetric(next);
    else setOverviewMetric(next);
  };
  const activeDef = definitions.find((v) => v.key === selectedMetric) ?? definitions[0];

  const durationMs = to.getTime() - from.getTime();
  const prevWindow = useMemo(() => previousRange(from, to), [from, to]);

  const searchParams = useMemo(() => new URLSearchParams(search), [search]);
  const allowedOS = useMemo(
    () =>
      wxmp
        ? (["iOS", "Android", "HarmonyOS", "macOS", "Windows"] as const)
        : (["iOS", "Android"] as const),
    [wxmp],
  );
  const selectedOS = useMemo(() => {
    const raw = searchParams.get("os")?.trim() ?? "";
    return (allowedOS as readonly string[]).includes(raw) ? raw : "";
  }, [searchParams, allowedOS]);

  const setOSInUrl = (nextOS: string) => {
    const params = new URLSearchParams(window.location.search);
    if (nextOS) {
      params.set("os", nextOS);
    } else {
      params.delete("os");
    }
    const qs = params.toString();
    const target = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
    window.history.pushState(null, "", target);
    window.dispatchEvent(new Event("openrum:locationchange"));
  };

  const setRouteInUrl = (nextRoute?: string) => {
    const params = new URLSearchParams(window.location.search);
    if (nextRoute) {
      params.set("route", nextRoute);
      setDetailMetric("ttid");
    } else {
      params.delete("route");
    }
    const qs = params.toString();
    const target = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
    window.history.pushState(null, "", target);
    window.dispatchEvent(new Event("openrum:locationchange"));
  };

  const query = useQuery({
    queryKey: [
      "mobile-performance",
      project.id,
      from.toISOString(),
      to.toISOString(),
      environment ?? "",
      selectedOS,
      activeRoute ?? "",
      activeRoute ? activeDef.code : "",
    ],
    queryFn: ({ signal }) =>
      getMobilePerformance(
        {
          projectId: project.id,
          from,
          to,
          environment,
          os: selectedOS || undefined,
          route: activeRoute,
          metric: activeRoute ? activeDef.code : undefined,
        },
        signal,
      ),
  });

  const previousQuery = useQuery({
    queryKey: [
      "mobile-performance-comparison",
      project.id,
      prevWindow.from.toISOString(),
      prevWindow.to.toISOString(),
      environment ?? "",
      selectedOS,
      activeRoute ?? "",
      activeRoute ? activeDef.code : "",
    ],
    enabled: Boolean(query.data),
    queryFn: ({ signal }) =>
      getMobilePerformance(
        {
          projectId: project.id,
          from: prevWindow.from,
          to: prevWindow.to,
          view: "comparison",
          environment,
          os: selectedOS || undefined,
          route: activeRoute,
          metric: activeRoute ? activeDef.code : undefined,
        },
        signal,
      ),
  });

  const scoring = useMemo(() => overallMobileScore(query.data?.summary), [query.data?.summary]);
  const previousScoring = useMemo(
    () => overallMobileScore(previousQuery.data?.summary),
    [previousQuery.data?.summary],
  );
  const scoreDelta =
    scoring.score !== null && previousScoring.score !== null
      ? scoring.score - previousScoring.score
      : null;

  const filteredRoutes = useMemo(() => {
    const routes = query.data?.routes ?? [];
    const needle = routeSearch.trim().toLowerCase();
    if (!needle) return routes;
    return routes.filter((row) => row.route.toLowerCase().includes(needle));
  }, [query.data?.routes, routeSearch]);

  const hasAnyMetric = useMemo(() => {
    const summary = query.data?.summary;
    if (!summary) return false;
    return (
      (!wxmp && Boolean(query.data?.nativeBuilds?.length)) ||
      summary.screenViews > 0 ||
      definitions.some((def) => summary[def.key].samples > 0)
    );
  }, [query.data, definitions, wxmp]);

  const detailVitals = useMemo(() => {
    const summary = query.data?.summary;
    if (!summary) return screenVitals;
    const launchVitals = definitions.filter(
      (def) => def.scope === "app" && summary[def.key].samples > 0,
    );
    return launchVitals.length > 0 ? [...screenVitals, ...launchVitals] : screenVitals;
  }, [query.data?.summary, definitions, screenVitals]);

  const platformLabel =
    project.sdkPlatform === "ios"
      ? "iOS"
      : project.sdkPlatform === "react-native"
        ? "React Native"
        : project.sdkPlatform === "wechat-miniprogram"
          ? "WeChat Mini Program"
          : "Android";

  const listHref = (() => {
    const params = new URLSearchParams(search);
    params.delete("route");
    const qs = params.toString();
    return `${window.location.pathname}${qs ? `?${qs}` : ""}`;
  })();

  const detail = query.data?.detail;
  const hasDeviceModels = Boolean(detail && detail.deviceModels.length > 0);
  const overallRating = scoreRating(scoring.score);

  return (
    <ConsolePage width="fluid">
      <ConsolePageHeader
        title={activeRoute ? <span className="font-mono break-all">{activeRoute}</span> : "性能"}
        documentTitle={activeRoute ? `${activeRoute} · 性能` : "性能"}
        titleAside={
          !activeRoute ? (
            <ProjectPlatformIcon
              platform={project.sdkPlatform}
              className="size-5 text-base-content/80"
            />
          ) : undefined
        }
        breadcrumbs={
          activeRoute
            ? [
                {
                  label: "性能",
                  href: listHref,
                  onNavigate: () => setRouteInUrl(undefined),
                },
                { label: <span className="font-mono">{activeRoute}</span> },
              ]
            : undefined
        }
        description={
          activeRoute && query.data?.summary
            ? `${query.data.summary.screenViews.toLocaleString("zh-CN")} 次页面浏览`
            : rn
              ? locale === "zh"
                ? "性能数据来自 JS 线程。启动耗时从 SDK 模块加载算起，原生进程启动和 UI 线程耗时未计入。"
                : "JS thread metrics start at SDK module load and exclude native startup and UI thread rendering."
              : wxmp
                ? locale === "zh"
                  ? "冷启动和首屏渲染优先采用微信性能数据。页面可交互耗时需调用 markScreenInteractive() 标记。"
                  : "Cold launch and first render prefer WeChat performance entries. Call markScreenInteractive() to record interactive time."
                : undefined
        }
        actions={
          <div className="flex items-center gap-2">
            {wxmp ? (
              <NativeSelect
                className="select-sm w-auto"
                aria-label={zh ? "操作系统" : "OS"}
                value={selectedOS}
                onChange={(event) => setOSInUrl(event.target.value)}
              >
                <option value="">{zh ? "全部系统" : "All OS"}</option>
                {allowedOS.map((os) => (
                  <option key={os} value={os}>
                    {os}
                  </option>
                ))}
              </NativeSelect>
            ) : rn ? (
              <div className="join" role="group" aria-label="按操作系统筛选">
                {[
                  { value: "", label: "全部" },
                  ...allowedOS.map((os) => ({ value: os, label: os })),
                ].map((option) => (
                  <button
                    key={option.label}
                    type="button"
                    aria-pressed={selectedOS === option.value}
                    onClick={() => setOSInUrl(option.value)}
                    className={cn(
                      "btn join-item btn-xs",
                      selectedOS === option.value ? "btn-active" : "btn-ghost border-base-300",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            ) : null}
            <PercentileSelect value={percentile} onChange={setPercentile} />
          </div>
        }
      />
      <ConsolePageContent className="space-y-6">
        {query.isLoading ? (
          <SkeletonGroup className="space-y-5">
            {wxmp ? (
              <ChartCardSkeleton heightClass="h-48" />
            ) : (
              <div className="performance-overview-top">
                <div className="card card-border bg-base-100 performance-summary-score">
                  <div className="card-body items-center justify-center gap-4 p-5">
                    <div className="flex w-full items-center justify-between">
                      <Skeleton className="h-4 w-24" />
                      <Skeleton className="h-5 w-12 rounded-full" />
                    </div>
                    <Skeleton className="size-44 rounded-full" />
                    <Skeleton className="h-3 w-36" />
                  </div>
                </div>
                <ChartCardSkeleton className="performance-combined-card" heightClass="h-48" />
              </div>
            )}
            <KpiGridSkeleton count={3} />
            <TableCardSkeleton rows={5} columns={5} />
          </SkeletonGroup>
        ) : query.error ? (
          <AsyncError
            error={query.error}
            title="无法加载移动端性能数据"
            remediation="请检查网络连接或稍后重试。"
            onRetry={() => void query.refetch()}
          />
        ) : !hasAnyMetric ? (
          <EmptyState
            icon={ActivityIcon}
            title="当前时间范围内暂无移动端性能数据"
            description={
              rn
                ? locale === "zh"
                  ? "接入导航并调用 trackScreen() 后可查看 JS 启动与页面指标。"
                  : "Connect navigation and call trackScreen() to see JS startup and screen metrics."
                : wxmp
                  ? zh
                    ? "接入微信小程序 SDK 后，可查看冷启动和首屏渲染耗时。"
                    : "Connect the WeChat Mini Program SDK to view cold launch and first render times."
                  : "接入 OpenRUM 移动端 SDK 后，冷热启动、TTID/TTFD 与慢帧率将自动汇总于此。"
            }
          />
        ) : activeRoute && detail ? (
          /* ===================== Route Detail View ===================== */
          <div className="t-skel-reveal space-y-6">
            <div
              role="group"
              aria-label="选择页面性能指标"
              className={cn(
                "grid gap-px overflow-hidden rounded-box border border-base-300 bg-base-300",
                wxmp
                  ? detailVitals.length === 3
                    ? "grid-cols-1 sm:grid-cols-3"
                    : "grid-cols-1 sm:grid-cols-2"
                  : detailVitals.length <= 4
                    ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"
                    : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
              )}
            >
              {detailVitals.map((def) => (
                <VitalMetricButton
                  key={def.key}
                  def={def}
                  metric={query.data!.summary[def.key]}
                  previousMetric={previousQuery.data?.summary[def.key]}
                  percentile={percentile}
                  isSelected={def.key === selectedMetric}
                  onSelect={() => setSelectedMetric(def.key)}
                />
              ))}
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <MobileTrendCard
                data={query.data!}
                previousData={previousQuery.data}
                def={activeDef}
                percentile={percentile}
                durationMs={durationMs}
              />
              <MobileDistributionCard
                distribution={detail.distribution}
                metric={query.data!.summary[activeDef.key]}
                def={activeDef}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <BreakdownCard
                title={hasDeviceModels ? "按机型拆解" : "按设备类型拆解"}
                rows={hasDeviceModels ? detail.deviceModels : detail.deviceTypes}
                def={activeDef}
                percentile={percentile}
              />
              <BreakdownCard
                title={
                  wxmp ? (zh ? "按小程序版本拆解" : "Mini Program releases") : "按 App 版本拆解"
                }
                rows={detail.releases}
                def={activeDef}
                percentile={percentile}
                showFirstSeen
              />
              <BreakdownCard
                title="按系统版本拆解"
                rows={detail.osVersions}
                def={activeDef}
                percentile={percentile}
              />
              <BreakdownCard
                title="按国家或地区拆解"
                rows={detail.countries}
                def={activeDef}
                percentile={percentile}
              />
            </div>

            <section className="card card-border bg-base-100">
              <div className="card-body p-6 gap-4">
                <div>
                  <h2 className="text-base font-semibold text-base-content">
                    {activeDef.label}最慢样本
                  </h2>
                  <p className="text-xs text-base-content/70">
                    展示当前时间范围内该页面耗时最高的真实上报记录，可直达对应会话时间线。
                  </p>
                </div>
                {detail.samples.length === 0 ? (
                  <p className="text-sm text-base-content/70">暂无样本记录</p>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>时间</TableHead>
                          <TableHead className="text-right">{activeDef.shortLabel}</TableHead>
                          <TableHead>机型</TableHead>
                          <TableHead>系统版本</TableHead>
                          <TableHead>App 版本</TableHead>
                          <TableHead>国家</TableHead>
                          <TableHead className="text-right">会话</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {detail.samples.map((sample) => {
                          const rating = mobileVitalRating(activeDef, sample.value);
                          return (
                            <TableRow key={sample.eventId}>
                              <TableCell className="text-xs tabular-nums whitespace-nowrap">
                                {formatSampleTime(sample.timestamp)}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                <Badge variant={ratingBadgeVariant(rating)}>
                                  {formatMobileVital(activeDef.unit, sample.value)}
                                </Badge>
                              </TableCell>
                              <TableCell className="font-mono text-xs">
                                {sample.deviceModel || sample.deviceType || "—"}
                              </TableCell>
                              <TableCell className="text-xs whitespace-nowrap">
                                {[sample.os || platformLabel, sample.osVersion]
                                  .filter(Boolean)
                                  .join(" ")}
                              </TableCell>
                              <TableCell className="font-mono text-xs">
                                {sample.release || "—"}
                              </TableCell>
                              <TableCell className="text-xs">{sample.country || "—"}</TableCell>
                              <TableCell className="text-right">
                                {sample.sessionId ? (
                                  <Link
                                    to="/projects/$projectId/sessions/$sessionId"
                                    params={{
                                      projectId: project.id,
                                      sessionId: sample.sessionId,
                                    }}
                                    className="link link-primary inline-flex items-center gap-1 text-xs"
                                  >
                                    查看会话
                                    <ExternalLinkIcon className="size-3" />
                                  </Link>
                                ) : (
                                  <span className="text-xs text-base-content/50">—</span>
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            </section>
          </div>
        ) : (
          /* ===================== Overview View ===================== */
          <div className="t-skel-reveal space-y-6">
            <section className="performance-summary" aria-label="移动端性能概览">
              {wxmp ? (
                <div className="space-y-4">
                  <div className="grid gap-px overflow-hidden rounded-box border border-base-300 bg-base-300 sm:grid-cols-3">
                    {wechatVitals.map((def) => (
                      <VitalMetricButton
                        key={def.key}
                        def={def}
                        metric={query.data!.summary[def.key]}
                        previousMetric={previousQuery.data?.summary[def.key]}
                        percentile={percentile}
                        isSelected={def.key === selectedMetric}
                        onSelect={() => setSelectedMetric(def.key)}
                      />
                    ))}
                  </div>
                  <MobileTrendCard
                    data={query.data!}
                    previousData={previousQuery.data}
                    def={activeDef}
                    percentile={percentile}
                    durationMs={durationMs}
                  />
                </div>
              ) : (
                <>
                  <div className="performance-overview-top mb-4">
                    <Card className="performance-summary-score">
                      <CardHeader>
                        <div className="flex items-center gap-2">
                          <CardTitle className="text-base">移动性能评分</CardTitle>
                          <span
                            className={cn(
                              "badge badge-sm badge-soft",
                              overallRating === "good" && "badge-success",
                              overallRating === "needs-improvement" && "badge-warning",
                              overallRating === "poor" && "badge-error",
                              overallRating === "unknown" && "badge-ghost",
                            )}
                          >
                            {scoreRatingText(overallRating)}
                          </span>
                        </div>
                        {scoreDelta !== null && (
                          <span
                            className={cn(
                              "text-xs font-medium tabular-nums",
                              scoreDelta > 0 && "text-success",
                              scoreDelta < 0 && "text-error",
                              scoreDelta === 0 && "text-base-content/60",
                            )}
                          >
                            较上周期 {scoreDelta > 0 ? `+${scoreDelta}` : scoreDelta} 分
                          </span>
                        )}
                      </CardHeader>
                      <CardContent>
                        <MobileScoreRing
                          scoring={scoring}
                          startupLabel={rn ? (zh ? "JS 启动" : "JS startup") : "冷启动"}
                          activeMetric={hoveredScoreMetric}
                          selectedMetric={selectedMetric}
                          onHoverMetric={setHoveredScoreMetric}
                          onSelectMetric={setSelectedMetric}
                        />
                        <p className="text-center">
                          {query.data!.summary.screenViews.toLocaleString("zh-CN")} 次页面浏览 · 按
                          P75 加权评分
                        </p>
                      </CardContent>
                    </Card>

                    <MobileTrendCard
                      className="performance-combined-card"
                      data={query.data!}
                      previousData={previousQuery.data}
                      def={activeDef}
                      percentile={percentile}
                      durationMs={durationMs}
                    />
                  </div>

                  {/* Semantically Grouped 6 Mobile Vitals */}
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                    {MOBILE_GROUPS.map((group) => {
                      const vitals = definitions.filter((item) => item.group === group.id);
                      return (
                        <div key={group.id} className="space-y-2">
                          <div className="flex items-center justify-between px-1">
                            <span className="text-xs font-semibold text-base-content/80">
                              {group.title}
                            </span>
                            <span className="text-[11px] text-base-content/55">
                              {group.scopeTag}
                            </span>
                          </div>
                          <div
                            className={cn(
                              "grid gap-px overflow-hidden rounded-box border border-base-300 bg-base-300",
                              vitals.length === 2 ? "grid-cols-2" : "grid-cols-1",
                            )}
                          >
                            {vitals.map((def) => (
                              <VitalMetricButton
                                key={def.key}
                                def={def}
                                metric={query.data!.summary[def.key]}
                                previousMetric={previousQuery.data?.summary[def.key]}
                                percentile={percentile}
                                isSelected={def.key === selectedMetric}
                                onSelect={() => setSelectedMetric(def.key)}
                                onHover={(hovering) =>
                                  setHoveredScoreMetric(hovering ? def.key : null)
                                }
                              />
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </section>
            {wxmp && (
              <WeChatExperience
                key={project.id}
                filters={{
                  projectId: project.id,
                  from,
                  to,
                  environment,
                  os: selectedOS || undefined,
                }}
              />
            )}
            {rn && query.data?.nativeBuilds?.length ? (
              <NativeBuildHealth rows={query.data.nativeBuilds} />
            ) : null}
            {query.data?.releases?.length ? (
              <ReleaseHealth
                rows={query.data.releases}
                percentile={percentile}
                nativeJS={rn}
                wxmp={wxmp}
              />
            ) : null}
            {/* Screen Performance Ranking Table (Screen-level metrics only) */}
            <section className="card card-border bg-base-100">
              <div className="card-body p-6 gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-base-content">页面性能排行</h2>
                    <p className="text-xs text-base-content/70">
                      {wxmp
                        ? zh
                          ? "选择页面可查看首屏渲染、页面可交互耗时及最慢样本。"
                          : "Select a page for first render, interactive time and slow samples."
                        : "聚焦页面级呈现与流畅度指标，点击任意页面查看分布直方图、机型拆解与最慢样本。"}
                    </p>
                  </div>
                  <div className="relative w-56">
                    <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-base-content/50" />
                    <Input
                      aria-label="筛选页面路由"
                      placeholder="筛选页面路由..."
                      value={routeSearch}
                      onChange={(event) => setRouteSearch(event.target.value)}
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>页面路由</TableHead>
                        <TableHead className="text-right">浏览量</TableHead>
                        {screenVitals.map((def) => (
                          <TableHead key={def.key} className="text-right">
                            {def.shortLabel}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredRoutes.map((row) => (
                        <TableRow
                          key={row.route}
                          className="cursor-pointer hover:bg-base-200/40"
                          onClick={() => setRouteInUrl(row.route)}
                        >
                          <TableCell className="font-mono text-xs">{row.route}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs">
                            {row.screenViews.toLocaleString("zh-CN")}
                          </TableCell>
                          {screenVitals.map((def) => {
                            const val = mobileMetricValue(row[def.key], percentile);
                            const rating = mobileVitalRating(def, val);
                            return (
                              <TableCell
                                key={def.key}
                                className="text-right tabular-nums text-xs whitespace-nowrap"
                              >
                                <span className="inline-flex items-center justify-end gap-1.5">
                                  {val !== null && (
                                    <span
                                      className={cn(
                                        "inline-block size-1.5 rounded-full",
                                        ratingDotClass(rating),
                                      )}
                                      aria-hidden="true"
                                    />
                                  )}
                                  {formatMobileVital(def.unit, val)}
                                </span>
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </section>
          </div>
        )}
      </ConsolePageContent>
    </ConsolePage>
  );
}
