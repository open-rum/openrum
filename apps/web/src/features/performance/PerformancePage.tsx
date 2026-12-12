import { tr } from "@/i18n/performance";
import { formatLocale } from "@/i18n";
import { lazy, Suspense, useMemo, useState, useSyncExternalStore } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
  type PerformanceMetricName,
} from "@/lib/api/performance";
import type { Project } from "@/lib/api/projects";
import { useRouteProject } from "@/lib/projects/useRouteProject";
import { keepTimePreset } from "@/lib/filters/timeRange";
import { useMinuteClock } from "@/lib/filters/useMinuteClock";
import { MockDataNotice } from "@/components/dev/MockDataNotice";
import {
  MOCK_DATA_AVAILABLE,
  MockDataContext,
  appendDevMockParams,
  useDevMockState,
} from "@/components/dev/mockData";
import { mockPerformance } from "./mockPerformance";
import { PercentileSelect } from "./PerformanceControls";
import { RouteDetail } from "./RouteDetail";
import { previousRange } from "./routeDetailModel";
import { PerformanceMethodologyNote, PerformanceOverview } from "./PerformanceOverview";
import { performanceRating, ratingBadge, ratingLabel, type PerformanceRating } from "./score";
import "./performance.css";

// Development-only shortcut to the dev-data dialog with the web-vitals preset. The lazy import
// sits inside the branch so a production bundle carries no reference to the generator.
const DevDataQuickEntry =
  import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE !== "true"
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
  return <ProjectPerformance key={project.id} project={project} />;
}

function ProjectPerformance({ project }: { project: Project }) {
  const search = useSyncExternalStore(
    subscribeLocation,
    () => window.location.search,
    () => "",
  );
  const minute = useMinuteClock();
  const filters = useMemo(
    () => defaultPerformanceFilters(project.id, new URLSearchParams(search)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `minute` rolls a relative range
    [project.id, search, minute],
  );
  const {
    enabled: mock,
    setEnabled: setMock,
    hidden: mockHidden,
    setHidden: setMockHidden,
  } = useDevMockState();
  const query = useQuery({
    queryKey: [
      mock ? "performance-mock" : "performance",
      project.id,
      serializePerformanceFilters(filters).toString(),
    ],
    queryFn: ({ signal }) =>
      MOCK_DATA_AVAILABLE && mock
        ? Promise.resolve(mockPerformance(filters))
        : getPerformance(filters, signal),
    placeholderData: keepPreviousData,
  });
  // The route detail compares against the window of the same length just before this one.
  const previousFilters = useMemo(
    () => (filters.route ? { ...filters, ...previousRange(filters.from, filters.to) } : null),
    [filters],
  );
  const previous = useQuery({
    queryKey: [
      mock ? "performance-mock" : "performance",
      project.id,
      "previous",
      previousFilters ? serializePerformanceFilters(previousFilters).toString() : "",
    ],
    queryFn: ({ signal }) =>
      MOCK_DATA_AVAILABLE && mock
        ? Promise.resolve(mockPerformance(previousFilters!, { previous: true }))
        : getPerformance(previousFilters!, signal),
    enabled: Boolean(previousFilters),
  });
  const update = (patch: Partial<PerformanceFilters>) => {
    const parameters = serializePerformanceFilters({ ...filters, ...patch });
    if (patch.from === undefined && patch.to === undefined) {
      keepTimePreset(parameters, new URLSearchParams(window.location.search));
    }
    window.history.pushState(
      {},
      "",
      appendDevMockParams(`${window.location.pathname}?${parameters}`, mock, mockHidden),
    );
    window.dispatchEvent(new Event("openrum:urlchange"));
  };
  const percentile = filters.percentile ?? "p75";
  const hasSamples = query.data?.summary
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
      );
  return (
    <MockDataContext.Provider value={mock}>
      <ConsolePage width="fluid">
        <ConsolePageHeader
          // A route detail takes the route as its title; the breadcrumb returns to the list.
          title={
            filters.route ? (
              <span className="font-mono break-all">{filters.route}</span>
            ) : (
              tr("真实用户性能")
            )
          }
          documentTitle={
            filters.route ? tr("{0} · 真实用户性能", filters.route) : tr("真实用户性能")
          }
          breadcrumbs={
            filters.route
              ? [
                  {
                    label: tr("真实用户性能"),
                    href: appendDevMockParams(
                      `${window.location.pathname}?${serializePerformanceFilters({ ...filters, route: undefined })}`,
                      mock,
                      mockHidden,
                    ),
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
              : filters.route
                ? undefined
                : tr("基于真实访问的 Core Web Vitals 汇总整体评分与各路由性能表现。")
          }
          titleAside={
            DevDataQuickEntry && !mockHidden ? (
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
            ) : null
          }
          // One percentile for the whole page: trend, vitals, routes and route detail.
          actions={
            <PercentileSelect
              value={percentile}
              onChange={(percentile) => update({ percentile })}
            />
          }
        />
        <MockDataNotice
          enabled={mock}
          onChange={setMock}
          hidden={mockHidden}
          onHide={() => setMockHidden(true)}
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
          {query.data?.detail ? (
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
                summary={query.data.summary}
                trend={query.data.trend}
                range={query.data}
                percentile={percentile}
              />
              <RoutesTable
                filters={filters}
                routes={query.data.routes}
                onSelect={(route) => update({ route })}
                onMetricChange={(metric) => update({ metric })}
              />
              <PerformanceMethodologyNote summary={query.data.summary} />
            </>
          ) : null}
          {query.data && !hasSamples ? (
            <div className="card card-border bg-base-100">
              <EmptyState
                icon={ActivityIcon}
                title={tr("当前范围没有性能样本")}
                description={tr(
                  "当前时间与环境下没有可查询的性能样本。请调整范围或检查 Web Vitals 采集；历史原始样本也可能已超过保留期，不能据此判断性能良好。",
                )}
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    {filters.route ? (
                      <button className="btn btn-sm" onClick={() => update({ route: undefined })}>
                        {tr("查看全部路由")}
                      </button>
                    ) : null}
                    <a
                      className="btn btn-sm btn-outline"
                      href={`/projects/${encodeURIComponent(project.id)}/onboarding`}
                    >
                      {tr("检查性能采集")}
                    </a>
                  </div>
                }
              />
            </div>
          ) : null}
        </ConsolePageContent>
      </ConsolePage>
    </MockDataContext.Provider>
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
  routes,
  onSelect,
  onMetricChange,
}: {
  filters: PerformanceFilters;
  routes: Awaited<ReturnType<typeof getPerformance>>["routes"];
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

  const { filteredRoutes, counts } = useMemo(() => {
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
  }, [routes, normalizedQuery, metricKey, filters.metric, ratingFilter, activeSort, percentile]);

  const handleMetricSelect = (next: PerformanceMetricName) => {
    setSortState({ baseMetric: next, key: next, dir: "desc" });
    onMetricChange(next);
  };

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

  const sortSummary =
    activeSort.key === "pv"
      ? tr("按 PV {0}", activeSort.dir === "desc" ? tr("从高到低") : tr("从低到高"))
      : tr(
          "按 {0} {1} {2}",
          activeSort.key,
          percentile.toUpperCase(),
          activeSort.dir === "desc" ? tr("从慢到快") : tr("从快到慢"),
        );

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
      <div className="card-body gap-3 border-b border-base-300 pb-4">
        <div className="performance-routes-title flex-wrap">
          <div>
            <h2 className="card-title">{tr("路由性能")}</h2>
            <p className="mt-0.5 text-xs text-base-content/70">
              {sortSummary}
              {tr(" · 最多 100 条 · 点击路由行查看趋势与慢样本")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="input input-sm flex w-full items-center gap-2 sm:w-52">
              <SearchIcon className="size-3.5 shrink-0 text-base-content/60" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={tr("筛选路由路径…")}
                aria-label={tr("筛选路由")}
                className="min-w-0 grow"
              />
            </label>
            <div className="join" role="group" aria-label={tr("按评级筛选路由")}>
              {ratingOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={cn(
                    "btn btn-sm join-item font-normal",
                    ratingFilter === option.value
                      ? "btn-active font-medium"
                      : "btn-ghost border border-base-300",
                  )}
                  aria-pressed={ratingFilter === option.value}
                  onClick={() => setRatingFilter(option.value)}
                >
                  {option.label}
                  <span className="text-xs tabular-nums text-base-content/70">{option.count}</span>
                </button>
              ))}
            </div>
            <Select
              value={filters.metric}
              onValueChange={(value) => handleMetricSelect(value as PerformanceMetricName)}
            >
              <SelectTrigger aria-label={tr("路由排序指标")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {performanceMetricNames.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>
      {filteredRoutes.length ? (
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
                      className="link link-hover max-w-72 text-left font-mono text-[13px] break-all whitespace-normal"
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
                  <TableCell className="text-right tabular-nums">
                    {route.pageViews.toLocaleString(formatLocale)}
                  </TableCell>
                  {performanceMetricNames.map((name) => {
                    const cellMetric = route[name.toLowerCase() as PerformanceMetricKey];
                    const cellRating = performanceRating(
                      cellMetric?.sufficient ? cellMetric.p75 : null,
                      name,
                    );
                    const isPrimaryMetric = name === filters.metric;
                    const isPoorOffColumn =
                      !isPrimaryMetric && Boolean(cellMetric?.sufficient && cellRating === "poor");
                    return (
                      <MetricCell
                        key={name}
                        metric={cellMetric}
                        name={name}
                        percentile={percentile}
                        tone={
                          isPrimaryMetric && cellMetric?.sufficient
                            ? ratingText[cellRating]
                            : isPoorOffColumn
                              ? "text-error"
                              : undefined
                        }
                        poorIndicator={isPoorOffColumn}
                      />
                    );
                  })}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      ) : (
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
      )}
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

const ratingText: Record<PerformanceRating, string | undefined> = {
  good: undefined,
  "needs-improvement": "text-warning",
  poor: "text-error",
  unknown: undefined,
};

function MetricCell({
  metric,
  name,
  percentile,
  tone,
  poorIndicator = false,
}: {
  metric: Awaited<ReturnType<typeof getPerformance>>["routes"][number]["lcp"] | undefined;
  name: string;
  percentile: PerformancePercentile;
  tone?: string;
  poorIndicator?: boolean;
}) {
  return (
    <TableCell
      className="text-right tabular-nums"
      data-metric-rating={poorIndicator ? "poor" : undefined}
    >
      <strong
        className={cn("inline-flex items-center justify-end gap-1.5", tone)}
        title={poorIndicator ? tr("{0} P75 较差", name) : undefined}
      >
        {poorIndicator ? (
          <span
            className="status status-error shrink-0"
            aria-hidden="true"
            data-poor-indicator=""
          />
        ) : null}
        {formatPerformanceMetric(metric?.[percentile] ?? null, name)}
      </strong>
      <small className="block text-base-content/70">
        {metric?.samples ?? 0}
        {tr(" 样本")}
      </small>
    </TableCell>
  );
}

function PerformanceSkeleton({ compact = false }: { compact?: boolean }) {
  const content = (
    <div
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
        <div className="card-body gap-3 border-b border-base-300 pb-4">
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
