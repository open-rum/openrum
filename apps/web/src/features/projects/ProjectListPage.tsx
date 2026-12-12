import { tr, formatLocale } from "@/i18n";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Clock3Icon, PlusIcon, SettingsIcon } from "lucide-react";
import { AsyncError } from "@/components/ui/AsyncState";
import { ConsolePage, ConsolePageHeader } from "@/components/layout/ConsolePage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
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
import { Sparkline } from "@/lib/charts/Sparkline";
import { TIME_SERIES_MAX_POINTS, bucketRows, type TimeSeriesRow } from "@/lib/charts/timeSeries";
import { getOverview, type OverviewResponse } from "@/lib/api/client";
import {
  canManageProjects,
  listOrganizations,
  listProjects,
  type Project,
} from "@/lib/api/projects";
import { rememberProject } from "@/lib/projects/currentProject";
import {
  useCurrentOrganization,
  useOrganizationSelector,
} from "@/lib/projects/currentOrganization";
import { cn } from "@/lib/utils";
import { ProjectPlatformIcon, getProjectPlatform } from "./projectPlatforms";
import { ProjectEmptyState } from "./ProjectEmptyState";

const DAY = 24 * 60 * 60 * 1000;
const compactNumber = new Intl.NumberFormat(formatLocale, {
  notation: "compact",
  maximumFractionDigits: 1,
});

export function ProjectListPage() {
  const currentOrganization = useCurrentOrganization();
  const organizationsQuery = useQuery({
    queryKey: ["organizations"],
    queryFn: listOrganizations,
  });
  const organizations = useMemo(
    () => organizationsQuery.data?.organizations ?? [],
    [organizationsQuery.data],
  );
  const [organizationId, setOrganizationId] = useOrganizationSelector(organizations);
  const organization = organizations.find((item) => item.id === organizationId);
  const projectsQuery = useQuery({
    queryKey: ["projects", organizationId],
    queryFn: () => listProjects(organizationId),
    enabled: Boolean(organizationId),
  });
  const projects = projectsQuery.data?.projects ?? [];
  const isEmpty =
    !organizationsQuery.isLoading &&
    !projectsQuery.isLoading &&
    !organizationsQuery.error &&
    !projectsQuery.error &&
    projects.length === 0;

  return (
    <ConsolePage width="wide">
      <ConsolePageHeader
        title={tr("项目")}
        description={tr("查看各项目的上报状态、访问量与错误情况。")}
        actions={
          <>
            {organizations.length > 1 ? (
              <Select value={organizationId} onValueChange={setOrganizationId}>
                <SelectTrigger aria-label={tr("组织")} className="min-w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {organizations.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name}
                        {item.system ? tr("（系统组织）") : ""}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            ) : null}
            {organization ? (
              <Button
                variant="outline"
                onClick={(event) =>
                  currentOrganization?.openCreateOrganization(event.currentTarget)
                }
              >
                {tr("新建组织")}
              </Button>
            ) : null}
            {!organization || organization.system ? null : !canManageProjects(organization.role) ? (
              <Button disabled>
                <PlusIcon data-icon="inline-start" />
                {tr("创建项目")}
              </Button>
            ) : isEmpty ? null : (
              <Button asChild>
                <Link to="/projects/new">
                  <PlusIcon data-icon="inline-start" />
                  {tr("创建项目")}
                </Link>
              </Button>
            )}
          </>
        }
      />

      {organizationsQuery.isLoading || (organizationId && projectsQuery.isLoading) ? (
        <ProjectListSkeleton />
      ) : null}
      {organizationsQuery.error || projectsQuery.error ? (
        <AsyncError
          error={organizationsQuery.error ?? projectsQuery.error}
          title={tr("项目列表加载失败")}
          remediation={tr("请检查 API 服务后重试，当前项目数据不会被修改。")}
          onRetry={() => {
            void organizationsQuery.refetch();
            void projectsQuery.refetch();
          }}
        />
      ) : null}
      {isEmpty ? (
        <ProjectEmptyState
          noOrganization={!organization}
          restricted={Boolean(
            organization && (organization.system || !canManageProjects(organization.role)),
          )}
        >
          {!organization ? (
            <Button
              onClick={(event) => currentOrganization?.openCreateOrganization(event.currentTarget)}
            >
              {tr("新建组织")}
            </Button>
          ) : !organization.system && canManageProjects(organization.role) ? (
            <Button asChild>
              <Link to="/projects/new">
                <PlusIcon data-icon="inline-start" />
                {tr("创建项目")}
              </Link>
            </Button>
          ) : null}
        </ProjectEmptyState>
      ) : null}
      {projects.length ? (
        <div className="overflow-x-auto rounded-box border bg-card" aria-label={tr("项目列表")}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tr("项目")}</TableHead>
                <TableHead>{tr("项目开关")}</TableHead>
                <TableHead>24h PV</TableHead>
                <TableHead>24h UV</TableHead>
                <TableHead>{tr("错误事件")}</TableHead>
                <TableHead>{tr("PV 趋势")}</TableHead>
                <TableHead>{tr("最近上报")}</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">{tr("操作")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {projects.map((project) => (
                <ProjectTableRow key={project.id} project={project} />
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
    </ConsolePage>
  );
}

const overviewTiming = { staleTime: 30_000, refetchInterval: 60_000 };

/** The previous 24 complete hours, for the project table. */
function useProjectSummary(project: Project) {
  return useQuery({
    queryKey: ["project-list-summary", project.id, "24h", TIME_SERIES_MAX_POINTS],
    queryFn: ({ signal }) => {
      const to = new Date();
      to.setUTCMinutes(0, 0, 0);
      return getOverview(
        {
          projectId: project.id,
          from: new Date(to.getTime() - DAY),
          to,
        },
        signal,
        TIME_SERIES_MAX_POINTS,
      );
    },
    ...overviewTiming,
  });
}

function ProjectTableRow({ project }: { project: Project }) {
  const query = useProjectSummary(project);
  const data = query.data;
  return (
    <TableRow>
      <TableCell className="py-4">
        <div className="flex items-center gap-3">
          <ProjectPlatformIcon platform={project.sdkPlatform} className="size-5" />
          <div className="min-w-0">
            <ProjectNameLink project={project} className="block max-w-52" />
            {project.description ? (
              <p
                className="mt-1 line-clamp-2 max-w-52 break-words text-xs text-base-content/70"
                title={project.description}
              >
                {project.description}
              </p>
            ) : null}
            <p className="mt-1 text-xs text-muted-foreground">
              {getProjectPlatform(project.sdkPlatform).label}
            </p>
          </div>
        </div>
      </TableCell>
      <TableCell>
        <StatusBadge status={project.status} />
      </TableCell>
      {data ? (
        <>
          <TableCell className="tabular-nums">{formatMetric(data.kpis.pageViews.value)}</TableCell>
          <TableCell className="tabular-nums">
            {data.kpis.uniqueUsers.approximate ? "≈" : ""}
            {formatMetric(data.kpis.uniqueUsers.value)}
          </TableCell>
          <TableCell className="tabular-nums">
            {formatMetric(data.kpis.errorRate.numerator)}
          </TableCell>
          <TableCell>
            <PageViewSparkline overview={data} />
          </TableCell>
          <TableCell>
            <FreshnessLabel freshness={data.freshness} />
          </TableCell>
        </>
      ) : (
        <TableCell colSpan={5}>
          {query.isError ? (
            <span className="text-muted-foreground">{tr("摘要暂不可用")}</span>
          ) : (
            <Skeleton className="h-6" aria-label={tr("正在加载项目摘要")} />
          )}
        </TableCell>
      )}
      <TableCell>
        <div className="flex items-center justify-end gap-1">
          <ProjectEntry project={project} />
          <ProjectSettingsLink project={project} />
        </div>
      </TableCell>
    </TableRow>
  );
}

function PageViewSparkline({ overview }: { overview: OverviewResponse }) {
  const rows = bucketRows(
    overview.series.map((point) => ({ bucket: point.bucket, pageViews: point.pageViews.value })),
    overview,
  );
  const values = rows.map((row) => {
    const value = (row as TimeSeriesRow).pageViews;
    return typeof value === "number" ? value : null;
  });
  const hasActivity = overview.kpis.pageViews.value > 0 || values.some((value) => (value ?? 0) > 0);
  return hasActivity ? (
    <Sparkline values={values} color="var(--ds-chart-1)" className="h-8 w-28" />
  ) : (
    <span className="text-xs text-muted-foreground">{tr("暂无访问")}</span>
  );
}

function ProjectNameLink({ project, className }: { project: Project; className?: string }) {
  return (
    <Link
      className={cn("truncate font-medium hover:underline", className)}
      title={project.name}
      to="/projects/$projectId/overview"
      params={{ projectId: project.id }}
      onClick={() => rememberProject(project)}
    >
      {project.name}
    </Link>
  );
}

function ProjectEntry({ project }: { project: Project }) {
  return (
    <Button asChild size="sm" variant="outline">
      <Link
        to="/projects/$projectId/overview"
        params={{ projectId: project.id }}
        onClick={() => rememberProject(project)}
      >
        {tr("进入项目")}
        <span className="sr-only">
          {tr("：")}
          {project.name}
        </span>
      </Link>
    </Button>
  );
}

function ProjectSettingsLink({ project }: { project: Project }) {
  return (
    <Button asChild size="icon-sm" variant="ghost">
      <Link
        to="/settings/project/$projectId/general"
        params={{ projectId: project.id }}
        onClick={() => rememberProject(project)}
        aria-label={tr("项目设置：{0}", project.name)}
        title={tr("项目设置")}
      >
        <SettingsIcon />
      </Link>
    </Button>
  );
}

const statusVariant = {
  active: "success",
  disabled: "secondary",
  deleting: "warning",
} as const satisfies Record<Project["status"], string>;

function StatusBadge({ status }: { status: Project["status"] }) {
  return <Badge variant={statusVariant[status]}>{statusLabel(status)}</Badge>;
}

function FreshnessLabel({ freshness }: { freshness: OverviewResponse["freshness"] }) {
  if (!freshness.latestReceivedAt || freshness.ageSeconds === null) {
    return <Badge variant="secondary">{tr("等待上报")}</Badge>;
  }
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <Clock3Icon className="size-3.5 shrink-0" aria-hidden="true" />{" "}
      {formatRelativeTime(freshness.ageSeconds)}
      {tr("上报")}
    </span>
  );
}

function ProjectListSkeleton() {
  return <Skeleton className="h-64" aria-label={tr("正在加载项目")} />;
}

function formatMetric(value: number) {
  return compactNumber.format(value);
}

function formatRelativeTime(seconds: number) {
  if (seconds < 60) return tr("刚刚");
  if (seconds < 3600) return tr("{0} 分钟前", Math.round(seconds / 60));
  if (seconds < 24 * 3600) return tr("{0} 小时前", Math.round(seconds / 3600));
  return tr("{0} 天前", Math.round(seconds / (24 * 3600)));
}

function statusLabel(status: Project["status"]) {
  return { active: tr("接收已启用"), disabled: tr("接收已停用"), deleting: tr("删除中") }[status];
}
