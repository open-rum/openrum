import { switchedProjectDestination } from "@/demo/mode";
import { tr } from "@/i18n";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ConsolePage } from "@/components/layout/ConsolePage";
import { AsyncError } from "@/components/ui/AsyncState";
import { Skeleton } from "@/components/ui/skeleton";
import { listOrganizations, listProjects } from "@/lib/api/projects";
import { consoleMonitoringQueryOptions } from "@/lib/api/consoleMonitoring";
import { readRecentProjectId, rememberProject, selectProject } from "@/lib/projects/currentProject";
import { useCurrentOrganization } from "@/lib/projects/currentOrganization";

export function ProjectEntryPage() {
  const navigate = useNavigate();
  const organizations = useQuery({ queryKey: ["organizations"], queryFn: listOrganizations });
  const monitoring = useQuery(consoleMonitoringQueryOptions());
  const current = useCurrentOrganization();
  const accessible = organizations.data?.organizations ?? [];
  const recent = accessible.find(({ id }) => readRecentProjectId(id));
  const organization = current
    ? current.organization
    : (recent ??
      accessible.find(({ id }) => id === monitoring.data?.organizationId) ??
      accessible[0]);
  const projects = useQuery({
    queryKey: ["projects", organization?.id],
    queryFn: () => listProjects(organization!.id),
    enabled: Boolean(organization),
  });
  const project = organization
    ? selectProject(
        projects.data?.projects ?? [],
        organization.id,
        readRecentProjectId(organization.id) ? undefined : monitoring.data?.projectId,
      )
    : undefined;
  useEffect(() => {
    if (organizations.error || projects.error) return;
    if (organizations.isLoading || projects.isLoading || monitoring.isLoading) return;
    if (!organization || !project) {
      void navigate({ to: "/projects", replace: true });
      return;
    }
    rememberProject(project);
    if (import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE !== "true") {
      const destination = switchedProjectDestination(project.id, window.location.search);
      if (destination) {
        void navigate({ ...destination, replace: true });
        return;
      }
    }
    void navigate({
      to: "/projects/$projectId/overview",
      params: { projectId: project.id },
      replace: true,
    });
  }, [
    navigate,
    organization,
    organizations.error,
    organizations.isLoading,
    monitoring.isLoading,
    project,
    projects.error,
    projects.isLoading,
  ]);

  if (organizations.error || projects.error) {
    return (
      <ConsolePage width="wide">
        <AsyncError
          error={organizations.error ?? projects.error}
          title={tr("无法确定默认项目")}
          remediation={tr("请检查 API 服务后重试；最近使用的项目记录不会被清除。")}
          onRetry={() => {
            void organizations.refetch();
            void projects.refetch();
          }}
        />
      </ConsolePage>
    );
  }

  return (
    <ConsolePage width="wide" aria-label={tr("正在打开项目")}>
      <Skeleton className="h-20" />
      <Skeleton className="h-64" />
    </ConsolePage>
  );
}
