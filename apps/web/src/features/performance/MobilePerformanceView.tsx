import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ActivityIcon, XIcon } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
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
import { EmptyState } from "@/components/ui/EmptyState";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatMobileVital,
  getMobilePerformance,
  MOBILE_VITALS,
  mobileMetricValue,
  mobileVitalRating,
  type MobileRating,
  type MobileVitalKey,
} from "@/lib/api/mobilePerformance";
import type { PerformancePercentile } from "@/lib/api/performance";
import type { Project } from "@/lib/api/projects";
import { timeAxis, VALUE_AXIS_MARGIN_TOP, valueAxis } from "@/lib/charts/axes";
import { continuousRows, intervalLabel } from "@/lib/charts/timeSeries";
import { useMinuteClock } from "@/lib/filters/useMinuteClock";
import { cn } from "@/lib/utils";
import { ProjectPlatformIcon } from "@/features/projects/projectPlatforms";
import { PercentileSelect } from "./PerformanceControls";

const TIME_PRESETS = [
  { key: "1h", label: "最近 1 小时", ms: 60 * 60 * 1000 },
  { key: "6h", label: "最近 6 小时", ms: 6 * 60 * 60 * 1000 },
  { key: "24h", label: "最近 24 小时", ms: 24 * 60 * 60 * 1000 },
  { key: "7d", label: "最近 7 天", ms: 7 * 24 * 60 * 60 * 1000 },
  { key: "30d", label: "最近 30 天", ms: 30 * 24 * 60 * 60 * 1000 },
] as const;

type TimePresetKey = (typeof TIME_PRESETS)[number]["key"];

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

function formatBucketLabel(raw: unknown): string {
  const parsed = typeof raw === "string" ? Date.parse(raw) : Number(raw);
  if (!Number.isFinite(parsed)) return "";
  const date = new Date(parsed);
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function MobilePerformanceView({ project }: { project: Project }) {
  const [preset, setPreset] = useState<TimePresetKey>("24h");
  const [environment, setEnvironment] = useState("");
  const [release, setRelease] = useState("");
  const [osVersion, setOsVersion] = useState("");
  const [route, setRoute] = useState("");
  const [percentile, setPercentile] = useState<PerformancePercentile>("p75");
  const [selectedMetric, setSelectedMetric] = useState<MobileVitalKey>("appStartCold");

  const minute = useMinuteClock(5);
  const range = useMemo(() => {
    const presetEntry = TIME_PRESETS.find((item) => item.key === preset) ?? TIME_PRESETS[2];
    const to = new Date(minute * 60_000 + 60_000);
    const from = new Date(to.getTime() - presetEntry.ms);
    return { from, to };
  }, [minute, preset]);

  const query = useQuery({
    queryKey: [
      "mobile-performance",
      project.id,
      preset,
      environment,
      release,
      osVersion,
      route,
      minute,
    ],
    queryFn: ({ signal }) =>
      getMobilePerformance(
        {
          projectId: project.id,
          from: range.from,
          to: range.to,
          environment: environment || undefined,
          release: release || undefined,
          osVersion: osVersion || undefined,
          route: route || undefined,
        },
        signal,
      ),
  });

  const activeDef = MOBILE_VITALS.find((v) => v.key === selectedMetric) ?? MOBILE_VITALS[0];

  const chartData = useMemo(() => {
    const data = query.data;
    if (!data || data.trend.length === 0) return [];
    const rows = data.trend.map((point) => ({
      label: point.bucket,
      value: mobileMetricValue(point[selectedMetric], percentile),
    }));
    return continuousRows(rows, data.from, data.to, data.intervalSeconds, ["value"]);
  }, [query.data, selectedMetric, percentile]);

  const hasAnyMetric = useMemo(() => {
    const summary = query.data?.summary;
    if (!summary) return false;
    return summary.screenViews > 0 || MOBILE_VITALS.some((def) => summary[def.key].samples > 0);
  }, [query.data]);

  const platformLabel = project.sdkPlatform === "ios" ? "iOS" : "Android";
  const environments = project.environments?.length ? project.environments : [project.environment];

  return (
    <ConsolePage width="fluid">
      <ConsolePageHeader
        title="性能"
        titleAside={
          <ProjectPlatformIcon
            platform={project.sdkPlatform}
            className="size-5 text-base-content/80"
          />
        }
        description={`查看 ${platformLabel} 应用启动耗时、页面呈现速度与帧率流畅度。`}
      />
      <ConsolePageContent className="space-y-6">
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect
            aria-label="时间范围"
            className="w-auto"
            value={preset}
            onChange={(event) => setPreset(event.target.value as TimePresetKey)}
          >
            {TIME_PRESETS.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </NativeSelect>

          <NativeSelect
            aria-label="环境"
            className="w-auto"
            value={environment}
            onChange={(event) => setEnvironment(event.target.value)}
          >
            <option value="">全部环境</option>
            {environments.map((env) => (
              <option key={env} value={env}>
                {env}
              </option>
            ))}
          </NativeSelect>

          <NativeSelect
            aria-label="版本"
            className="w-auto"
            value={release}
            onChange={(event) => setRelease(event.target.value)}
          >
            <option value="">全部版本</option>
            {(query.data?.facets?.releases ?? []).map((item) => (
              <option key={item.value} value={item.value}>
                {item.value}
              </option>
            ))}
          </NativeSelect>

          <NativeSelect
            aria-label="系统版本"
            className="w-auto"
            value={osVersion}
            onChange={(event) => setOsVersion(event.target.value)}
          >
            <option value="">全部 {platformLabel} 版本</option>
            {(query.data?.facets?.osVersions ?? []).map((item) => (
              <option key={item.value} value={item.value}>
                {platformLabel} {item.value}
              </option>
            ))}
          </NativeSelect>

          <PercentileSelect value={percentile} onChange={setPercentile} />

          {route ? (
            <button
              type="button"
              className="badge badge-outline gap-1 px-2.5 py-3 text-xs cursor-pointer"
              onClick={() => setRoute("")}
            >
              <span>页面：{route}</span>
              <XIcon className="size-3" />
            </button>
          ) : null}
        </div>

        {query.isLoading ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, index) => (
                <Skeleton key={index} className="h-28 rounded-box" />
              ))}
            </div>
            <Skeleton className="h-72 rounded-box" />
          </div>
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
            description="接入 OpenRUM 移动端 SDK 后，冷热启动、TTID/TTFD 与慢帧率将自动汇总于此。"
          />
        ) : (
          <>
            {/* 6 Mobile Vitals KPI Cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {MOBILE_VITALS.map((def) => {
                const metric = query.data!.summary[def.key];
                const value = mobileMetricValue(metric, percentile);
                const rating = mobileVitalRating(def, value);
                const isSelected = def.key === selectedMetric;
                return (
                  <button
                    key={def.key}
                    type="button"
                    onClick={() => setSelectedMetric(def.key)}
                    className={cn(
                      "card card-border bg-base-100 text-left transition-colors cursor-pointer",
                      isSelected ? "border-primary ring-1 ring-primary/30" : "hover:bg-base-200/40",
                    )}
                  >
                    <div className="card-body p-4 gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-base-content">{def.label}</span>
                        <Badge variant={ratingBadgeVariant(rating)}>{ratingText(rating)}</Badge>
                      </div>
                      <div className="text-2xl font-semibold tabular-nums text-base-content">
                        {formatMobileVital(def.unit, value)}
                      </div>
                      <div className="flex items-center justify-between text-xs text-base-content/70">
                        <span className="truncate">{def.description}</span>
                        <span className="shrink-0 tabular-nums">
                          {metric.samples.toLocaleString("zh-CN")} 样本
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Trend Chart */}
            <section className="card card-border bg-base-100">
              <div className="card-body p-6 gap-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-base-content">
                      {activeDef.label}趋势（{percentile.toUpperCase()}）
                    </h2>
                    <p className="text-xs text-base-content/70">
                      良好阈值 ≤ {activeDef.good}
                      {activeDef.unit}，较差阈值 &gt; {activeDef.poor}
                      {activeDef.unit}
                    </p>
                  </div>
                  <span className="text-xs text-base-content/70">
                    自动 · {intervalLabel(query.data!.intervalSeconds)}
                  </span>
                </div>

                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={chartData}
                      margin={{ top: VALUE_AXIS_MARGIN_TOP, right: 16, bottom: 4, left: 4 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="var(--ds-border)"
                      />
                      <XAxis dataKey="label" {...timeAxis(formatBucketLabel)} minTickGap={36} />
                      <YAxis
                        {...valueAxis({
                          unit: activeDef.unit,
                          format: (v) =>
                            activeDef.unit === "%" ? v.toFixed(1) : String(Math.round(v)),
                        })}
                        domain={[0, "auto"]}
                      />
                      <Tooltip
                        formatter={(val: unknown) => [
                          formatMobileVital(activeDef.unit, typeof val === "number" ? val : null),
                          `${activeDef.label} (${percentile.toUpperCase()})`,
                        ]}
                        labelFormatter={(label) => formatBucketLabel(label)}
                      />
                      <ReferenceLine
                        y={activeDef.good}
                        stroke="var(--color-success)"
                        strokeDasharray="4 4"
                        strokeOpacity={0.6}
                      />
                      <Line
                        type="monotone"
                        dataKey="value"
                        stroke="var(--color-primary)"
                        strokeWidth={2}
                        connectNulls={false}
                        dot={{ r: 3, fill: "var(--color-primary)" }}
                        activeDot={{ r: 5 }}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </section>

            {/* Screen Performance Table */}
            <section className="card card-border bg-base-100">
              <div className="card-body p-6 gap-4">
                <div>
                  <h2 className="text-base font-semibold text-base-content">页面性能排行</h2>
                  <p className="text-xs text-base-content/70">
                    按页面浏览量排序，点击页面可筛选对应路由的趋势数据。
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>页面路由</TableHead>
                        <TableHead className="text-right">浏览量</TableHead>
                        <TableHead className="text-right">冷启动</TableHead>
                        <TableHead className="text-right">热启动</TableHead>
                        <TableHead className="text-right">TTID</TableHead>
                        <TableHead className="text-right">TTFD</TableHead>
                        <TableHead className="text-right">慢帧率</TableHead>
                        <TableHead className="text-right">冻结帧率</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {query.data!.routes.map((row) => (
                        <TableRow
                          key={row.route}
                          className={cn("cursor-pointer", route === row.route && "bg-base-200/60")}
                          onClick={() =>
                            setRoute((current) => (current === row.route ? "" : row.route))
                          }
                        >
                          <TableCell className="font-mono text-xs">{row.route}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.screenViews.toLocaleString("zh-CN")}
                          </TableCell>
                          {MOBILE_VITALS.map((def) => {
                            const val = mobileMetricValue(row[def.key], percentile);
                            return (
                              <TableCell key={def.key} className="text-right tabular-nums text-xs">
                                {formatMobileVital(def.unit, val)}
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
          </>
        )}
      </ConsolePageContent>
    </ConsolePage>
  );
}
