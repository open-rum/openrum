import { MonitoringEmpty } from "@/components/ui/MonitoringEmpty";
import { tr } from "@/i18n/issues";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  ArrowDownUpIcon,
  BugIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  InfoIcon,
} from "lucide-react";
import { AsyncError } from "@/components/ui/AsyncState";
import {
  ChartCardSkeleton,
  PageHeaderSkeleton,
  SkeletonGroup,
  TableCardSkeleton,
} from "@/components/ui/skeleton";
import {
  ConsoleFilterBar,
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
  ConsolePageTabs,
} from "@/components/layout/ConsolePage";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DaisyDropdown } from "@/components/daisy/DaisyDropdown";
import { cn } from "@/lib/utils";
import { getIssueOverview, getIssues, updateIssue, type IssuesResponse } from "@/lib/api/issues";
import { TIME_SERIES_MAX_POINTS } from "@/lib/charts/timeSeries";
import { listMembers, type Project } from "@/lib/api/projects";
import { projectIdFromPathname } from "@/lib/projects/currentProject";
import { useRouteProject } from "@/lib/projects/useRouteProject";
import { searchErrorFrom } from "@/lib/api/search";
import { IssueFilterComposer } from "./IssueFilterComposer";
import { IssueBulkBar } from "./IssueBulkBar";
import { IssueTable } from "./IssueTable";
import { IssueOverview } from "./IssueOverview";
import {
  ISSUE_STATUS_TABS,
  readStatusFromQuery,
  toggleDimensionInQuery,
  withStatusInQuery,
  type IssueStatusTab,
} from "./issueQuery";
import { issueSorts } from "./issueSort";
import { useIssueFilters } from "./useIssueFilters";
import "./issues.css";

export function IssuesPage() {
  const projectId = projectIdFromPathname(window.location.pathname);
  const { project, isLoading, error, retry } = useRouteProject(projectId);
  if (isLoading) return <IssuesLoading />;
  if (error)
    return (
      <ConsolePage width="fluid">
        <AsyncError
          error={error}
          title={tr("无法加载项目")}
          remediation={tr("请确认项目链接和访问权限，或稍后重试。")}
          onRetry={() => void retry()}
        />
      </ConsolePage>
    );
  if (!project) return <NoProjectIssues />;
  return <ProjectIssues key={project.id} project={project} />;
}

function ProjectIssues({ project }: { project: Project }) {
  const { filters, update } = useIssueFilters(project.id, { foldIntoQuery: true });
  // The owner column shows names and pictures; without the list it still shows who owns what.
  const members = useQuery({
    queryKey: ["members", project.organizationId],
    queryFn: () => listMembers(project.organizationId),
    retry: false,
  });
  const scope = JSON.stringify({ ...filters, cursor: undefined, search: undefined });
  const [pagination, setPagination] = useState<{
    scope: string;
    previous: Record<string, string | undefined>;
  }>({ scope, previous: {} });
  const previous = pagination.scope === scope ? pagination.previous : {};
  const query = useQuery({
    queryKey: [
      "issues",
      project.id,
      filters.from.toISOString(),
      filters.to.toISOString(),
      filters.environment,
      filters.title,
      filters.errorType,
      filters.fingerprint,
      filters.userId,
      filters.release,
      filters.browser,
      filters.deviceType,
      filters.country,
      filters.route,
      filters.q,
      filters.status,
      filters.assignee,
      filters.newOnly,
      filters.sort,
      filters.cursor,
    ],
    queryFn: ({ signal }) => getIssues(filters, signal),
  });
  const overviewQuery = useQuery({
    queryKey: [
      "issues-overview",
      project.id,
      TIME_SERIES_MAX_POINTS,
      filters.from.toISOString(),
      filters.to.toISOString(),
      filters.environment,
      filters.title,
      filters.errorType,
      filters.fingerprint,
      filters.userId,
      filters.release,
      filters.browser,
      filters.deviceType,
      filters.country,
      filters.route,
      filters.q,
    ],
    queryFn: ({ signal }) => getIssueOverview(filters, signal),
  });
  const issues = query.data?.issues ?? [];
  const canChange = project.role !== "viewer";
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const assign = useMutation({
    mutationFn: ({
      fingerprint,
      assigneeUserId,
    }: {
      fingerprint: string;
      assigneeUserId: string;
    }) => updateIssue(filters, fingerprint, { assigneeUserId }),
    onSuccess: (_state, { assigneeUserId }) => {
      toast.success(assigneeUserId ? tr("已分配负责人") : tr("已取消分配"));
      void queryClient.invalidateQueries({ queryKey: ["issues", project.id] });
    },
    onError: () => toast.error(tr("分配失败，请稍后重试")),
  });
  const handleAssign = (issue: IssuesResponse["issues"][number], assigneeUserId: string) => {
    assign.mutate({ fingerprint: issue.fingerprint, assigneeUserId });
  };
  // A selection belongs to the page it was made on; any filter, sort or page change drops it.
  const selectionKey = `${scope}|${filters.cursor ?? ""}`;
  const [selection, setSelection] = useState<{ key: string; ids: ReadonlySet<string> }>({
    key: selectionKey,
    ids: new Set(),
  });
  const selectedIds = selection.key === selectionKey ? selection.ids : new Set<string>();
  const selectedIssues = issues.filter((issue) => selectedIds.has(issue.fingerprint));
  const activeStatus = readStatusFromQuery(filters.q);
  return (
    <ConsolePage width="fluid">
      <ConsolePageHeader title={tr("错误问题")} />
      <Tabs
        value={activeStatus ?? ""}
        onValueChange={(value) =>
          update({
            q: withStatusInQuery(filters.q, value as IssueStatusTab),
            cursor: undefined,
          })
        }
      >
        <ConsolePageTabs>
          <TabsList variant="line" aria-label={tr("按状态筛选问题")}>
            {ISSUE_STATUS_TABS.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </ConsolePageTabs>
      </Tabs>
      <ConsoleFilterBar
        primary={
          <>
            <IssueFilterComposer
              projectId={project.id}
              sdkPlatform={project.sdkPlatform}
              filters={filters}
              facets={query.data?.facets}
              errorTypes={overviewQuery.data?.errorTypes}
              error={searchErrorFrom(query.error) ?? searchErrorFrom(overviewQuery.error)}
              onChange={(patch) => update({ ...patch, cursor: undefined })}
            />
            <DaisyDropdown
              label={tr("问题排序")}
              triggerClassName="btn"
              menuClassName="w-64"
              trigger={
                <>
                  <ArrowDownUpIcon className="size-4" aria-hidden="true" />
                  {/* The trigger names the order; the hints belong to the menu. */}
                  {issueSorts.find((item) => item.value === filters.sort)?.label}
                  <ChevronDownIcon className="size-3 text-base-content/70" aria-hidden="true" />
                </>
              }
            >
              {(close) =>
                issueSorts.map((item) => (
                  <li key={item.value}>
                    <button
                      type="button"
                      className={cn(item.value === filters.sort && "menu-active")}
                      onClick={() => {
                        close();
                        update({ sort: item.value, cursor: undefined });
                      }}
                    >
                      <span className="flex grow flex-col items-start gap-0.5">
                        <strong className="font-medium">{item.label}</strong>
                        <small className="text-xs text-base-content/70">{item.hint}</small>
                      </span>
                      {item.value === filters.sort ? (
                        <CheckIcon className="size-4" aria-hidden="true" />
                      ) : null}
                    </button>
                  </li>
                ))
              }
            </DaisyDropdown>
          </>
        }
      />
      <ConsolePageContent className="grid gap-6">
        {overviewQuery.isLoading ? <IssueOverviewSkeleton /> : null}
        {overviewQuery.error ? (
          <AsyncError
            error={overviewQuery.error}
            title={tr("无法加载错误概览")}
            remediation={tr("问题列表仍可使用；请稍后重新加载概览图表。")}
            onRetry={() => void overviewQuery.refetch()}
          />
        ) : null}
        {overviewQuery.data &&
        (issues.length || overviewQuery.data.trend.some((point) => point.events > 0)) ? (
          <IssueOverview
            overview={overviewQuery.data}
            hasHistoricalIssues={issues.some((issue) => issue.events > 0)}
            activeQuery={filters.q}
            onSelectDimension={(field, value) =>
              update({
                q: toggleDimensionInQuery(filters.q, field, value),
                cursor: undefined,
              })
            }
          />
        ) : null}
        {query.isLoading ? <IssueTableSkeleton /> : null}
        {query.error ? (
          <AsyncError
            error={query.error}
            title={tr("无法加载问题列表")}
            remediation={tr("筛选条件已保留；检查 API 与 ClickHouse 后重新加载。")}
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {query.data && (issues.length > 0 || filters.cursor || query.data.nextCursor) ? (
          <section
            className="issues-page__table card card-border bg-base-100"
            aria-label={tr("错误问题列表")}
          >
            <div
              className="issue-list-heading"
              data-selecting={selectedIssues.length > 0 || undefined}
            >
              {selectedIssues.length ? (
                <IssueBulkBar
                  project={project}
                  selected={selectedIssues}
                  onClear={() => setSelection({ key: selectionKey, ids: new Set() })}
                />
              ) : (
                <div className="issue-list-heading__title">
                  <h2>{tr("问题列表")}</h2>
                  <span
                    className="tooltip tooltip-right"
                    data-tip={tr(
                      "「新」表示首次发生在所选范围内（最多回溯 30 天）；用户在每个问题内去重",
                    )}
                  >
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs btn-circle text-base-content/60"
                      aria-label={tr("统计口径说明")}
                    >
                      <InfoIcon className="size-3.5" aria-hidden="true" />
                    </button>
                  </span>
                </div>
              )}
            </div>
            {issues.length ? (
              <IssueTable
                issues={issues}
                filters={filters}
                onOpen={(href) => void navigate({ href })}
                assignment={{
                  members: members.data?.members,
                  onAssign: canChange ? handleAssign : undefined,
                }}
                onSortChange={(sort) => update({ sort, cursor: undefined })}
                selection={
                  canChange
                    ? {
                        selected: selectedIds,
                        onChange: (ids) => setSelection({ key: selectionKey, ids }),
                      }
                    : undefined
                }
              />
            ) : (
              <div className="flex min-h-48 flex-col items-center justify-center gap-1 p-6 text-center">
                <p className="font-medium">
                  {filters.q ? tr("没有匹配当前查询的问题") : tr("本页没有匹配状态的问题")}
                </p>
                <p className="text-sm text-base-content/70">
                  {tr("可以继续翻页，或调整筛选条件。")}
                </p>
                {filters.q ? (
                  <button
                    type="button"
                    className="btn btn-sm mt-3"
                    onClick={() => update({ q: "" }, "replace")}
                  >
                    {tr("清除搜索")}
                  </button>
                ) : null}
              </div>
            )}
            <footer className="issues-page__pagination">
              <span aria-live="polite">{tr("本页 {0} 个问题", issues.length)}</span>
              <div className="join">
                <button
                  type="button"
                  className="btn btn-sm join-item"
                  disabled={!filters.cursor || query.isFetching}
                  onClick={() =>
                    update({ cursor: filters.cursor ? previous[filters.cursor] : undefined })
                  }
                >
                  <ChevronLeftIcon className="size-4" aria-hidden="true" />
                  {filters.cursor && !(filters.cursor in previous) ? tr("返回首页") : tr("上一页")}
                </button>
                <button
                  type="button"
                  className="btn btn-sm join-item"
                  disabled={!query.data.nextCursor || query.isFetching}
                  onClick={() => {
                    const next = query.data?.nextCursor;
                    if (!next) return;
                    setPagination({ scope, previous: { ...previous, [next]: filters.cursor } });
                    update({ cursor: next });
                  }}
                >
                  {tr("下一页")}
                  <ChevronRightIcon className="size-4" aria-hidden="true" />
                </button>
              </div>
            </footer>
          </section>
        ) : null}
        {query.data &&
        !issues.length &&
        !filters.cursor &&
        !query.data.nextCursor &&
        !query.error ? (
          <MonitoringEmpty
            icon={BugIcon}
            title={tr("当前范围没有匹配的问题")}
            onClear={filters.q ? () => update({ q: "", cursor: undefined }) : undefined}
          />
        ) : null}
      </ConsolePageContent>
    </ConsolePage>
  );
}

function IssuesLoading() {
  return (
    <ConsolePage width="fluid" aria-label={tr("正在加载错误问题")}>
      <SkeletonGroup className="flex flex-col gap-5">
        <PageHeaderSkeleton />
        <ChartCardSkeleton heightClass="h-32" />
        <TableCardSkeleton rows={7} columns={4} withToolbar={false} />
      </SkeletonGroup>
    </ConsolePage>
  );
}
function IssueTableSkeleton() {
  return (
    <SkeletonGroup aria-label={tr("正在加载问题")}>
      <TableCardSkeleton rows={7} columns={4} withToolbar={false} />
    </SkeletonGroup>
  );
}
function IssueOverviewSkeleton() {
  return (
    <SkeletonGroup aria-label={tr("正在加载错误概览")}>
      <ChartCardSkeleton heightClass="h-28" />
    </SkeletonGroup>
  );
}
function NoProjectIssues() {
  return (
    <ConsolePage width="narrow">
      <EmptyCard
        title={tr("还没有监控项目")}
        description={tr("创建项目并收到首个错误事件后，问题聚合会显示在这里。")}
      />
    </ConsolePage>
  );
}
function EmptyCard({
  icon,
  title,
  description,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="card card-border min-h-80 bg-base-100">
      <div className="card-body items-center justify-center text-center">
        {icon}
        <h2 className="card-title">{title}</h2>
        <p className="text-base-content/70">{description}</p>
      </div>
    </div>
  );
}
