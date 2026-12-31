import { FilterMenu, FilterOption, FilterRow } from "@/components/filters/FilterMenu";
import { tr as common } from "@/i18n";
import { MonitoringEmpty } from "@/components/ui/MonitoringEmpty";
import { tr } from "@/i18n/network";
import { formatLocale } from "@/i18n";
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";
import { useInfiniteQuery, useQuery, type Query } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import {
  ArrowDownIcon,
  CircleHelpIcon,
  CopyIcon,
  FileCode2Icon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { AsyncError } from "@/components/ui/AsyncState";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import {
  periodChange,
  changeTone,
  formatChange,
  type MetricDirection,
} from "@/lib/charts/comparison";
import { cn } from "@/lib/utils";
import { DonutDistribution } from "@/components/charts/DonutDistribution";
import { categoryColor } from "@/lib/charts/palette";
import { ChartCard, ChartInfo } from "@/components/charts/ChartCard";
import { PlotChart } from "@/components/charts/PlotChart";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import {
  ConsoleFilterBar,
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
} from "@/components/layout/ConsolePage";
import {
  KpiGridSkeleton,
  PageHeaderSkeleton,
  SkeletonGroup,
  TableCardSkeleton,
} from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { Project } from "@/lib/api/projects";
import { countryLabel } from "@/features/filters/dimensionLabels";
import {
  defaultResourceFilters,
  formatResourceBytes,
  formatResourceDuration,
  formatResourcePercent,
  getResourceOverview,
  getResources,
  minimumResourceSamples,
  RESOURCE_MAX_PAGE,
  RESOURCE_PAGE_SIZE,
  resourceFailurePercent,
  resourceSamplingNote,
  resourceURLParts,
  effectiveResourceSampleRate,
  resourceSortLabels,
  getResourceComparison,
  type ResourceComparison,
  resourceTypeLabels,
  resourceTypeLabel,
  resourceTypes,
  serializeResourceFilters,
  type ResourceFilters,
  type ResourceOverview,
  type ResourceRow,
  type ResourceSampleKind,
  type ResourceSort,
  type ResourceType,
} from "@/lib/api/resources";
import { keepTimePreset } from "@/lib/filters/timeRange";
import { useMinuteClock } from "@/lib/filters/useMinuteClock";
import { useRouteProject } from "@/lib/projects/useRouteProject";
import { resourceLatencyPlot, resourceLoadsPlot, type ResourceTrendRange } from "./plotData";
import { ResourceTypeBadge, ResourceTypeIcon } from "./ResourceTypeIcon";
import {
  transferLevel,
  formatFailurePercent,
  cacheLevel,
  durationLevel,
  failureLevel,
} from "./resourceLevels";
import { ResourceDetail } from "./ResourceDetail";
import { writeClipboardText } from "@/lib/clipboard";

export function ResourcesPage() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const { project, isLoading } = useRouteProject(projectId);
  if (isLoading) return <ResourceSkeleton />;
  if (!project)
    return (
      <EmptyState
        icon={FileCode2Icon}
        title={tr("尚未接入项目")}
        description={tr("创建项目并接入 SDK 后，即可分析静态资源。")}
      />
    );
  return <ProjectResources key={project.id} project={project} />;
}

function ProjectResources({ project }: { project: Project }) {
  const search = useSyncExternalStore(
    subscribeLocation,
    () => window.location.search,
    () => "",
  );
  const minute = useMinuteClock(5);
  // Keep the comparison and overview cache keys stable while navigating the list.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- advance only on five-minute ticks
  const now = useMemo(() => new Date(), [minute]);
  const filters = useMemo(
    () => defaultResourceFilters(project.id, new URLSearchParams(search), now),
    [project.id, search, now],
  );
  const scope = [
    project.id,
    filters.from.toISOString(),
    filters.to.toISOString(),
    filters.environment,
    filters.type,
    filters.search,
  ];
  const overview = useQuery({
    queryKey: ["resources-overview", ...scope, filters.country],
    queryFn: ({ signal }) => getResourceOverview(filters, signal),
    placeholderData: sameProject(project.id),
  });
  const comparison = useQuery({
    queryKey: ["resources-comparison", ...scope, filters.country],
    queryFn: ({ signal }) => getResourceComparison(filters, signal),
    enabled: !overview.isPlaceholderData && !!overview.data?.summary.loads,
    retry: false,
  });
  const list = useInfiniteQuery({
    queryKey: ["resources", ...scope, filters.sort, filters.onlyFailed, filters.page],
    initialPageParam: filters.page,
    queryFn: ({ signal, pageParam }) => getResources({ ...filters, page: pageParam }, signal),
    getNextPageParam: (last, _pages, page) =>
      page < RESOURCE_MAX_PAGE &&
      last.resources.length === RESOURCE_PAGE_SIZE &&
      last.offset + last.resources.length < last.total
        ? page + 1
        : undefined,
    placeholderData: sameProject(project.id),
    staleTime: 5 * 60_000,
  });
  const resources = useMemo(() => {
    const rows = list.data?.pages.flatMap((page) => page.resources) ?? [];
    return [...new Map(rows.map((row) => [row.type + ":" + row.url, row])).values()];
  }, [list.data]);
  const lastPage = list.data?.pages.at(-1);
  const update = (patch: Partial<ResourceFilters>) => {
    const parameters = serializeResourceFilters({ ...filters, ...patch });
    if (patch.from === undefined && patch.to === undefined) {
      keepTimePreset(parameters, new URLSearchParams(window.location.search));
    }
    window.history.pushState({}, "", `${window.location.pathname}?${parameters}`);
    window.dispatchEvent(new Event("openrum:urlchange"));
  };
  // Any change to what is listed starts again at the first page.
  const refine = (patch: Partial<ResourceFilters>) =>
    update({ page: 1, url: undefined, selectedType: undefined, sample: undefined, ...patch });
  const clearFilters = () =>
    refine({ type: undefined, country: undefined, search: undefined, onlyFailed: false });
  // Opens a resource's drawer; `sample` is the tab its origin implies.
  const open = (row: ResourceRow, sample?: ResourceSampleKind) =>
    update({ url: row.url, selectedType: row.type as ResourceType, sample });
  const effectiveRate = effectiveResourceSampleRate(project);
  const range: ResourceTrendRange | undefined = overview.data
    ? {
        from: overview.data.from,
        to: overview.data.to,
        intervalSeconds: overview.data.intervalSeconds,
      }
    : undefined;
  const selected =
    filters.url && filters.selectedType
      ? resources.find((row) => row.url === filters.url && row.type === filters.selectedType)
      : undefined;
  const sortButton = (sort: ResourceSort, label: string) => (
    <button
      type="button"
      className="apis-sort-button"
      title={resourceSortLabels[sort]}
      data-active={filters.sort === sort || undefined}
      onClick={() => refine({ sort })}
    >
      {label}
      <ArrowDownIcon aria-hidden="true" />
    </button>
  );
  const sortableHead = (sort: ResourceSort, label: string) => (
    <TableHead className="apis-number" aria-sort={filters.sort === sort ? "descending" : undefined}>
      {sortButton(sort, label)}
    </TableHead>
  );
  return (
    <ConsolePage width="fluid" className="[--page-gap:1rem]">
      <ConsolePageHeader
        title={tr("静态资源")}
        titleAside={
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="btn btn-ghost btn-circle btn-xs text-base-content/65"
                aria-label={tr("采样说明")}
              >
                <CircleHelpIcon className="size-4" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" aria-label={tr("采样说明")} data-sampling-note="">
              <p className="leading-relaxed">
                {resourceSamplingNote(project)}
                {tr("失败率为估算值；fetch 与 XHR 请求在「API」中分析。")}
              </p>
              <Link
                to="/settings/project/$projectId/sampling"
                params={{ projectId: project.id }}
                className="link link-hover whitespace-nowrap"
              >
                {tr("调整采样率 →")}
              </Link>
            </PopoverContent>
          </Popover>
        }
      />
      <ConsoleFilterBar
        variant="search"
        primary={
          <FilterRow>
            <FilterMenu
              label={tr("资源筛选")}
              trigger={
                filters.type
                  ? resourceTypeLabels[filters.type]
                  : filters.country
                    ? countryLabel(filters.country)
                    : undefined
              }
              count={Number(!!filters.type) + Number(!!filters.country)}
              onClear={
                filters.type || filters.country || filters.search
                  ? () => refine({ type: undefined, country: undefined, search: undefined })
                  : undefined
              }
            >
              <div role="group" aria-label={tr("资源类型")} className="grid grid-cols-2 gap-x-2">
                <FilterOption
                  name="resource-type"
                  checked={!filters.type}
                  onChange={() => refine({ type: undefined })}
                >
                  {tr("全部")}
                </FilterOption>
                {resourceTypes.map((type) => (
                  <FilterOption
                    name="resource-type"
                    key={type}
                    checked={filters.type === type}
                    onChange={() => refine({ type })}
                  >
                    <ResourceTypeIcon type={type} />
                    {resourceTypeLabels[type]}
                  </FilterOption>
                ))}
              </div>
              {filters.country ? (
                <span className="badge badge-soft badge-primary gap-1" data-country-filter="">
                  {tr("地区：")}
                  {countryLabel(filters.country)}
                  <button
                    type="button"
                    className="cursor-pointer"
                    aria-label={tr("清除地区筛选")}
                    onClick={() => refine({ country: undefined })}
                  >
                    <XIcon className="size-3.5" aria-hidden="true" />
                  </button>
                </span>
              ) : null}
            </FilterMenu>{" "}
            <SearchField
              value={filters.search ?? ""}
              onSubmit={(value) => refine({ search: value || undefined })}
            />
          </FilterRow>
        }
      />
      <ConsolePageContent className="grid gap-6">
        {overview.isLoading ? <ResourceSkeleton compact /> : null}
        {overview.error ? (
          <AsyncError
            error={overview.error}
            title={tr("静态资源数据加载失败")}
            remediation={tr("当前筛选已保留；缩短范围或稍后重新加载。")}
            onRetry={() => void overview.refetch()}
          />
        ) : null}
        {overview.data &&
        range &&
        (overview.data.summary.loads || overview.data.summary.failures) ? (
          <ResourceOverviewSection
            overview={overview.data}
            previous={
              !overview.isPlaceholderData &&
              overview.data.summary.loads &&
              comparison.data?.summary.loads
                ? comparison.data.summary
                : undefined
            }
            range={range}
            effectiveRate={effectiveRate}
            country={filters.country}
            onSelect={open}
          />
        ) : null}
        {list.error && !list.isFetchNextPageError ? (
          <AsyncError
            error={list.error}
            title={tr("资源列表加载失败")}
            remediation={tr("当前筛选已保留；缩短范围或稍后重新加载。")}
            onRetry={() => void list.refetch()}
          />
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{tr("静态资源列表")}</h2>
          <label className="label cursor-pointer gap-2 text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={filters.onlyFailed}
              onChange={(event) => refine({ onlyFailed: event.target.checked })}
            />
            {tr("仅看失败")}
          </label>
        </div>
        {resources.length > 0 && filters.country ? (
          <p className="text-sm text-base-content/70" data-country-note="">
            {tr(
              "资源列表与最慢、失败最多的资源按资源地址汇总，不随地区筛选；打开资源后，加载记录只显示",
            )}
            {countryLabel(filters.country)}
            {tr("。")}
          </p>
        ) : null}
        {resources.length ? (
          <section className="apis-table resources-table" aria-label={tr("静态资源列表")}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tr("类型")}</TableHead>
                  <TableHead>{tr("资源地址")}</TableHead>
                  {sortableHead("loads", tr("加载次数"))}
                  <TableHead
                    className="apis-number"
                    aria-sort={
                      filters.sort === "failureRate" || filters.sort === "failures"
                        ? "descending"
                        : undefined
                    }
                  >
                    {sortButton("failureRate", tr("失败率"))}
                    <span className="mr-1 text-base-content/40">/</span>
                    {sortButton("failures", tr("失败次数"))}
                  </TableHead>
                  {sortableHead("p75Duration", "P75")}
                  {sortableHead("p95Duration", "P95")}
                  {sortableHead("avgTransferSize", tr("平均传输"))}
                  <TableHead className="apis-number">{tr("缓存命中率")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {resources.map((row) => (
                  <TableRow
                    key={`${row.type}:${row.url}`}
                    tabIndex={0}
                    className="cursor-pointer"
                    aria-label={tr("查看 {0} 的加载记录", row.url)}
                    onClick={() => open(row)}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      open(row);
                    }}
                  >
                    <TableCell>
                      <ResourceTypeBadge type={row.type} />
                    </TableCell>
                    <TableCell>
                      <ResourceURL
                        url={row.url}
                        host={row.host}
                        onHost={(host) => refine({ search: host })}
                      />
                    </TableCell>
                    <TableCell className="apis-number">
                      <span
                        title={tr("由 {0} 个采样事件估算", row.loads.toLocaleString(formatLocale))}
                      >
                        {Math.round(row.estimated).toLocaleString(formatLocale)}
                      </span>
                    </TableCell>
                    <TableCell className="apis-number">
                      <FailureRate stats={row} />
                    </TableCell>
                    <TableCell className="apis-number">
                      <span data-level={durationLevel(row.p75)}>
                        {formatResourceDuration(row.p75)}
                      </span>
                    </TableCell>
                    <TableCell className="apis-number font-semibold">
                      <span data-level={durationLevel(row.p95)}>
                        {formatResourceDuration(row.p95)}
                      </span>
                      {row.sufficient ? null : (
                        <small
                          className="apis-insufficient"
                          title={tr(
                            "成功加载的样本少于 {0} 次，分位数波动较大",
                            minimumResourceSamples,
                          )}
                        >
                          {tr("样本不足")}
                        </small>
                      )}
                    </TableCell>
                    <TableCell className="apis-number">
                      <span data-level={transferLevel(row.avgTransferBytes)}>
                        {formatResourceBytes(row.avgTransferBytes)}
                      </span>
                    </TableCell>
                    <TableCell className="apis-number">
                      <span
                        data-cache={cacheLevel(row.cacheHitRate)}
                        data-level={
                          row.cacheHitRate !== null &&
                          row.cacheHitRate < 0.2 &&
                          row.sizedLoads >= minimumResourceSamples
                            ? "warning"
                            : undefined
                        }
                      >
                        {formatResourcePercent(
                          row.cacheHitRate === null ? null : row.cacheHitRate * 100,
                          1,
                        )}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {list.isFetchNextPageError ? (
              <AsyncError
                error={list.error}
                title={tr("资源列表加载失败")}
                remediation={tr("当前筛选已保留；缩短范围或稍后重新加载。")}
                onRetry={() => void list.fetchNextPage()}
              />
            ) : list.hasNextPage ? (
              <div className="flex justify-center border-t border-base-300 py-2">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={list.isFetching || list.isPlaceholderData}
                  onClick={() => void list.fetchNextPage({ cancelRefetch: false })}
                >
                  {list.isFetchingNextPage && (
                    <span className="loading loading-spinner loading-xs" />
                  )}
                  {tr("加载更多")}
                </button>
              </div>
            ) : lastPage &&
              lastPage.offset + lastPage.resources.length < lastPage.total &&
              lastPage.offset >= (RESOURCE_MAX_PAGE - 1) * RESOURCE_PAGE_SIZE ? (
              <p className="apis-truncated">{tr("已达到查询上限，请缩小时间范围或搜索资源。")}</p>
            ) : null}
          </section>
        ) : null}
        {list.data && !resources.length && filters.page > 1 ? (
          // A page past the end, after the data or the range moved on.
          <div className="card card-border bg-base-100">
            <EmptyState
              illustration="search"
              icon={FileCode2Icon}
              title={tr("第 {0} 页没有资源", filters.page)}
              description={tr(
                "当前筛选共 {0} 个资源，可返回第一页查看。",
                list.data.pages[0].total.toLocaleString(formatLocale),
              )}
            />
            <div className="card-actions justify-center px-6 pb-6">
              <Button variant="outline" onClick={() => update({ page: 1 })}>
                {tr("返回第一页")}
              </Button>
            </div>
          </div>
        ) : null}
        {list.data && !resources.length && filters.page === 1 && !list.error ? (
          <MonitoringEmpty
            icon={FileCode2Icon}
            {...(filters.search || filters.type || filters.onlyFailed
              ? {
                  onClear: clearFilters,
                  ...(filters.onlyFailed &&
                  !filters.country &&
                  !overview.isPlaceholderData &&
                  overview.data?.summary.loads &&
                  !overview.data.summary.failures
                    ? {
                        illustration: "clear",
                        title: common("未发现加载失败"),
                        description: common("当前范围内有加载记录，未发现失败。"),
                      }
                    : {}),
                }
              : {
                  title: tr("当前范围没有静态资源记录"),
                  projectId: project.id,
                  setupLabel: tr("检查项目接入"),
                })}
          />
        ) : null}
        {filters.url && filters.selectedType ? (
          <ResourceDetail
            key={`${filters.selectedType}:${filters.url}`}
            filters={filters}
            resource={{ url: filters.url, type: filters.selectedType }}
            row={selected}
            onClose={() => update({ url: undefined, selectedType: undefined, sample: undefined })}
          />
        ) : null}
      </ConsolePageContent>
    </ConsolePage>
  );
}

function ResourceOverviewSection({
  overview,
  previous,
  range,
  effectiveRate,
  country,
  onSelect,
}: {
  overview: ResourceOverview;
  previous?: ResourceComparison;
  range: ResourceTrendRange;
  /** The share of successful loads the SDK keeps, for the charts' explanations. */
  effectiveRate: number;
  country?: string;
  onSelect: (row: ResourceRow, sample?: ResourceSampleKind) => void;
}) {
  const { summary, trend } = overview;
  const ratePercent = `${Math.round(effectiveRate * 1000) / 10}%`;
  const loads = useMemo(() => resourceLoadsPlot(trend, range), [trend, range]);
  const latency = useMemo(() => resourceLatencyPlot(trend, range), [trend, range]);
  return (
    <section className="api-overview @container" aria-label={tr("静态资源概览")}>
      <div
        className="flex flex-wrap gap-px overflow-hidden rounded-box border border-base-300 bg-base-300"
        data-resource-summary=""
      >
        <SummaryCard
          label={tr("加载次数（估算）")}
          value={summary.estimated}
          previous={previous?.estimated}
          direction="neutral"
          format={(value) => Math.round(value).toLocaleString(formatLocale)}
          note={
            summary.loads
              ? tr(
                  "{0} 个资源 · {1} 个样本",
                  summary.resources.toLocaleString(formatLocale),
                  summary.loads.toLocaleString(formatLocale),
                )
              : tr("暂无加载样本")
          }
        />
        <SummaryCard
          label={tr("失败率（估算）")}
          value={summary.failureRate}
          previous={previous?.failureRate}
          direction="down"
          ratio
          format={(value) => formatFailurePercent(value * 100)}
          level={failureLevel(resourceFailurePercent(summary))}
          note={
            summary.failureRate === null && summary.failures
              ? tr(
                  "{0} 次加载失败 · 暂无成功加载样本，无法估算",
                  summary.failures.toLocaleString(formatLocale),
                )
              : tr("{0} 次失败", summary.failures.toLocaleString(formatLocale))
          }
        />
        <SummaryCard
          label={tr("P95 耗时")}
          value={summary.p95}
          previous={previous?.p95}
          direction="down"
          format={formatResourceDuration}
          level={durationLevel(summary.p95)}
          note={tr("P75 {0} · 仅成功加载", formatResourceDuration(summary.p75))}
        />
        <SummaryCard
          label={tr("平均传输大小")}
          value={summary.avgTransferBytes}
          previous={previous?.avgTransferBytes}
          direction="down"
          format={formatResourceBytes}
          note={
            summary.avgTransferBytes === null
              ? tr("暂无可判定样本")
              : tr(
                  "采样合计 {0}",
                  summary.transferBytes >= 1024 ** 3
                    ? `${(summary.transferBytes / 1024 ** 3).toFixed(1)} GB`
                    : formatResourceBytes(summary.transferBytes),
                )
          }
        />
        <SummaryCard
          label={tr("缓存命中率")}
          value={summary.cacheHitRate}
          previous={previous?.cacheHitRate}
          direction="up"
          ratio
          format={(value) => formatResourcePercent(value * 100, 1)}
          note={
            !summary.sizedLoads
              ? tr("暂无可判定样本")
              : tr(
                  "命中 {0} / {1}",
                  summary.cacheHits.toLocaleString(formatLocale),
                  summary.sizedLoads.toLocaleString(formatLocale),
                )
          }
        />
      </div>
      {summary.loads > 0 ? (
        <>
          <div className="api-charts">
            <ChartCard
              id="resource-loads-title"
              title={tr("加载次数与失败率")}
              info={
                <>
                  <p>
                    {tr("成功加载按 ")}
                    {ratePercent} {tr("的有效采样率折算为估算次数，失败率（估算）读右侧坐标轴。")}
                  </p>
                  <p>
                    {tr("加载失败的资源按错误采样率上报，与静态资源采样率无关。")}
                    {country ? tr("当前仅含 {0}。", countryLabel(country)) : ""}
                    {loads.edgeNote ? tr("浅色柱和虚线表示未满周期的数据。") : ""}
                  </p>
                </>
              }
            >
              <PlotChart data={loads} view="line" title={tr("加载次数与失败率")} compact />
            </ChartCard>
            <ChartCard
              id="resource-latency-title"
              title={tr("加载耗时")}
              info={
                <p>
                  {tr(
                    "按 {0} 有效采样率采集的成功加载的 P75 与 P95 耗时，各时间桶独立计算分位数。",
                    ratePercent,
                  )}
                  {latency.edgeNote ? `${latency.edgeNote}${tr("。")}` : ""}
                </p>
              }
            >
              <PlotChart data={latency} view="line" title={tr("加载耗时")} compact />
            </ChartCard>
            <TypeBreakdown overview={overview} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <TopList
              title={tr("最慢的资源")}
              description={tr(
                "按 P95 耗时排序，仅含成功样本不少于 {0} 次的资源。",
                minimumResourceSamples,
              )}
              rows={overview.topSlow}
              measure={(row) => row.p95 ?? 0}
              value={(row) => formatResourceDuration(row.p95)}
              level={(row) => durationLevel(row.p95)}
              empty={tr("暂无样本充足的资源。")}
              onSelect={(row) => onSelect(row, "slow")}
            />
            <TopList
              title={tr("失败最多的资源")}
              description={tr("按失败次数排序。")}
              rows={overview.topFailing}
              measure={(row) => row.failures}
              value={(row) => tr("{0} 次", row.failures.toLocaleString(formatLocale))}
              level={(row) => (row.failures ? "danger" : "zero")}
              empty={tr("这段时间没有资源加载失败。")}
              onSelect={(row) => onSelect(row, "failed")}
            />
          </div>
        </>
      ) : null}
    </section>
  );
}

function TypeBreakdown({ overview }: { overview: ResourceOverview }) {
  return (
    <ChartCard
      id="resource-types-title"
      title={tr("资源类型")}
      className="resource-types"
      info={<p>{tr("各类型的估算加载次数占比与失败率。")}</p>}
    >
      <DonutDistribution
        compact
        title={tr("资源类型")}
        data={{
          kind: "categories",
          empty: !overview.types.length,
          note: "",
          series: [
            {
              key: "loads",
              label: tr("加载次数"),
              unit: "count",
              color: categoryColor(0),
              ink: categoryColor(0),
            },
          ],
          rows: overview.types.map((item) => ({
            label: resourceTypeLabel(item.type),
            loads: Math.round(item.estimated),
          })),
        }}
        legendDetail={(index) => {
          const rate = resourceFailurePercent(overview.types[index]);
          return (
            <small className="tabular-nums text-base-content/65" title={tr("失败率（估算）")}>
              {tr("失败率")} {formatFailurePercent(rate)}
            </small>
          );
        }}
      />
    </ChartCard>
  );
}

function TopList({
  title,
  description,
  rows,
  measure,
  value,
  level,
  empty,
  onSelect,
}: {
  title: string;
  description: string;
  rows: ResourceRow[];
  measure: (row: ResourceRow) => number;
  value: (row: ResourceRow) => string;
  level: (row: ResourceRow) => string;
  empty: string;
  onSelect: (row: ResourceRow) => void;
}) {
  const max = Math.max(0, ...rows.map(measure));
  return (
    <section className="card card-border card-sm bg-base-100" aria-label={title}>
      <div className="card-body gap-1">
        <div className="flex items-center gap-1">
          <h2 className="card-title text-sm">{title}</h2>
          <ChartInfo>{description}</ChartInfo>
        </div>
        {rows.length ? (
          <ul className="resource-top-list">
            {rows.map((row, index) => {
              const parts = resourceURLParts(row.url);
              return (
                <li key={`${row.type}:${row.url}`}>
                  <button type="button" title={row.url} onClick={() => onSelect(row)}>
                    <span className="text-xs tabular-nums text-base-content/55">{index + 1}</span>
                    <ResourceTypeIcon type={row.type} />
                    <span className="resource-top-list__name">
                      <span>{parts.name}</span>
                      <small>{row.host || parts.host}</small>
                    </span>
                    <span
                      aria-hidden="true"
                      className="h-1.5 overflow-hidden rounded-full bg-base-200"
                    >
                      <span
                        className={cn(
                          "block h-full rounded-full",
                          level(row) === "danger" ? "bg-error" : "bg-primary",
                        )}
                        style={{ width: (max ? (measure(row) / max) * 100 : 0) + "%" }}
                      />
                    </span>
                    <span className="resource-top-list__value" data-level={level(row)}>
                      {value(row)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-base-content/70">{empty}</p>
        )}
      </div>
    </section>
  );
}

/**
 * A resource's address in two lines: the file name first, the host (first party or CDN)
 * underneath. The full URL is the tooltip and can be copied.
 */
function ResourceURL({
  url,
  host,
  onHost,
}: {
  url: string;
  host: string;
  /** Narrows the list to the host (first party or a CDN). */
  onHost: (host: string) => void;
}) {
  const parts = resourceURLParts(url);
  return (
    <span className="resource-url" title={url}>
      <span className="resource-url__name">
        <code>{parts.name}</code>
        <button
          type="button"
          className="resource-url__copy btn btn-ghost btn-xs btn-square"
          aria-label={tr("复制资源地址")}
          onClick={(event) => {
            event.stopPropagation();
            void writeClipboardText(url).then(
              () => toast.success(tr("已复制资源地址")),
              () => toast.error(tr("复制失败")),
            );
          }}
        >
          <CopyIcon className="size-3.5" aria-hidden="true" />
        </button>
      </span>
      <small className="resource-url__host">
        <button
          type="button"
          className="resource-url__host-filter"
          title={tr("只看 {0} 的资源", host || parts.host)}
          onClick={(event) => {
            event.stopPropagation();
            onHost(host || parts.host);
          }}
        >
          {host || parts.host}
        </button>
        {parts.path !== "/" ? <span className="resource-url__path">{parts.path}</span> : null}
      </small>
    </span>
  );
}

function SummaryCard({
  label,
  value,
  previous,
  format,
  direction,
  ratio = false,
  note,
  level,
}: {
  label: string;
  value: number | null;
  previous?: number | null;
  format: (value: number) => string;
  direction: MetricDirection;
  ratio?: boolean;
  note: string;
  level?: string;
}) {
  const change = periodChange(value, previous, ratio);
  const tone = changeTone(change, ratio, direction);
  const unchanged = change !== null && Number(change.toFixed(ratio ? 2 : 1)) === 0;
  return (
    <div className="stat resource-summary-card flex min-w-0 flex-[1_1_45%] @min-[36rem]:basis-[30%] @min-[60rem]:basis-[19%] flex-col gap-2 border-0 bg-base-100 p-3 @min-[36rem]:p-4">
      <span className="stat-title text-sm font-semibold whitespace-normal text-base-content">
        {label}
      </span>
      <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
        <strong
          className="stat-value text-xl @min-[36rem]:text-2xl whitespace-nowrap"
          data-level={level}
        >
          {value === null ? "—" : format(value)}
        </strong>
        {change !== null && previous != null && (
          <span
            className={cn(
              "whitespace-nowrap text-xs font-medium",
              tone === "positive"
                ? "text-success"
                : tone === "negative"
                  ? "text-error"
                  : "text-base-content/60",
            )}
            title={tr("上一周期 {0}", format(previous))}
          >
            <span className="sr-only">{tr("较上一周期")} </span>
            {unchanged ? (
              tr("持平")
            ) : (
              <>
                {change < 0 ? "↓ " : "↑ "}
                {formatChange(Math.abs(change), ratio).replace(/^\+/, "")}
              </>
            )}
          </span>
        )}
      </div>
      <span className="stat-desc mt-auto text-xs whitespace-normal text-base-content/65">
        {note}
      </span>
    </div>
  );
}

function FailureRate({ stats }: { stats: { failureRate: number | null; failures: number } }) {
  const percent = resourceFailurePercent(stats);
  const level = failureLevel(percent);
  return (
    <>
      <span
        data-level={level}
        title={percent === null ? tr("暂无成功加载样本，无法估算失败率") : tr("按采样率估算")}
      >
        {formatFailurePercent(percent)}
      </span>
      {stats.failures ? (
        <small>{tr("{0} 次失败", stats.failures.toLocaleString(formatLocale))}</small>
      ) : null}
    </>
  );
}

function SearchField({ value, onSubmit }: { value: string; onSubmit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [synced, setSynced] = useState(value);
  const [composing, setComposing] = useState(false);
  const submit = useEffectEvent((next: string) => onSubmit(next));
  useEffect(() => {
    const next = draft.trim();
    if (composing || next === value) return;
    const timer = setTimeout(() => submit(next), 300);
    return () => clearTimeout(timer);
  }, [draft, value, composing]);
  if (synced !== value) {
    setSynced(value);
    setDraft(value);
  }
  return (
    <form
      role="search"
      className="min-w-0 flex-[1_1_10rem]"
      onSubmit={(event) => {
        event.preventDefault();
        if (!composing && draft.trim() !== value) onSubmit(draft.trim());
      }}
    >
      <Input
        leading={<SearchIcon aria-hidden="true" className="size-4 shrink-0 text-base-content/60" />}
        aria-label={tr("搜索资源地址或域名")}
        placeholder={tr("搜索资源地址或域名")}
        type="search"
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}

        value={draft}
        maxLength={256}
        onChange={(event) => setDraft(event.target.value)}
      />
    </form>
  );
}

function ResourceSkeleton({ compact = false }: { compact?: boolean }) {
  const content = (
    <SkeletonGroup
      className={compact ? "grid gap-4" : "apis-page grid gap-5"}
      aria-label={tr("正在加载静态资源数据")}
    >
      {!compact && <PageHeaderSkeleton />}
      <KpiGridSkeleton count={4} />
      <TableCardSkeleton rows={6} columns={5} />
    </SkeletonGroup>
  );
  return compact ? content : <ConsolePage width="fluid">{content}</ConsolePage>;
}

/**
 * Keeps the previous result on screen while new filters load, but never one of
 * another project: the key's second element is the project ID.
 */
function sameProject(projectId: string) {
  return <Data,>(
    previous: Data | undefined,
    query: Query<Data, Error, Data, readonly unknown[]> | undefined,
  ) => (query?.queryKey[1] === projectId ? previous : undefined);
}

function subscribeLocation(callback: () => void) {
  window.addEventListener("popstate", callback);
  window.addEventListener("openrum:urlchange", callback);
  return () => {
    window.removeEventListener("popstate", callback);
    window.removeEventListener("openrum:urlchange", callback);
  };
}
