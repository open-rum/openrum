import { useDeferredValue, useLayoutEffect, useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDownIcon, ChevronRightIcon, SearchIcon, SettingsIcon } from "lucide-react";
import { formatLocale, tr } from "@/i18n";
import { AsyncError } from "@/components/ui/AsyncState";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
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
import {
  getProjectListSummaries,
  isOrganizationAccessDenied,
  listProjects,
  retryProjectList,
  type Organization,
  type Project,
  type ProjectListSummaries,
} from "@/lib/api/projects";
import { rememberProject } from "@/lib/projects/currentProject";
import { ProjectErrorTrend } from "./ProjectErrorTrend";
import { projectErrorHours } from "./projectErrorHours";
import { ProjectPlatformIcon, findProjectPlatform } from "./projectPlatforms";

const compactNumber = new Intl.NumberFormat(formatLocale, {
  notation: "compact",
  maximumFractionDigits: 1,
});
const cutoffFormat = new Intl.DateTimeFormat(formatLocale, {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const statuses = {
  active: tr("接收已启用"),
  disabled: tr("接收已停用"),
  deleting: tr("删除中"),
};
const all = "all";

export function ProjectGroups({
  organizations,
  organization,
  projects,
  onSwitchOrganization,
  onOrganizationDenied,
}: {
  organizations: Organization[];
  organization: Organization;
  projects: Project[];
  onSwitchOrganization: (id: string) => void;
  onOrganizationDenied: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [organizationFilter, setOrganizationFilter] = useState(all);
  const [statusFilter, setStatusFilter] = useState(all);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const term = useDeferredValue(search.trim().toLocaleLowerCase(formatLocale));
  const others = organizations.filter((item) => item.id !== organization.id);
  const queries = useQueries({
    queries: others.map((item) => ({
      queryKey: ["projects", item.id],
      queryFn: ({ signal }) => listProjects(item.id, signal),
      retry: retryProjectList,
    })),
  });
  useLayoutEffect(() => {
    others.forEach(({ id }, index) => {
      if (isOrganizationAccessDenied(queries[index].error)) onOrganizationDenied(id);
    });
  }, [onOrganizationDenied, others, queries]);
  const selectedOrganization = organizations.some((item) => item.id === organizationFilter)
    ? organizationFilter
    : all;
  const loaded = [
    { organization, projects },
    ...others.map((item, index) => ({
      organization: item,
      projects: isOrganizationAccessDenied(queries[index].error)
        ? []
        : (queries[index].data?.projects ?? []),
    })),
  ];
  const projectCount = loaded.reduce((count, item) => count + item.projects.length, 0);
  const groups = loaded
    .filter(
      (group) => selectedOrganization === all || group.organization.id === selectedOrganization,
    )
    .map(({ organization: group, projects: items }) => ({
      organization: group,
      projects: items.filter((project) => {
        const matches = [group.name, group.slug, project.name, project.slug].some((value) =>
          value?.toLocaleLowerCase(formatLocale).includes(term),
        );
        return matches && (statusFilter === all || project.status === statusFilter);
      }),
    }))
    .filter((group) => group.projects.length > 0);
  const pending = queries.some((query) => query.isLoading);
  const failed = queries.filter(
    (query) => query.isError && !isOrganizationAccessDenied(query.error),
  );
  const visibleCount = groups.reduce((count, item) => count + item.projects.length, 0);

  function refine(term: string) {
    setSearch(term);
    setCollapsed(new Set());
  }

  function toggle(id: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <section aria-label={tr("项目列表")} className="min-w-0 space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div className="relative w-full sm:max-w-80">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute inset-s-3 top-1/2 z-10 size-4 -translate-y-1/2 text-base-content/70"
          />
          <Input
            type="search"
            value={search}
            onChange={(event) => refine(event.currentTarget.value)}
            aria-label={tr("搜索项目或组织")}
            placeholder={tr("搜索项目或组织")}
            className="input-sm w-full ps-9"
          />
        </div>
        <div className="flex min-w-0 flex-wrap gap-2">
          <Select value={selectedOrganization} onValueChange={setOrganizationFilter}>
            <SelectTrigger size="sm" aria-label={tr("筛选组织")} className="max-w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={all}>{tr("全部组织")}</SelectItem>
              {organizations.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger size="sm" aria-label={tr("筛选项目状态")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={all}>{tr("全部状态")}</SelectItem>
              {(["active", "disabled"] as const).map((value) => (
                <SelectItem key={value} value={value}>
                  {statuses[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {failed.length ? (
        <AsyncError
          error={failed[0].error}
          title={tr("部分组织的项目加载失败")}
          remediation={tr("已加载的项目仍然可用，请重试。")}
          onRetry={() => void Promise.all(failed.map((query) => query.refetch()))}
        />
      ) : null}
      {groups.length ? (
        <div className="overflow-hidden rounded-box border border-base-300 bg-base-100">
          <Table className="table-fixed table-xs sm:table-sm [&_:is(th,td)]:px-1 sm:[&_:is(th,td)]:px-3">
            <colgroup>
              <col className="w-[49%] md:w-[39%]" />
              <col className="w-[31%] md:w-[24%]" />
              <col className="w-0 md:w-[12%]" />
              <col className="w-0 md:w-[12%]" />
              <col className="w-[20%] md:w-[13%]" />
            </colgroup>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" aria-label={tr("项目 / 最近上报")}>
                  {tr("项目")}
                  <span className="hidden sm:inline"> / {tr("最近上报")}</span>
                </TableHead>
                <TableHead scope="col" aria-label={tr("错误事件")} className="text-end">
                  <span className="sm:hidden">{tr("错误")}</span>
                  <span className="hidden sm:inline">{tr("错误事件")}</span>
                </TableHead>
                <TableHead scope="col" className="invisible text-end max-md:px-0! md:visible">
                  <span className="hidden md:inline">24h PV</span>
                </TableHead>
                <TableHead scope="col" className="invisible text-end max-md:px-0! md:visible">
                  <span className="hidden md:inline">24h UV</span>
                </TableHead>
                <TableHead scope="col" aria-label={tr("操作")} className="text-end">
                  <span className="hidden sm:inline">{tr("操作")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            {groups.map((group) => (
              <OrganizationGroup
                key={group.organization.id}
                {...group}
                onOrganizationDenied={onOrganizationDenied}
                expanded={!collapsed.has(group.organization.id)}
                onToggle={() => toggle(group.organization.id)}
                onSwitch={() => {
                  setOrganizationFilter(group.organization.id);
                  onSwitchOrganization(group.organization.id);
                }}
              />
            ))}
          </Table>
        </div>
      ) : null}
      {pending ? (
        <Skeleton className="h-12" aria-label={tr("正在加载项目")} />
      ) : !groups.length && !failed.length ? (
        <EmptyState
          title={tr("没有符合条件的项目")}
          description={tr("请更改搜索词或清除筛选。")}
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                refine("");
                setOrganizationFilter(all);
                setStatusFilter(all);
              }}
            >
              {tr("清除筛选")}
            </Button>
          }
        />
      ) : null}
      {groups.length ? (
        <p className="text-xs text-base-content/70" aria-live="polite">
          {tr("{0} 个组织 · 显示 {1} / {2} 个项目", groups.length, visibleCount, projectCount)}
          {" · "}
          {tr("最近 24 个完整小时 · UV 与错误事件按 ID 近似去重")}
        </p>
      ) : null}
    </section>
  );
}

function OrganizationGroup({
  organization,
  projects,
  expanded,
  onToggle,
  onSwitch,
  onOrganizationDenied,
}: {
  organization: Organization;
  projects: Project[];
  expanded: boolean;
  onToggle: () => void;
  onSwitch: () => void;
  onOrganizationDenied: (id: string) => void;
}) {
  const summary = useQuery({
    queryKey: ["project-list-summaries", organization.id],
    queryFn: ({ signal }) => getProjectListSummaries(organization.id, signal),
    enabled: expanded,
    staleTime: 60_000,
    refetchInterval: expanded ? 60_000 : false,
    retry: retryProjectList,
  });
  const accessDenied = isOrganizationAccessDenied(summary.error);
  useLayoutEffect(() => {
    if (accessDenied) onOrganizationDenied(organization.id);
  }, [accessDenied, onOrganizationDenied, organization.id]);
  const { from, to, intervalSeconds } = summary.data ?? {};
  const hours = useMemo(
    () => projectErrorHours(from, to, intervalSeconds),
    [from, to, intervalSeconds],
  );
  if (accessDenied) return null;
  return (
    <TableBody>
      <TableRow className="bg-base-200/60">
        <TableCell colSpan={5} className="py-1.5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 sm:flex sm:justify-between">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-expanded={expanded}
              onClick={onToggle}
              className="h-auto min-h-8 min-w-0 shrink justify-start py-1 text-start font-semibold"
            >
              <ChevronDownIcon
                aria-hidden="true"
                className={expanded ? "shrink-0" : "-rotate-90 shrink-0"}
              />
              <span
                aria-hidden="true"
                className="grid size-5 shrink-0 place-items-center rounded-field bg-primary/10 text-[11px]"
              >
                {organization.name
                  .trim()
                  .split(/\s+/)
                  .map((word) => word[0])
                  .slice(0, 2)
                  .join("")
                  .toLocaleUpperCase(formatLocale)}
              </span>
              <span className="min-w-0 whitespace-normal break-words">{organization.name}</span>
              <span className="badge badge-ghost badge-xs">{projects.length}</span>
            </Button>
            {summary.data ? (
              <div className="col-span-2 col-start-1 row-start-2 flex flex-wrap gap-x-2 ps-3 text-xs text-base-content/70 sm:ms-auto sm:whitespace-normal sm:ps-0">
                <time dateTime={summary.data.to}>
                  {tr("截至 {0}", cutoffFormat.format(new Date(summary.data.to)))}
                </time>
                {summary.isError ? <span role="status">{tr("摘要暂不可用")}</span> : null}
              </div>
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={onSwitch}
              aria-label={tr("切换到组织 {0}", organization.name)}
            >
              <span className="hidden sm:inline">{tr("切换组织")}</span>
              <ChevronRightIcon aria-hidden="true" />
            </Button>
          </div>
        </TableCell>
      </TableRow>
      {expanded
        ? projects.map((project) => (
            <ProjectRow
              key={project.id}
              project={project}
              organization={organization}
              aggregate={summary.data}
              hours={hours}
              loading={summary.isFetching || summary.isPending}
              summaryUpdatedAt={summary.dataUpdatedAt}
            />
          ))
        : null}
    </TableBody>
  );
}

function ProjectRow({
  project,
  organization,
  aggregate,
  hours,
  loading,
  summaryUpdatedAt,
}: {
  project: Project;
  organization: Organization;
  aggregate?: ProjectListSummaries;
  hours: ReturnType<typeof projectErrorHours>;
  loading: boolean;
  summaryUpdatedAt: number;
}) {
  const summary = aggregate?.summaries[project.id];
  const latest = summary?.latestReceivedAt;
  const age = latest ? Math.max(0, (summaryUpdatedAt - Date.parse(latest)) / 1000) : 0;
  const receptionUnknown = summary && !latest && !aggregate?.receptionAvailable;
  const platform = findProjectPlatform(project.sdkPlatform)?.label ?? tr("未知平台");
  const pv = summary?.hasData ? compactNumber.format(summary.pageViews) : "—";
  const uv = summary?.hasData ? `≈${compactNumber.format(summary.uniqueUsers)}` : "—";
  return (
    <TableRow>
      <TableCell className="py-2 sm:py-2.5">
        <div className="flex min-w-0 items-start gap-1.5 sm:gap-2">
          <span className="mt-0.5 shrink-0" title={platform}>
            <ProjectPlatformIcon platform={project.sdkPlatform} className="size-3.5 sm:size-4" />
          </span>
          <div className="min-w-0 whitespace-normal wrap-anywhere">
            <Link
              className="block w-fit max-w-full font-semibold leading-tight hover:underline"
              title={`${project.name} · ${organization.name}`}
              aria-label={`${project.name} · ${organization.name}`}
              to="/projects/$projectId/overview"
              params={{ projectId: project.id }}
              onClick={() => rememberProject(project)}
            >
              {project.name}
            </Link>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] leading-4 text-base-content/70">
              {project.status !== "active" ? <span>{statuses[project.status]}</span> : null}
              {latest ? (
                <span
                  className="inline-flex items-center gap-1"
                  title={new Date(latest).toLocaleString(formatLocale)}
                >
                  <span
                    aria-hidden="true"
                    className={`status status-xs ${age < 3600 ? "status-success" : ""}`}
                  />
                  {age >= 86400 ? `${tr("暂无近期数据")} · ` : ""}
                  {tr("{0}上报", formatRelativeTime(age))}
                </span>
              ) : summary && project.status === "active" ? (
                <span className="inline-flex items-center gap-1">
                  <span aria-hidden="true" className="status status-xs status-warning" />
                  {receptionUnknown ? tr("上报状态暂不可用") : tr("暂无近期数据")}
                </span>
              ) : null}
              {summary &&
              !latest &&
              !receptionUnknown &&
              project.status === "active" &&
              !project.system &&
              !organization.system ? (
                <Link
                  className="link link-hover"
                  to="/projects/$projectId/onboarding"
                  params={{ projectId: project.id }}
                >
                  {tr("接入指引")}
                </Link>
              ) : null}
            </div>
            {summary ? (
              <div className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] leading-4 tabular-nums text-base-content/70 md:hidden">
                <span className="whitespace-nowrap">PV {pv}</span>
                <span className="whitespace-nowrap">UV {uv}</span>
              </div>
            ) : null}
          </div>
        </div>
      </TableCell>
      <TableCell className="text-end tabular-nums">
        {summary ? (
          <div className="flex flex-col items-end justify-end gap-0.5 xl:flex-row xl:items-center xl:gap-2">
            <span
              title={summary.hasData ? summary.errorEvents.toLocaleString(formatLocale) : undefined}
            >
              {summary.hasData ? compactNumber.format(summary.errorEvents) : "—"}
            </span>
            {hours.length ? <ProjectErrorTrend hours={hours} series={summary.series} /> : null}
          </div>
        ) : loading ? (
          <Skeleton className="ms-auto h-5 w-16" aria-label={tr("正在加载项目摘要")} />
        ) : (
          <span className="text-xs whitespace-normal text-base-content/70">
            {tr("摘要暂不可用")}
          </span>
        )}
      </TableCell>
      <TableCell className="invisible text-end tabular-nums max-md:px-0! md:visible">
        {summary ? <span className="hidden md:inline">{pv}</span> : null}
      </TableCell>
      <TableCell className="invisible text-end tabular-nums max-md:px-0! md:visible">
        {summary ? <span className="hidden md:inline">{uv}</span> : null}
      </TableCell>
      <TableCell>
        <div className="flex flex-nowrap justify-end gap-px sm:gap-1">
          <Button asChild size="icon-xs" variant="ghost">
            <Link
              to="/settings/project/$projectId/general"
              params={{ projectId: project.id }}
              onClick={() => rememberProject(project)}
              aria-label={tr("项目设置：{0}", project.name)}
              title={tr("项目设置")}
            >
              <SettingsIcon aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild size="icon-xs" variant="ghost">
            <Link
              to="/projects/$projectId/overview"
              params={{ projectId: project.id }}
              onClick={() => rememberProject(project)}
              aria-label={tr("进入项目 {0}（{1}）", project.name, organization.name)}
              title={tr("进入项目")}
            >
              <ChevronRightIcon aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

function formatRelativeTime(seconds: number) {
  if (seconds < 60) return tr("刚刚");
  if (seconds < 3600) return tr("{0} 分钟前", Math.floor(seconds / 60));
  if (seconds < 24 * 3600) return tr("{0} 小时前", Math.floor(seconds / 3600));
  return tr("{0} 天前", Math.floor(seconds / (24 * 3600)));
}
