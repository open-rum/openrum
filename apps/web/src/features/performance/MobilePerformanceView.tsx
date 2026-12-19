import { useMemo, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ActivityIcon, ExternalLinkIcon, SearchIcon } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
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
  MOBILE_VITALS,
  mobileMetricValue,
  mobileVitalRating,
  type MobileFacetRow,
  type MobileRating,
  type MobileVitalDefinition,
  type MobileVitalKey,
} from "@/lib/api/mobilePerformance";
import type { PerformancePercentile } from "@/lib/api/performance";
import type { Project } from "@/lib/api/projects";
import { timeAxis, VALUE_AXIS_MARGIN_TOP, valueAxis } from "@/lib/charts/axes";
import { continuousRows, intervalLabel } from "@/lib/charts/timeSeries";
import { resolveSearchRange } from "@/lib/filters/timeRange";
import { useMinuteClock } from "@/lib/filters/useMinuteClock";
import { cn } from "@/lib/utils";
import { PercentileSelect } from "./PerformanceControls";

function subscribeLocation(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener("openrum:locationchange", notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener("openrum:locationchange", notify);
  };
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

function BreakdownCard({
  title,
  rows,
  def,
  percentile,
  valuePrefix,
}: {
  title: string;
  rows: MobileFacetRow[];
  def: MobileVitalDefinition;
  percentile: PerformancePercentile;
  valuePrefix?: string;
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
              return (
                <div
                  key={row.value}
                  className="flex items-center justify-between gap-3 text-xs py-1 border-b border-base-200/70 last:border-b-0"
                >
                  <span className="font-mono truncate text-base-content">
                    {valuePrefix ? `${valuePrefix} ${row.value}` : row.value}
                  </span>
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
  const [selectedMetric, setSelectedMetric] = useState<MobileVitalKey>("appStartCold");
  const [routeSearch, setRouteSearch] = useState("");

  const activeDef = MOBILE_VITALS.find((v) => v.key === selectedMetric) ?? MOBILE_VITALS[0];

  const setRouteInUrl = (nextRoute?: string) => {
    const params = new URLSearchParams(window.location.search);
    if (nextRoute) params.set("route", nextRoute);
    else params.delete("route");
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
          route: activeRoute,
          metric: activeRoute ? activeDef.code : undefined,
        },
        signal,
      ),
  });

  const chartData = useMemo(() => {
    const data = query.data;
    if (!data || data.trend.length === 0) return [];
    const rows = data.trend.map((point) => ({
      label: point.bucket,
      value: mobileMetricValue(point[selectedMetric], percentile),
    }));
    return continuousRows(rows, data.from, data.to, data.intervalSeconds, ["value"]);
  }, [query.data, selectedMetric, percentile]);

  const filteredRoutes = useMemo(() => {
    const routes = query.data?.routes ?? [];
    const needle = routeSearch.trim().toLowerCase();
    if (!needle) return routes;
    return routes.filter((row) => row.route.toLowerCase().includes(needle));
  }, [query.data?.routes, routeSearch]);

  const hasAnyMetric = useMemo(() => {
    const summary = query.data?.summary;
    if (!summary) return false;
    return summary.screenViews > 0 || MOBILE_VITALS.some((def) => summary[def.key].samples > 0);
  }, [query.data]);

  const platformLabel = project.sdkPlatform === "ios" ? "iOS" : "Android";

  const listHref = (() => {
    const params = new URLSearchParams(search);
    params.delete("route");
    const qs = params.toString();
    return `${window.location.pathname}${qs ? `?${qs}` : ""}`;
  })();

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
            : undefined
        }
        actions={<PercentileSelect value={percentile} onChange={setPercentile} />}
      />
      <ConsolePageContent className="space-y-6">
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

            {/* Route Detail Breakdown + Slowest Samples OR Overview Routes Table */}
            {activeRoute && query.data?.detail ? (
              <>
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <BreakdownCard
                    title="按 App 版本拆解"
                    rows={query.data.detail.releases}
                    def={activeDef}
                    percentile={percentile}
                  />
                  <BreakdownCard
                    title={`按 ${platformLabel} 版本拆解`}
                    rows={query.data.detail.osVersions}
                    def={activeDef}
                    percentile={percentile}
                    valuePrefix={platformLabel}
                  />
                  <BreakdownCard
                    title="按设备类型拆解"
                    rows={query.data.detail.deviceTypes}
                    def={activeDef}
                    percentile={percentile}
                  />
                  <BreakdownCard
                    title="按国家或地区拆解"
                    rows={query.data.detail.countries}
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
                    {query.data.detail.samples.length === 0 ? (
                      <p className="text-sm text-base-content/70">暂无样本记录</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>时间</TableHead>
                              <TableHead className="text-right">{activeDef.label}</TableHead>
                              <TableHead>系统版本</TableHead>
                              <TableHead>App 版本</TableHead>
                              <TableHead>国家</TableHead>
                              <TableHead className="text-right">会话</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {query.data.detail.samples.map((sample) => {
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
                                  <TableCell className="text-xs">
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
              </>
            ) : (
              <section className="card card-border bg-base-100">
                <div className="card-body p-6 gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-base-content">页面性能排行</h2>
                      <p className="text-xs text-base-content/70">
                        按页面浏览量排序，点击任意页面查看维度拆解与最慢样本。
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
                          <TableHead className="text-right">冷启动</TableHead>
                          <TableHead className="text-right">热启动</TableHead>
                          <TableHead className="text-right">TTID</TableHead>
                          <TableHead className="text-right">TTFD</TableHead>
                          <TableHead className="text-right">慢帧率</TableHead>
                          <TableHead className="text-right">冻结帧率</TableHead>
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
                            <TableCell className="text-right tabular-nums">
                              {row.screenViews.toLocaleString("zh-CN")}
                            </TableCell>
                            {MOBILE_VITALS.map((def) => {
                              const val = mobileMetricValue(row[def.key], percentile);
                              return (
                                <TableCell
                                  key={def.key}
                                  className="text-right tabular-nums text-xs"
                                >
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
            )}
          </>
        )}
      </ConsolePageContent>
    </ConsolePage>
  );
}
