import { tr } from "@/i18n/network";
import { formatLocale } from "@/i18n";
import { useMemo, useState, useSyncExternalStore } from "react";
import { useQuery, type Query } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowDownIcon, CopyIcon, FileCode2Icon, SearchIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { AsyncError } from "@/components/ui/AsyncState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartCard } from "@/components/charts/ChartCard";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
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
  resourceSorts,
  resourceTypeLabels,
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
import { cacheLevel, durationLevel, failureLevel } from "./resourceLevels";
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
  return <ProjectResources project={project} />;
}

function ProjectResources({ project }: { project: Project }) {
  const search = useSyncExternalStore(
    subscribeLocation,
    () => window.location.search,
    () => "",
  );
  const minute = useMinuteClock();
  const filters = useMemo(
    () => defaultResourceFilters(project.id, new URLSearchParams(search)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `minute` rolls a relative range
    [project.id, search, minute],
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
  const list = useQuery({
    queryKey: ["resources", ...scope, filters.sort, filters.onlyFailed, filters.page],
    queryFn: ({ signal }) => getResources(filters, signal),
    placeholderData: sameProject(project.id),
  });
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
      ? list.data?.resources.find(
          (row) => row.url === filters.url && row.type === filters.selectedType,
        )
      : undefined;
  const sortableHead = (sort: ResourceSort, label: string) => (
    <TableHead className="apis-number" aria-sort={filters.sort === sort ? "descending" : undefined}>
      <button
        type="button"
        className="apis-sort-button"
        data-active={filters.sort === sort || undefined}
        onClick={() => refine({ sort })}
      >
        {label}
        <ArrowDownIcon aria-hidden="true" />
      </button>
    </TableHead>
  );
  return (
    <ConsolePage width="fluid">
      <ConsolePageHeader
        title={tr("静态资源")}
        description={tr("按资源地址比较 JS、CSS、图片与字体的加载次数、失败率、耗时与传输大小。")}
      />
      <p className="resource-meta" data-sampling-note="">
        <span>
          {resourceSamplingNote(project)}
          {tr("失败率为估算值；fetch 与 XHR 请求在「API」中分析。")}
        </span>
        <Link
          to="/settings/project/$projectId/sampling"
          params={{ projectId: project.id }}
          className="link link-hover whitespace-nowrap"
        >
          {tr("调整采样率 →")}
        </Link>
      </p>
      <ConsoleFilterBar
        primary={
          <>
            <ToggleGroup
              type="single"
              variant="segmented"
              size="sm"
              aria-label={tr("资源类型")}
              value={filters.type ?? "all"}
              onValueChange={(value) => {
                if (!value) return;
                refine({ type: value === "all" ? undefined : (value as ResourceType) });
              }}
            >
              <ToggleGroupItem value="all">{tr("全部")}</ToggleGroupItem>
              {resourceTypes.map((type) => (
                <ToggleGroupItem key={type} value={type}>
                  <ResourceTypeIcon type={type} />
                  {resourceTypeLabels[type]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <SearchField
              value={filters.search ?? ""}
              onSubmit={(value) => refine({ search: value || undefined })}
            />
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
          </>
        }
        secondary={
          <>
            <label className="label cursor-pointer gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={filters.onlyFailed}
                onChange={(event) => refine({ onlyFailed: event.target.checked })}
              />
              {tr("仅看失败")}
            </label>
            <Select
              value={filters.sort}
              onValueChange={(sort) => refine({ sort: sort as ResourceSort })}
            >
              <SelectTrigger aria-label={tr("资源排序")} className="api-sort-trigger">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {resourceSorts.map((sort) => (
                  <SelectItem key={sort} value={sort}>
                    {resourceSortLabels[sort]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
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
        {overview.data && range ? (
          <ResourceOverviewSection
            overview={overview.data}
            range={range}
            effectiveRate={effectiveRate}
            country={filters.country}
            onSelect={open}
          />
        ) : null}
        {list.error ? (
          <AsyncError
            error={list.error}
            title={tr("资源列表加载失败")}
            remediation={tr("当前筛选已保留；缩短范围或稍后重新加载。")}
            onRetry={() => void list.refetch()}
          />
        ) : null}
        {list.data?.resources.length && filters.country ? (
          <p className="text-sm text-base-content/70" data-country-note="">
            {tr(
              "资源列表与最慢、失败最多的资源按资源地址汇总，不随地区筛选；打开资源后，加载记录只显示",
            )}
            {countryLabel(filters.country)}
            {tr("。")}
          </p>
        ) : null}
        {list.data?.resources.length ? (
          <section className="apis-table resources-table" aria-label={tr("静态资源列表")}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tr("类型")}</TableHead>
                  <TableHead>{tr("资源地址")}</TableHead>
                  {sortableHead("loads", tr("加载次数"))}
                  {sortableHead("failureRate", tr("失败率"))}
                  {sortableHead("p75Duration", "P75")}
                  {sortableHead("p95Duration", "P95")}
                  {sortableHead("avgTransferSize", tr("平均传输"))}
                  <TableHead className="apis-number">{tr("缓存命中率")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data.resources.map((row) => (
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
                      {Math.round(row.estimated).toLocaleString(formatLocale)}
                      {Math.round(row.estimated) !== row.loads ? (
                        <small
                          title={tr(
                            "由 {0} 个采样事件估算",
                            row.loads.toLocaleString(formatLocale),
                          )}
                        >
                          {tr("采样 ")}
                          {row.loads.toLocaleString(formatLocale)}
                        </small>
                      ) : null}
                    </TableCell>
                    <TableCell className="apis-number">
                      <FailureRate stats={row} />
                    </TableCell>
                    <TableCell className="apis-number">{formatResourceDuration(row.p75)}</TableCell>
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
                      {formatResourceBytes(row.avgTransferBytes)}
                    </TableCell>
                    <TableCell className="apis-number">
                      <span data-cache={cacheLevel(row.cacheHitRate)}>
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
            <Pagination
              page={filters.page}
              total={list.data.total}
              onChange={(page) =>
                update({ page, url: undefined, selectedType: undefined, sample: undefined })
              }
            />
          </section>
        ) : null}
        {list.data && !list.data.resources.length && filters.page > 1 ? (
          // A page past the end, after the data or the range moved on.
          <div className="card card-border bg-base-100">
            <EmptyState
              icon={FileCode2Icon}
              title={tr("第 {0} 页没有资源", filters.page)}
              description={tr(
                "当前筛选共 {0} 个资源，可返回第一页查看。",
                list.data.total.toLocaleString(formatLocale),
              )}
            />
            <div className="card-actions justify-center px-6 pb-6">
              <Button variant="outline" onClick={() => update({ page: 1 })}>
                {tr("返回第一页")}
              </Button>
            </div>
          </div>
        ) : null}
        {list.data && !list.data.resources.length && filters.page === 1 ? (
          <div className="card card-border bg-base-100">
            <EmptyState
              icon={FileCode2Icon}
              title={tr("当前范围没有静态资源记录")}
              description={tr(
                "当前筛选下没有资源加载样本。请调整时间、环境与资源类型；尚未采集时请确认 SDK 已升级到支持静态资源监控的版本。",
              )}
            />
            <div className="card-actions justify-center px-6 pb-6">
              {filters.search || filters.type || filters.onlyFailed ? (
                <Button
                  variant="outline"
                  onClick={() => refine({ search: undefined, type: undefined, onlyFailed: false })}
                >
                  {tr("清除筛选条件")}
                </Button>
              ) : null}
              <Button asChild variant="outline">
                <Link to="/projects/$projectId/onboarding" params={{ projectId: project.id }}>
                  {tr("检查项目接入")}
                </Link>
              </Button>
            </div>
          </div>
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
  range,
  effectiveRate,
  country,
  onSelect,
}: {
  overview: ResourceOverview;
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
    <section className="api-overview" aria-label={tr("静态资源概览")}>
      <div className="api-summary-grid">
        <SummaryCard
          label={tr("加载次数")}
          value={Math.round(summary.estimated).toLocaleString(formatLocale)}
          note={
            summary.loads
              ? tr(
                  "由 {0} 个采样事件估算 · {1} 个资源",
                  summary.loads.toLocaleString(formatLocale),
                  summary.resources.toLocaleString(formatLocale),
                )
              : tr("暂无加载样本")
          }
        />
        <SummaryCard
          label={tr("失败率（估算）")}
          level={failureLevel(resourceFailurePercent(summary))}
          value={formatResourcePercent(resourceFailurePercent(summary))}
          note={
            summary.failureRate === null && summary.failures
              ? tr(
                  "{0} 次加载失败 · 暂无成功加载样本，无法估算",
                  summary.failures.toLocaleString(formatLocale),
                )
              : tr(
                  "{0} 次加载失败，按错误采样率上报",
                  summary.failures.toLocaleString(formatLocale),
                )
          }
        />
        <SummaryCard
          label={tr("P95 耗时")}
          level={durationLevel(summary.p95)}
          value={formatResourceDuration(summary.p95)}
          note={tr("P75 {0} · 仅成功加载", formatResourceDuration(summary.p75))}
        />
        <SummaryCard
          label={tr("平均传输大小")}
          value={formatResourceBytes(summary.avgTransferBytes)}
          note={tr(
            "缓存命中 {0} · 采样合计 {1}",
            formatResourcePercent(
              summary.cacheHitRate === null ? null : summary.cacheHitRate * 100,
              1,
            ),
            formatResourceBytes(summary.transferBytes),
          )}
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
                    {loads.edgeNote ? `${loads.edgeNote}${tr("。")}` : ""}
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
              value={(row) => formatResourceDuration(row.p95)}
              level={(row) => durationLevel(row.p95)}
              empty={tr("暂无样本充足的资源。")}
              onSelect={(row) => onSelect(row, "slow")}
            />
            <TopList
              title={tr("失败最多的资源")}
              description={tr("按失败次数排序。")}
              rows={overview.topFailing}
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
  const total = overview.types.reduce((sum, type) => sum + type.estimated, 0);
  return (
    <ChartCard
      id="resource-types-title"
      title={tr("资源类型")}
      className="resource-types"
      info={<p>{tr("各类型的估算加载次数占比与失败率。")}</p>}
    >
      <ul className="grid gap-3 text-sm">
        {overview.types.map((type) => {
          const share = total > 0 ? (type.estimated / total) * 100 : 0;
          return (
            <li key={type.type} className="grid gap-1">
              <span className="flex items-center justify-between gap-3">
                <ResourceTypeBadge type={type.type} />
                <span className="text-base-content/70 tabular-nums">
                  {share.toFixed(1)}
                  {tr("% · 失败")} {formatResourcePercent(resourceFailurePercent(type), 1)}
                </span>
              </span>
              <progress className="progress progress-primary h-1.5" value={share} max={100} />
            </li>
          );
        })}
      </ul>
    </ChartCard>
  );
}

function TopList({
  title,
  description,
  rows,
  value,
  level,
  empty,
  onSelect,
}: {
  title: string;
  description: string;
  rows: ResourceRow[];
  value: (row: ResourceRow) => string;
  level: (row: ResourceRow) => string;
  empty: string;
  onSelect: (row: ResourceRow) => void;
}) {
  return (
    <section className="card card-border card-sm bg-base-100" aria-label={title}>
      <div className="card-body gap-1">
        <h2 className="card-title text-sm">{title}</h2>
        <p className="text-xs text-base-content/70">{description}</p>
        {rows.length ? (
          <ul className="resource-top-list">
            {rows.map((row) => {
              const parts = resourceURLParts(row.url);
              return (
                <li key={`${row.type}:${row.url}`}>
                  <button type="button" title={row.url} onClick={() => onSelect(row)}>
                    <ResourceTypeIcon type={row.type} />
                    <span className="resource-top-list__name">
                      <span>{parts.name}</span>
                      <small>{row.host || parts.host}</small>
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
  note,
  level,
}: {
  label: string;
  value: string;
  note: string;
  /** Tints the value for a failure rate or a duration that needs attention. */
  level?: string;
}) {
  return (
    <Card className="api-summary-card resource-summary-card" size="sm">
      <CardHeader>
        <CardTitle>{label}</CardTitle>
      </CardHeader>
      <CardContent>
        <strong data-level={level}>{value}</strong>
        <span>{note}</span>
      </CardContent>
    </Card>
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
        {formatResourcePercent(percent)}
      </span>
      {stats.failures ? (
        <small>
          {stats.failures.toLocaleString(formatLocale)}
          {tr(" 次失败")}
        </small>
      ) : null}
    </>
  );
}

function SearchField({ value, onSubmit }: { value: string; onSubmit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    setDraft(value);
  }
  return (
    <form
      role="search"
      className="relative min-w-56 flex-1"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(draft.trim());
      }}
    >
      <SearchIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-base-content/60"
      />
      <Input
        aria-label={tr("搜索资源地址或域名")}
        placeholder={tr("搜索资源地址或域名，按回车确认")}
        className="pl-9"
        value={draft}
        maxLength={256}
        onChange={(event) => setDraft(event.target.value)}
      />
    </form>
  );
}

function Pagination({
  page,
  total,
  onChange,
}: {
  page: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const pages = Math.min(Math.max(1, Math.ceil(total / RESOURCE_PAGE_SIZE)), RESOURCE_MAX_PAGE);
  if (pages <= 1) return null;
  return (
    <nav
      className="flex items-center justify-end gap-3 px-4 py-3 text-sm"
      aria-label={tr("资源列表分页")}
    >
      <span className="text-base-content/70">
        {tr("第 ")}
        {page.toLocaleString(formatLocale)} / {pages.toLocaleString(formatLocale)}
        {tr(" 页 · 共")} {total.toLocaleString(formatLocale)} {tr("个资源")}
      </span>
      <div className="join">
        <button
          type="button"
          className="btn btn-sm join-item"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
        >
          {tr("上一页")}
        </button>
        <button
          type="button"
          className="btn btn-sm join-item"
          disabled={page >= pages}
          onClick={() => onChange(page + 1)}
        >
          {tr("下一页")}
        </button>
      </div>
    </nav>
  );
}

function ResourceSkeleton({ compact = false }: { compact?: boolean }) {
  const content = (
    <div className={compact ? "grid gap-4" : "apis-page"} aria-label={tr("正在加载静态资源数据")}>
      <Skeleton className="h-24" />
      <Skeleton className="h-72" />
    </div>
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
