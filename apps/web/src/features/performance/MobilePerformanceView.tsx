import { useMemo, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ActivityIcon,
  GlobeIcon,
  PackageIcon,
  RouteIcon,
  SmartphoneIcon,
  TagIcon,
} from "lucide-react";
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
import { SearchQueryInput, type SearchQueryField } from "@/components/filters/SearchQueryInput";
import {
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
} from "@/components/layout/ConsolePage";
import { AsyncError } from "@/components/ui/AsyncState";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/EmptyState";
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
  type MobilePerformanceResponse,
  type MobileRating,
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

type ParsedMobileQuery = {
  release?: string;
  osVersion?: string;
  deviceType?: string;
  country?: string;
  route?: string;
};

function parseMobileSearchQuery(raw: string): ParsedMobileQuery {
  const result: ParsedMobileQuery = {};
  const tokens = raw.match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
  for (const token of tokens) {
    const colon = token.indexOf(":");
    if (colon > 0) {
      const key = token.slice(0, colon).toLowerCase();
      const value = token
        .slice(colon + 1)
        .replace(/^"(.*)"$/, "$1")
        .trim();
      if (!value) continue;
      if (key === "release" || key === "version") result.release = value;
      else if (key === "os_version" || key === "os" || key === "osversion")
        result.osVersion = value;
      else if (key === "device" || key === "devicetype" || key === "device_type")
        result.deviceType = value.toLowerCase();
      else if (key === "country") result.country = value.toUpperCase();
      else if (key === "route" || key === "screen") result.route = value;
    } else {
      const clean = token.replace(/^"(.*)"$/, "$1").trim();
      if (clean && !result.route) result.route = clean;
    }
  }
  return result;
}

function toggleRouteTerm(current: string, targetRoute: string): string {
  const tokens = (current.match(/(?:[^\s"]+|"[^"]*")+/g) ?? []).filter(
    (token) => !/^route:/i.test(token) && !/^screen:/i.test(token),
  );
  const parsed = parseMobileSearchQuery(current);
  if (parsed.route === targetRoute) {
    return tokens.join(" ");
  }
  const formatted = /\s/.test(targetRoute) ? `route:"${targetRoute}"` : `route:${targetRoute}`;
  return [...tokens, formatted].join(" ");
}

function mobileSearchFields(
  platformLabel: string,
  facets?: MobilePerformanceResponse["facets"],
): SearchQueryField[] {
  const facetOptions = (source?: { value: string; samples: number }[]) =>
    (source ?? [])
      .filter((item) => item.value)
      .map((item) => ({
        value: item.value,
        label: item.value,
        count: item.samples,
        countLabel: "样本",
      }));
  return [
    {
      key: "route",
      type: "text",
      label: "页面路由",
      hint: "按 Screen 路由筛选",
      aliases: ["screen"],
      icon: RouteIcon,
      options: facetOptions(facets?.routes),
    },
    {
      key: "release",
      type: "text",
      label: "版本",
      hint: "按 App Release 筛选",
      aliases: ["version"],
      icon: PackageIcon,
      options: facetOptions(facets?.releases),
    },
    {
      key: "os_version",
      type: "text",
      label: `${platformLabel} 版本`,
      hint: `按 ${platformLabel} 系统版本筛选`,
      aliases: ["os"],
      icon: TagIcon,
      options: facetOptions(facets?.osVersions),
    },
    {
      key: "device",
      type: "enum",
      label: "设备类型",
      hint: "mobile 或 tablet",
      icon: SmartphoneIcon,
      options: facetOptions(facets?.deviceTypes),
    },
    {
      key: "country",
      type: "text",
      label: "国家或地区",
      hint: "两位国家码，例如 CN、US",
      icon: GlobeIcon,
      options: facetOptions(facets?.countries),
    },
  ];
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

  const { from, to, environment } = useMemo(() => {
    const params = new URLSearchParams(search);
    const resolved = resolveSearchRange(params, now, { requireOffset: true });
    return {
      from: resolved.from,
      to: resolved.to,
      environment: params.get("environment")?.trim() || undefined,
    };
  }, [search, now]);

  const [queryText, setQueryText] = useState("");
  const [percentile, setPercentile] = useState<PerformancePercentile>("p75");
  const [selectedMetric, setSelectedMetric] = useState<MobileVitalKey>("appStartCold");

  const parsedQuery = useMemo(() => parseMobileSearchQuery(queryText), [queryText]);

  const query = useQuery({
    queryKey: [
      "mobile-performance",
      project.id,
      from.toISOString(),
      to.toISOString(),
      environment ?? "",
      queryText,
    ],
    queryFn: ({ signal }) =>
      getMobilePerformance(
        {
          projectId: project.id,
          from,
          to,
          environment,
          release: parsedQuery.release,
          osVersion: parsedQuery.osVersion,
          deviceType: parsedQuery.deviceType,
          country: parsedQuery.country,
          route: parsedQuery.route,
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
  const fields = useMemo(
    () => mobileSearchFields(platformLabel, query.data?.facets),
    [platformLabel, query.data?.facets],
  );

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
        actions={<PercentileSelect value={percentile} onChange={setPercentile} />}
      />
      <ConsolePageContent className="space-y-6">
        <SearchQueryInput
          ariaLabel="筛选移动端性能"
          placeholder={`筛选页面路由、版本、${platformLabel} 版本、设备类型或国家`}
          value={queryText}
          onSubmit={(q) => setQueryText(q ?? "")}
          fields={fields}
          recentKey={`mobile-performance:${project.sdkPlatform}`}
          freeTextLabel="页面路由"
        />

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
                          className={cn(
                            "cursor-pointer",
                            parsedQuery.route === row.route && "bg-base-200/60",
                          )}
                          onClick={() =>
                            setQueryText((current) => toggleRouteTerm(current, row.route))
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
