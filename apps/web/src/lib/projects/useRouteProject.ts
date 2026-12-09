import { useQuery } from "@tanstack/react-query";
import { getProject, listOrganizations, listProjects } from "@/lib/api/projects";
import { useCurrentOrganization } from "./currentOrganization";
import { selectProject } from "./currentProject";

export function useRouteProject(projectId?: string) {
  const current = useCurrentOrganization();
  const direct = useQuery({
    queryKey: ["project", projectId],
    queryFn: ({ signal }) => getProject(projectId!, signal),
    enabled: Boolean(projectId),
  });
  const organizations = useQuery({
    queryKey: ["organizations"],
    queryFn: () => listOrganizations(),
    enabled: !projectId && !current,
  });
  const organizationId = current
    ? current.organization?.id
    : organizations.data?.organizations[0]?.id;
  const projects = useQuery({
    queryKey: ["projects", organizationId],
    queryFn: () => listProjects(organizationId!),
    enabled: !projectId && Boolean(organizationId),
  });

  if (projectId) {
    return {
      project: direct.isError ? undefined : direct.data,
      isLoading: direct.isLoading,
      error: direct.error,
      retry: direct.refetch,
    };
  }
  return {
    project:
      organizationId && projects.data
        ? selectProject(projects.data.projects, organizationId)
        : undefined,
    isLoading: organizations.isLoading || projects.isLoading,
    error: organizations.error ?? projects.error,
    retry: organizations.error ? organizations.refetch : projects.refetch,
  };
}
