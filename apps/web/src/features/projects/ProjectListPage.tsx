import { tr } from "@/i18n";
import { useCallback, useLayoutEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { AsyncError } from "@/components/ui/AsyncState";
import { ConsolePage, ConsolePageHeader } from "@/components/layout/ConsolePage";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { KpiGridSkeleton, SkeletonGroup } from "@/components/ui/skeleton";
import {
  canManageProjects,
  isOrganizationAccessDenied,
  listOrganizations,
  listProjects,
  retryProjectList,
} from "@/lib/api/projects";
import {
  removeOrganizationAccess,
  useCurrentOrganization,
  useOrganizationSelector,
} from "@/lib/projects/currentOrganization";
import { ProjectEmptyState } from "./ProjectEmptyState";
import { ProjectGroups } from "./ProjectGroups";

export function ProjectListPage() {
  const currentOrganization = useCurrentOrganization();
  const queryClient = useQueryClient();
  const organizationsQuery = useQuery({
    queryKey: ["organizations"],
    queryFn: listOrganizations,
  });
  const organizations = organizationsQuery.data?.organizations ?? [];
  const [organizationId, setOrganizationId] = useOrganizationSelector(organizations);
  const organization = organizations.find((item) => item.id === organizationId);
  const projectsQuery = useQuery({
    queryKey: ["projects", organizationId],
    queryFn: ({ signal }) => listProjects(organizationId, signal),
    enabled: Boolean(organizationId),
    retry: retryProjectList,
  });
  const denyInStandaloneList = useCallback(
    (id: string) => {
      removeOrganizationAccess(queryClient, id);
    },
    [queryClient],
  );
  const denyOrganization = currentOrganization?.denyOrganization ?? denyInStandaloneList;
  const accessDenied = isOrganizationAccessDenied(projectsQuery.error);
  useLayoutEffect(() => {
    if (organizationId && accessDenied) denyOrganization(organizationId);
  }, [accessDenied, denyOrganization, organizationId]);
  const projects = accessDenied ? [] : (projectsQuery.data?.projects ?? []);
  const isEmpty =
    !organizationsQuery.isLoading &&
    !projectsQuery.isLoading &&
    Boolean(organizationsQuery.data) &&
    !projectsQuery.error &&
    projects.length === 0;

  return (
    <ConsolePage width="wide">
      <ConsolePageHeader
        title={tr("项目")}
        className="[&>div]:flex-row [&>div]:items-center [&>div]:justify-between [&>div]:gap-3 [&_[data-console-page-actions]]:min-w-0 [&_[data-console-page-actions]]:shrink [&_[data-console-page-actions]]:justify-end"
        actions={
          <>
            {organizations.length > 1 ? (
              <Select value={organizationId} onValueChange={setOrganizationId}>
                <SelectTrigger aria-label={tr("组织")} className="max-w-32 sm:min-w-44 sm:max-w-56">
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
      {organization && projects.length ? (
        <ProjectGroups
          organizations={organizations}
          organization={organization}
          projects={projects}
          onOrganizationDenied={denyOrganization}
        />
      ) : null}
    </ConsolePage>
  );
}

function ProjectListSkeleton() {
  return (
    <SkeletonGroup aria-label={tr("正在加载项目")}>
      <KpiGridSkeleton count={3} />
    </SkeletonGroup>
  );
}
