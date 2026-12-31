import { FilterMenu, FilterOption } from "@/components/filters/FilterMenu";
import { MonitoringEmpty } from "@/components/ui/MonitoringEmpty";
import { Input } from "@/components/ui/input";
import { tr } from "@/i18n/performance";
import { formatLocale } from "@/i18n";
import { devMockMode } from "@/demo/mode";
import { lazy, Suspense, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import {
  ActivityIcon,
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  FlaskConicalIcon,
  SearchIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { AsyncError } from "@/components/ui/AsyncState";
import {
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
} from "@/components/layout/ConsolePage";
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
import {
  defaultPerformanceFilters,
  formatPerformanceMetric,
  getPerformance,
  serializePerformanceFilters,
  performanceMetricNames,
  type PerformanceMetricKey,
  type PerformancePercentile,
  type PerformanceFilters,
  type PerformanceResponse,
  type PerformanceMetricName,
} from "@/lib/api/performance";
import type { Project } from "@/lib/api/projects";
import { ProjectPlatformIcon } from "@/features/projects/projectPlatforms";
import { MobilePerformanceView } from "./MobilePerformanceView";
import { useRouteProject } from "@/lib/projects/useRouteProject";
import { resolveSearchRange, writeSearchRange } from "@/lib/filters/timeRange";
import { useMinuteClock } from "@/lib/filters/useMinuteClock";
import { PercentileSelect } from "./PerformanceControls";
import { RouteDetail } from "./RouteDetail";
import { previousRange } from "./routeDetailModel";
import { PerformanceOverview } from "./PerformanceOverview";
import {
  overallPerformanceScore,
  performanceRating,
  ratingBadge,
  ratingLabel,
  type PerformanceRating,
} from "./score";
import "./performance.css";

// Development-only shortcut to the dev-data dialog with the web-vitals preset. The lazy import
// sits inside the branch so a production bundle carries no reference to the generator.
const DevDataQuickEntry =
  import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE !== "true" && !devMockMode
    ? lazy(() =>
        import("@/features/devdata/DevDataPage").then((module) => ({
          default: module.DevDataQuickEntry,
        })),
      )
    : null;

export function PerformancePage() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const { project, isLoading, error, retry } = useRouteProject(projectId);
  if (isLoading) return <PerformanceSkeleton />;
  if (error)
    return (
      <ConsolePage width="fluid">
        <AsyncError
          error={error}
          title={tr("无法加载项目")}
          remediation={tr("检查连接后重试。")}
          onRetry={() => void retry()}
        />
      </ConsolePage>
    );
  if (!project)
    return (
      <EmptyState
        icon={ActivityIcon}
        title={projectId ? tr("项目不可用") : tr("尚未接入项目")}
        description={tr("请确认项目权限，或创建项目并接入 SDK。")}
      />
    );
  if (
    project.sdkPlatform === "ios" ||
    project.sdkPlatform === "android" ||
    project.sdkPlatform === "react-native" ||
    project.sdkPlatform === "wechat-miniprogram"
  ) {
    return <MobilePerformanceView key={project.id} project={project} />;
  }
  return <ProjectPerformance key={project.id} project={project} />;
}

function ProjectPerformance({ project }: { project: Project }) {
  const search = useSyncExternalStore(
    subscribeLocation,
    () => window.location.search,
    () => "",
  );
  const minute = useMinuteClock(5);
  // Keep a rolling window stable across URL-only changes within the refresh interval.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh the timestamp on each five-minute tick
  const now = useMemo(() => new Date(), [minute]);
  const filters = useMemo(
    () => defaultPerformanceFilters(project.id, new URLSearchParams(search), now),
    [project.id, search, now],
  );
  const percentile = filters.percentile ?? "p75";
  const ranking = filters.metric + ":" + percentile;
  // The overview carries every metric and percentile. Only a capped route ranking
  // depends on the sort choice. A route detail also depends on its selected metric.
  const scope = serializePerformanceFilters(filters);
  scope.delete("percentile");
  if (!filters.route) scope.delete("metric");
  const scopeKey = scope.toString();
  const query = useQuery({
    queryKey: ["performance", project.id, "console", scopeKey],
    queryFn: async ({ signal }) => ({
      ...(await getPerformance(filters, signal, "console")),
      ranking,
    }),
    placeholderData: (old) =>
      old?.detail?.route === filters.route && (!old?.detail || old.detail.metric === filters.metric)
        ? old
        : undefined,
  });
  const previous = useQuery({
    queryKey: ["performance", project.id, "comparison", scopeKey],
    queryFn: ({ signal }) =>
      getPerformance(
        { ...filters, ...previousRange(filters.from, filters.to) },
        signal,
        "comparison",
      ),
    enabled:
      Boolean(filters.route) ||
      (!query.isPlaceholderData &&
        (overallPerformanceScore(query.data?.summary).complete ||
          Boolean(query.data?.trend.length))),
  });
  const update = (patch: Partial<PerformanceFilters>) => {
    const parameters = serializePerformanceFilters({ ...filters, ...patch });
    if (patch.from === undefined && patch.to === undefined) {
      writeSearchRange(
        parameters,
        resolveSearchRange(new URLSearchParams(search), now, { requireOffset: true }),
      );
    }
    window.history.pushState({}, "", `${window.location.pathname}?${parameters}`);
    window.dispatchEvent(new Event("openrum:urlchange"));
  };
  const detail = query.data?.detail;
  const hasSamples =
    Boolean(
      detail?.samples.length ||
      detail?.trend.some((point) => point.metric.samples > 0) ||
      detail?.distribution.some((bucket) => bucket.samples > 0),
    ) ||
    (query.data?.summary
      ? performanceMetricNames.some(
          (name) =>
            (query.data?.summary?.[name.toLowerCase() as PerformanceMetricKey]?.samples ?? 0) > 0,
        )
      : Boolean(
          query.data?.routes.some((route) =>
            performanceMetricNames.some(
              (name) => (route[name.toLowerCase() as PerformanceMetricKey]?.samples ?? 0) > 0,
            ),
          ),
        ));
  return (
    <ConsolePage width="fluid">
      <ConsolePageHeader
        // A route detail takes the route as its title; the breadcrumb returns to the list.
        title={
          filters.route ? <span className="font-mono break-all">{filters.route}</span> : tr("性能")
        }
        documentTitle={filters.route ? tr("{0} · 性能", filters.route) : tr("性能")}
        breadcrumbs={
          filters.route
            ? [
                {
                  label: tr("性能"),
                  href: `${window.location.pathname}?${serializePerformanceFilters({ ...filters, route: undefined })}`,
                  onNavigate: () => update({ route: undefined }),
                },
                { label: <span className="font-mono">{filters.route}</span> },
              ]
            : undefined
        }
        description={
          filters.route && query.data?.summary
            ? tr(
                "{0} 次页面浏览 · {1}",
                query.data.summary.pageViews.toLocaleString(formatLocale),
                formatRange(filters.from, filters.to),
              )
            : undefined
        }
        titleAside={
          <>
            {!filters.route ? (
              <ProjectPlatformIcon
                platform={project.sdkPlatform}
                className="size-5 text-base-content/80"
              />
            ) : null}
            {DevDataQuickEntry ? (
              <Suspense fallback={null}>
                <DevDataQuickEntry
                  projects={[project]}
                  project={project}
                  preset="web-vitals"
                  trigger={
                    <button
                      type="button"
                      className="btn btn-sm btn-soft btn-warning"
                      title={tr("本地开发 · 生成性能测试数据")}
                    >
                      <FlaskConicalIcon className="size-4" aria-hidden="true" />
                      {tr("造性能数据")}
                      <span className="badge badge-xs badge-warning">{tr("开发")}</span>
                    </button>
                  }
                />
              </Suspense>
            ) : null}
          </>
        }
        // One percentile for the whole page: trend, vitals, routes and route detail.
        actions={
          <PercentileSelect value={percentile} onChange={(percentile) => update({ percentile })} />
        }
      />
      <ConsolePageContent className="grid gap-6">
        {query.isLoading ? <PerformanceSkeleton compact /> : null}
        {query.error ? (
          <AsyncError
            error={query.error}
            title={tr("无法加载性能数据")}
            remediation={tr("当前筛选已保留；缩短时间范围后重新加载。")}
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {query.data?.detail && hasSamples ? (
          <RouteDetail
            projectId={project.id}
            detail={query.data.detail}
            summary={query.data.summary}
            previousSummary={previous.data?.summary}
            previousTrend={previous.data?.detail?.trend}
            durationMs={filters.to.getTime() - filters.from.getTime()}
            range={query.data}
            percentile={percentile}
            onMetricChange={(metric) => update({ metric })}
          />
        ) : null}
        {query.data && !query.data.detail && hasSamples ? (
          <>
            <PerformanceOverview
              previousTrend={query.isPlaceholderData ? undefined : previous.data?.trend}
              previousSummary={query.isPlaceholderData ? undefined : previous.data?.summary}
              summary={query.data.summary}
              trend={query.data.trend}
              range={query.data}
              percentile={percentile}
            />
            <RoutesTable
              filters={filters}
              initial={query.data}
              scopeKey={scopeKey}
              pending={query.isPlaceholderData}
              onSelect={(route) => update({ route })}
              onMetricChange={(metric) => update({ metric })}
            />
          </>
        ) : null}
        {query.data && !hasSamples && !query.error ? (
          <MonitoringEmpty
            icon={ActivityIcon}
            {...(filters.release || filters.country || filters.browser || filters.deviceType
              ? {
                  onClear: () =>
                    update({
                      release: undefined,
                      country: undefined,
                      browser: undefined,
                      deviceType: undefined,
                    }),
                }
              : filters.route
                ? { clearLabel: tr("查看全部路由"), onClear: () => update({ route: undefined }) }
                : {
                    title: tr("当前范围没有性能样本"),
                    projectId: project.id,
                    setupLabel: tr("检查性能采集"),
                  })}
          />
        ) : null}
      </ConsolePageContent>
    </ConsolePage>
  );
}

type RouteRatingFilter = "all" | "poor" | "needs-improvement";
type RouteSortKey = "pv" | PerformanceMetricName;
type SortDirection = "desc" | "asc";

function isInteractiveDescendant(target: EventTarget | null, row: HTMLElement) {
  if (!(target instanceof Element)) return false;
  const interactive = target.closest("a, button, input, select, textarea");
  return Boolean(interactive && interactive !== row);
}

function RoutesTable({
  filters,
  initial,
  scopeKey,
  pending,
  onSelect,
  onMetricChange,
}: {
  filters: PerformanceFilters;
  initial: PerformanceResponse & { ranking: string };
  scopeKey: string;
  pending: boolean;
  onSelect: (route: string) => void;
  onMetricChange: (metric: PerformanceMetricName) => void;
}) {
  const percentile = filters.percentile ?? "p75";
  const [search, setSearch] = useState("");
  const [ratingFilter, setRatingFilter] = useState<RouteRatingFilter>("all");
  const [sortState, setSortState] = useState<{
    baseMetric: PerformanceMetricName;
    key: RouteSortKey;
    dir: SortDirection;
  }>({ baseMetric: filters.metric, key: filters.metric, dir: "desc" });

  const activeSort = useMemo(
    () =>
      sortState.baseMetric === filters.metric
        ? sortState
        : { baseMetric: filters.metric, key: filters.metric as RouteSortKey, dir: "desc" as const },
    [sortState, filters.metric],
  );

  const metricKey = filters.metric.toLowerCase() as PerformanceMetricKey;
  const normalizedQuery = search.trim().toLowerCase();

  const routes = initial.routes;
  const paged = !!initial.routeCounts && initial.routeCounts.all > routes.length;
  const [term, setTerm] = useState("");
  useEffect(() => {
    if (!paged) return;
    const timer = setTimeout(() => setTerm(normalizedQuery), normalizedQuery ? 300 : 0);
    return () => clearTimeout(timer);
  }, [normalizedQuery, paged]);
  const searching = paged && term !== normalizedQuery;
  const reuse =
    !pending &&
    paged &&
    !term &&
    ratingFilter === "all" &&
    activeSort.key === filters.metric &&
    activeSort.dir === "desc" &&
    initial.ranking === filters.metric + ":" + percentile;
  const pages = useInfiniteQuery({
    queryKey: [
      "performance",
      filters.projectId,
      "routes",
      scopeKey,
      filters.metric,
      percentile,
      activeSort.key,
      activeSort.dir,
      term,
      ratingFilter,
    ],
    initialPageParam: 0,
    initialData: reuse ? { pages: [initial], pageParams: [0] } : undefined,
    queryFn: async ({ pageParam, signal }) =>
      pageParam === 0 && reuse
        ? initial
        : getPerformance(filters, signal, "routes", {
            offset: pageParam,
            search: term,
            rating: ratingFilter,
            sort: activeSort.key,
            direction: activeSort.dir,
          }),
    getNextPageParam: (last, _pages, offset) => {
      const next = offset + last.routes.length;
      return last.routes.length && next < (last.routeCounts?.[ratingFilter] ?? 0)
        ? next
        : undefined;
    },
    enabled: paged && !pending && !searching,
    staleTime: 5 * 60_000,
  });
  const loading = paged && (searching || pages.isPending);
  const error = paged && !searching ? pages.error : null;
  const retry = () => void (pages.isFetchNextPageError ? pages.fetchNextPage() : pages.refetch());
  const { filteredRoutes, counts } = useMemo(() => {
    if (paged) {
      const batches = pages.data?.pages;
      const rows = loading ? [] : (batches?.flatMap((batch) => batch.routes) ?? []);
      return {
        filteredRoutes: [...new Map(rows.map((row) => [row.route, row])).values()],
        counts: batches?.[0]?.routeCounts ?? initial.routeCounts!,
      };
    }
    const matchedSearch = normalizedQuery
      ? routes.filter((item) => item.route.toLowerCase().includes(normalizedQuery))
      : routes;

    const nextCounts = { all: matchedSearch.length, poor: 0, "needs-improvement": 0 };
    const matchedRating = matchedSearch.filter((item) => {
      const selected = item[metricKey];
      const rating = performanceRating(selected?.sufficient ? selected.p75 : null, filters.metric);
      if (rating === "poor") nextCounts.poor += 1;
      else if (rating === "needs-improvement") nextCounts["needs-improvement"] += 1;
      if (ratingFilter === "all") return true;
      return rating === ratingFilter;
    });

    const sorted = [...matchedRating].sort((left, right) => {
      const direction = activeSort.dir === "desc" ? -1 : 1;
      if (activeSort.key === "pv") {
        return (left.pageViews - right.pageViews) * direction;
      }
      const key = activeSort.key.toLowerCase() as PerformanceMetricKey;
      const leftVal = left[key]?.[percentile] ?? null;
      const rightVal = right[key]?.[percentile] ?? null;
      if (leftVal === null && rightVal === null) return 0;
      if (leftVal === null) return 1;
      if (rightVal === null) return -1;
      return (leftVal - rightVal) * direction;
    });

    return { filteredRoutes: sorted, counts: nextCounts };
  }, [
    routes,
    normalizedQuery,
    metricKey,
    filters.metric,
    ratingFilter,
    activeSort,
    percentile,
    paged,
    loading,
    pages.data,
    initial.routeCounts,
  ]);

  const handleHeaderSort = (key: RouteSortKey) => {
    if (activeSort.key === key) {
      setSortState({
        baseMetric: filters.metric,
        key,
        dir: activeSort.dir === "desc" ? "asc" : "desc",
      });
      return;
    }
    if (key === "pv") {
      setSortState({ baseMetric: filters.metric, key: "pv", dir: "desc" });
      return;
    }
    setSortState({ baseMetric: key, key, dir: "desc" });
    onMetricChange(key);
  };

  const ratingOptions: { value: RouteRatingFilter; label: string; count: number }[] = [
    { value: "all", label: tr("全部"), count: counts.all },
    { value: "poor", label: tr("较差"), count: counts.poor },
    { value: "needs-improvement", label: tr("待优化"), count: counts["needs-improvement"] },
  ];

  const hasActiveFilter = Boolean(normalizedQuery) || ratingFilter !== "all";

  return (
    <section
      className="performance-routes card card-border bg-base-100"
      aria-label={tr("路由性能列表")}
    >
      <div className="card-body gap-3 border-b border-base-300 px-4 py-3">
        <div className="performance-routes-title flex-wrap">
          <h2 className="card-title">
            {tr("路由性能")}
            {!initial.routeCounts && routes.length >= 100 && (
              <span className="text-xs font-normal text-base-content/60">{tr("最多 100 条")}</span>
            )}
          </h2>
          <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
            <FilterMenu
              compact
              label={tr("路由筛选")}
              trigger={
                ratingFilter !== "all"
                  ? ratingOptions.find((o) => o.value === ratingFilter)?.label
                  : undefined
              }
              onClear={
                hasActiveFilter
                  ? () => {
                      setRatingFilter("all");
                      setSearch("");
                    }
                  : undefined
              }
            >
              <div role="group" aria-label={tr("按评级筛选路由")}>
                {ratingOptions.map((option) => (
                  <FilterOption
                    key={option.value}
                    name="route-rating"
                    checked={option.value === ratingFilter}
                    onChange={() => setRatingFilter(option.value)}
                  >
                    {option.label}
                    <span className="ml-auto text-xs tabular-nums text-base-content/70">
                      {option.count}
                    </span>
                  </FilterOption>
                ))}
              </div>
            </FilterMenu>
            <Input
              className="input-sm min-w-0 w-full sm:w-60 sm:max-w-[30vw]"
              leading={
                <SearchIcon className="size-3.5 shrink-0 text-base-content/70" aria-hidden="true" />
              }
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={tr("筛选路由路径…")}
              aria-label={tr("筛选路由")}
            />
          </div>
        </div>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{tr("路由")}</TableHead>
            <TableHead>
              {filters.metric}
              {tr(" P75 判定")}
            </TableHead>
            <SortableTableHead
              label="PV"
              active={activeSort.key === "pv"}
              direction={activeSort.dir}
              onSort={() => handleHeaderSort("pv")}
            />
            {performanceMetricNames.map((name) => (
              <SortableTableHead
                key={name}
                label={`${name} ${percentile.toUpperCase()}`}
                active={activeSort.key === name}
                direction={activeSort.dir}
                onSort={() => handleHeaderSort(name)}
              />
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {filteredRoutes.map((route) => {
            const selected = route[metricKey];
            const rating = performanceRating(
              selected?.sufficient ? selected.p75 : null,
              filters.metric,
            );
            return (
              <TableRow
                key={route.route}
                className="cursor-pointer"
                onClick={(event) => {
                  if (isInteractiveDescendant(event.target, event.currentTarget)) return;
                  onSelect(route.route);
                }}
              >
                <TableCell>
                  <button
                    type="button"
                    className="link link-hover min-w-24 max-w-72 text-left font-mono text-[13px] break-all whitespace-normal"
                    onClick={() => onSelect(route.route)}
                  >
                    {route.route}
                  </button>
                </TableCell>
                <TableCell>
                  <span
                    className={`badge badge-sm badge-soft ${selected?.sufficient ? ratingBadge[rating] : "badge-ghost"}`}
                  >
                    {selected?.sufficient ? ratingLabel(rating) : tr("样本不足")}
                  </span>
                </TableCell>
                <TableCell
                  className="text-right tabular-nums"
                  data-active-sort={activeSort.key === "pv" || undefined}
                >
                  {route.pageViews.toLocaleString(formatLocale)}
                </TableCell>
                {performanceMetricNames.map((name) => (
                  <MetricCell
                    key={name}
                    active={activeSort.key === name}
                    metric={route[name.toLowerCase() as PerformanceMetricKey]}
                    name={name}
                    percentile={percentile}
                  />
                ))}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {!error && !loading && paged && pages.hasNextPage && (
        <div className="flex justify-center border-t border-base-300 py-2">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={pending || pages.isFetching}
            onClick={() => void pages.fetchNextPage({ cancelRefetch: false })}
          >
            {pages.isFetchingNextPage && <span className="loading loading-spinner loading-xs" />}
            {tr("加载更多")}
          </button>
        </div>
      )}
      {error ? (
        <AsyncError
          error={error}
          title={tr("无法加载性能数据")}
          remediation={tr("当前筛选已保留；缩短时间范围后重新加载。")}
          onRetry={retry}
        />
      ) : loading ? (
        <Skeleton className="m-4 h-12" />
      ) : !filteredRoutes.length ? (
        <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
          <p className="text-sm text-base-content/70">{tr("没有匹配当前筛选条件的路由")}</p>
          {hasActiveFilter ? (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setSearch("");
                setRatingFilter("all");
              }}
            >
              {tr("重置筛选")}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function SortableTableHead({
  label,
  active,
  direction,
  onSort,
}: {
  label: string;
  active: boolean;
  direction: SortDirection;
  onSort: () => void;
}) {
  const Icon = !active ? ArrowUpDownIcon : direction === "desc" ? ArrowDownIcon : ArrowUpIcon;
  return (
    <TableHead
      className="text-right"
      data-active-sort={active || undefined}
      aria-sort={active ? (direction === "desc" ? "descending" : "ascending") : "none"}
    >
      <button
        type="button"
        onClick={onSort}
        className={cn(
          "inline-flex cursor-pointer items-center justify-end gap-1 rounded-field px-1 py-0.5 transition-colors hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
          active && "text-base-content",
        )}
      >
        <span>{label}</span>
        <Icon
          className={cn("size-3.5 shrink-0", active ? "text-primary" : "opacity-40")}
          aria-hidden="true"
        />
      </button>
    </TableHead>
  );
}

const ratingDot: Record<PerformanceRating, string> = {
  good: "status-success",
  "needs-improvement": "status-warning",
  poor: "status-error",
  unknown: "bg-base-content/25",
};

function MetricCell({
  active,
  metric,
  name,
  percentile,
}: {
  active: boolean;
  metric: Awaited<ReturnType<typeof getPerformance>>["routes"][number]["lcp"] | undefined;
  name: PerformanceMetricName;
  percentile: PerformancePercentile;
}) {
  const samples = metric?.samples ?? 0;
  const rating = performanceRating(metric?.sufficient ? metric.p75 : null, name);
  const label = rating === "unknown" && samples ? tr("样本不足") : ratingLabel(rating);
  const hint = `P75 ${label} · ${samples.toLocaleString(formatLocale)}${tr(" 样本")}`;
  return (
    <TableCell
      className="text-right tabular-nums whitespace-nowrap"
      data-active-sort={active || undefined}
      data-metric-rating={rating}
    >
      <span className={cn("tooltip", name === "TTFB" && "tooltip-left")} data-tip={hint}>
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className={cn("status size-1.5 shrink-0", ratingDot[rating])} aria-hidden="true" />
          {formatPerformanceMetric(samples ? (metric?.[percentile] ?? null) : null, name)}
          <span className="sr-only"> {hint}</span>
        </span>
      </span>
    </TableCell>
  );
}

function PerformanceSkeleton({ compact = false }: { compact?: boolean }) {
  const content = (
    <div
      data-skeleton-group=""
      aria-busy="true"
      className={compact ? "grid gap-6" : "performance-page grid gap-6"}
      aria-label={tr("正在加载性能数据")}
    >
      <div className="performance-summary">
        <div className="performance-overview-top">
          <div className="performance-summary-score card card-border bg-base-100">
            <div className="card-body gap-4">
              <div className="flex items-start justify-between gap-2">
                <div className="grid gap-1.5">
                  <Skeleton className="h-5 w-24" />
                  <Skeleton className="h-3.5 w-36" />
                </div>
                <Skeleton className="h-5 w-14 rounded-selector" />
              </div>
              <div className="flex flex-1 flex-col items-center justify-center gap-3 py-2">
                <Skeleton className="size-44 rounded-full" />
                <Skeleton className="h-3.5 w-48" />
              </div>
            </div>
          </div>
          <div className="performance-combined-card card card-border bg-base-100">
            <div className="card-body gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="grid gap-1.5">
                  <Skeleton className="h-5 w-24" />
                  <Skeleton className="h-3.5 w-44" />
                </div>
                <Skeleton className="h-8 w-44 rounded-field" />
              </div>
              <Skeleton className="h-60 w-full rounded-box" />
              <div className="flex justify-center gap-2">
                <Skeleton className="h-6 w-16 rounded-field" />
                <Skeleton className="h-6 w-16 rounded-field" />
                <Skeleton className="h-6 w-16 rounded-field" />
                <Skeleton className="h-6 w-16 rounded-field" />
                <Skeleton className="h-6 w-16 rounded-field" />
              </div>
            </div>
          </div>
        </div>
        <div className="stats stats-vertical mt-4 w-full border border-base-300 bg-base-100 lg:stats-horizontal">
          {performanceMetricNames.map((name) => (
            <div key={name} className="stat min-w-0 gap-2">
              <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-4 w-16" />
                <Skeleton className="h-5 w-12 rounded-selector" />
              </div>
              <Skeleton className="h-8 w-24" />
              <Skeleton className="h-1.5 w-full rounded-full" />
              <Skeleton className="h-3.5 w-32" />
            </div>
          ))}
        </div>
      </div>
      <div className="performance-routes card card-border bg-base-100">
        <div className="card-body gap-3 border-b border-base-300 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid gap-1.5">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-3.5 w-56" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Skeleton className="h-8 w-48 rounded-field" />
              <Skeleton className="h-8 w-44 rounded-field" />
              <Skeleton className="h-8 w-28 rounded-field" />
            </div>
          </div>
        </div>
        <div className="grid gap-3 p-4">
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="grid grid-cols-7 items-center gap-4 py-1.5">
              <Skeleton className="col-span-2 h-4 w-40" />
              <Skeleton className="h-5 w-14 rounded-selector" />
              <Skeleton className="ml-auto h-4 w-12" />
              <Skeleton className="ml-auto h-4 w-16" />
              <Skeleton className="ml-auto h-4 w-16" />
              <Skeleton className="ml-auto h-4 w-14" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
  return compact ? content : <ConsolePage width="fluid">{content}</ConsolePage>;
}

function subscribeLocation(callback: () => void) {
  window.addEventListener("popstate", callback);
  window.addEventListener("openrum:urlchange", callback);
  return () => {
    window.removeEventListener("popstate", callback);
    window.removeEventListener("openrum:urlchange", callback);
  };
}

function formatRange(from: Date, to: Date) {
  const format = (value: Date) =>
    value.toLocaleString(formatLocale, {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  return `${format(from)} – ${format(to)}`;
}
