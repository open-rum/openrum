import { MonitoringEmpty } from "@/components/ui/MonitoringEmpty";
import { tr } from "@/i18n/network";
import { formatLocale } from "@/i18n";
import { useMemo, useSyncExternalStore } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { ArrowDownIcon, NetworkIcon } from "lucide-react";
import { AsyncError } from "@/components/ui/AsyncState";
import {
  ConsoleFilterBar,
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
} from "@/components/layout/ConsolePage";

import { EmptyState } from "@/components/ui/EmptyState";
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
import {
  apiFailureLevel,
  apiFailureRate,
  formatAPIFailureRate,
  defaultAPIFilters,
  formatAPIDuration,
  getAPIs,
  minimumAPISamples,
  sampledNote,
  serializeAPIFilters,
  type APIFilters,
  type APISort,
} from "@/lib/api/apis";
import { useRouteProject } from "@/lib/projects/useRouteProject";
import type { Project } from "@/lib/api/projects";
import { keepTimePreset } from "@/lib/filters/timeRange";
import { useMinuteClock } from "@/lib/filters/useMinuteClock";
import { ApiDetail, MethodBadge } from "./ApiDetail";
import { searchErrorFrom } from "@/lib/api/search";
import { ApiFilterBar, ApiSortSelect } from "./ApiFilters";
import { ApiOverview } from "./ApiOverview";

export function ApisPage() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const { project, isLoading } = useRouteProject(projectId);
  if (isLoading) return <APISkeleton />;
  if (!project)
    return (
      <EmptyState
        icon={NetworkIcon}
        title={tr("尚未接入项目")}
        description={tr("创建项目并接入 SDK 后，即可分析 API。")}
      />
    );
  return <ProjectAPIs key={project.id} project={project} />;
}

function ProjectAPIs({ project }: { project: Project }) {
  const search = useSyncExternalStore(
    subscribeLocation,
    () => window.location.search,
    () => "",
  );
  const minute = useMinuteClock();
  const filters = useMemo(
    () => defaultAPIFilters(project.id, new URLSearchParams(search)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `minute` rolls a relative range
    [project.id, search, minute],
  );
  // Preview data lives in this page's state only: it is gone on reload (development builds).
  const query = useQuery({
    queryKey: [
      "apis",
      project.id,
      filters.from.toISOString(),
      filters.to.toISOString(),
      filters.environment,
      filters.release,
      filters.route,
      filters.methods.join(","),
      filters.method,
      filters.url,
      filters.search,
      filters.q,
      filters.sort,
    ],
    queryFn: ({ signal }) => getAPIs(filters, signal),
    // Selecting an endpoint only adds `detail` to the response: the list,
    // summary, trend and facets are computed without the singular method and
    // url. Without this the changed key has no cache entry, so the page falls
    // back to its skeleton and rebuilds identical content before the drawer
    // can open. Holding the previous data keeps the page still underneath.
    placeholderData: keepPreviousData,
  });
  const update = (patch: Partial<APIFilters>) => {
    const parameters = serializeAPIFilters({ ...filters, ...patch });
    if (patch.from === undefined && patch.to === undefined) {
      keepTimePreset(parameters, new URLSearchParams(window.location.search));
    }
    window.history.pushState({}, "", `${window.location.pathname}?${parameters}`);
    window.dispatchEvent(new Event("openrum:urlchange"));
  };
  // Every column sorts largest first, as the list sort menu does; the two stay in
  // step because both write `sort`.
  const sortableHead = (sort: APISort, label: string, title?: string) => (
    <TableHead
      className="apis-number"
      aria-sort={filters.sort === sort ? "descending" : undefined}
      title={title}
    >
      <button
        type="button"
        className="apis-sort-button"
        data-active={filters.sort === sort || undefined}
        onClick={() => update({ sort, method: undefined, url: undefined })}
      >
        {label}
        <ArrowDownIcon aria-hidden="true" />
      </button>
    </TableHead>
  );
  return (
    <ConsolePage width="fluid" className="[--page-gap:1rem]">
      <ConsolePageHeader title={tr("API 监控")} />
      <ConsoleFilterBar
        variant="search"
        primary={
          <ApiFilterBar
            sdkPlatform={project.sdkPlatform}
            endpoints={query.data?.endpoints}
            filters={filters}
            facets={query.data?.facets}
            error={searchErrorFrom(query.error)}
            onChange={(patch) => update({ ...patch, method: undefined, url: undefined })}
          />
        }
      />
      <ConsolePageContent className="grid min-w-0 grid-cols-1 gap-4">
        {query.isLoading ? <APISkeleton compact /> : null}
        {query.data && (query.data.summary.requests || query.data.endpoints.length) ? (
          <ApiOverview
            summary={query.data.summary}
            previous={query.data.previous}
            trend={query.data.trend}
            range={{
              from: query.data.from,
              to: query.data.to,
              interval: query.data.interval,
            }}
          />
        ) : null}
        {query.error ? (
          <AsyncError
            error={query.error}
            title={tr("API 监控加载失败")}
            remediation={tr("当前筛选已保留；缩短范围或稍后重新加载。")}
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {query.data?.endpoints.length ? (
          <section className="apis-table api-endpoints" aria-label={tr("API endpoint 列表")}>
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <h2 className="text-sm font-semibold">
                {tr("接口列表")}{" "}
                <span className="ml-1 text-xs font-normal tabular-nums text-base-content/60">
                  {query.data.summary.endpoints.toLocaleString(formatLocale)}
                </span>
              </h2>
              <ApiSortSelect
                value={filters.sort}
                onChange={(sort) => update({ sort, method: undefined, url: undefined })}
              />
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tr("接口")}</TableHead>
                  {sortableHead("requests", tr("请求量"))}
                  {sortableHead("failures", tr("失败"))}
                  {sortableHead("failureRate", tr("失败率"), tr("5xx 与网络错误占比，不含 4xx"))}
                  <TableHead className="apis-number" title={tr("不计入失败率")}>
                    4xx
                  </TableHead>
                  <TableHead className="apis-number">P50</TableHead>
                  <TableHead className="apis-number">P75</TableHead>
                  {sortableHead("p95", "P95")}
                </TableRow>
              </TableHeader>
              <TableBody>
                {query.data.endpoints.map((endpoint) => (
                  <TableRow
                    key={`${endpoint.method}:${endpoint.url}`}
                    tabIndex={0}
                    className="cursor-pointer"
                    onClick={() => update({ method: endpoint.method, url: endpoint.url })}
                    aria-label={tr("查看 {0} {1} 的详情", endpoint.method, endpoint.url)}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      update({ method: endpoint.method, url: endpoint.url });
                    }}
                  >
                    <TableCell>
                      <div className="flex min-w-0 items-center gap-2">
                        <MethodBadge method={endpoint.method} />
                        <code className="truncate" title={endpoint.url}>
                          {endpoint.url}
                        </code>
                      </div>
                    </TableCell>
                    <TableCell
                      className="apis-number"
                      data-label={tr("请求量")}
                      title={sampledNote(endpoint)}
                    >
                      {Math.round(endpoint.estimated).toLocaleString(formatLocale)}
                    </TableCell>
                    <TableCell
                      className="apis-number"
                      data-label={tr("失败")}
                      title={tr(
                        "{0} 次 5xx · {1} 次网络错误",
                        endpoint.serverErrors.toLocaleString(formatLocale),
                        endpoint.networkErrors.toLocaleString(formatLocale),
                      )}
                    >
                      {endpoint.failures.toLocaleString(formatLocale)}
                    </TableCell>
                    <TableCell className="apis-number" data-label={tr("失败率")}>
                      <span data-level={apiFailureLevel(apiFailureRate(endpoint))}>
                        {formatAPIFailureRate(endpoint)}
                      </span>
                    </TableCell>
                    <TableCell className="apis-number" data-label="4xx">
                      {endpoint.clientErrors.toLocaleString(formatLocale)}
                    </TableCell>
                    <TableCell className="apis-number" data-label="P50">
                      {formatAPIDuration(endpoint.p50)}
                    </TableCell>
                    <TableCell className="apis-number" data-label="P75">
                      {formatAPIDuration(endpoint.p75)}
                    </TableCell>
                    <TableCell className="apis-number font-semibold" data-label="P95">
                      <span
                        data-level={
                          endpoint.sufficient && endpoint.p95 !== null
                            ? endpoint.p95 >= 3000
                              ? "danger"
                              : endpoint.p95 >= 1000
                                ? "warning"
                                : undefined
                            : undefined
                        }
                      >
                        {formatAPIDuration(endpoint.p95)}
                      </span>
                      {endpoint.sufficient ? null : (
                        <small
                          className="apis-insufficient"
                          title={tr("分位数样本少于 {0} 次请求，结果波动较大", minimumAPISamples)}
                        >
                          {tr("样本不足")}
                        </small>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {query.data.truncated ? (
              <p className="apis-truncated">
                {tr("仅显示排名前 ")}
                {query.data.endpoints.length.toLocaleString(formatLocale)}
                {tr(" 个 endpoint，共")} {query.data.summary.endpoints.toLocaleString(formatLocale)}
                {tr(" 个。缩小时间范围或按 Route、环境筛选 可以看到其余 endpoint。")}
              </p>
            ) : null}
          </section>
        ) : null}
        {query.data && !query.data.endpoints.length && !query.error ? (
          <MonitoringEmpty
            icon={NetworkIcon}
            {...(filters.q ||
            filters.methods.length ||
            filters.search ||
            filters.route ||
            filters.release
              ? {
                  onClear: () =>
                    update({
                      q: undefined,
                      methods: [],
                      method: undefined,
                      url: undefined,
                      search: undefined,
                      route: undefined,
                      release: undefined,
                    }),
                }
              : {
                  title: tr("当前范围没有 API 请求"),
                  projectId: project.id,
                  setupLabel: tr("检查项目接入"),
                })}
          />
        ) : null}
        {query.data?.detail &&
        query.data.detail.endpoint.method === filters.method &&
        query.data.detail.endpoint.url === filters.url ? (
          <ApiDetail
            detail={query.data.detail}
            filters={filters}
            range={{
              from: query.data.from,
              to: query.data.to,
              interval: query.data.interval,
            }}
            projectId={project.id}
            onClose={() => update({ method: undefined, url: undefined })}
          />
        ) : null}
      </ConsolePageContent>
    </ConsolePage>
  );
}
function APISkeleton({ compact = false }: { compact?: boolean }) {
  const content = (
    <SkeletonGroup
      className={compact ? "grid gap-4" : "apis-page grid gap-5"}
      aria-label={tr("正在加载 API 数据")}
    >
      {!compact && <PageHeaderSkeleton />}
      <KpiGridSkeleton count={4} />
      <TableCardSkeleton rows={6} columns={5} />
    </SkeletonGroup>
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
