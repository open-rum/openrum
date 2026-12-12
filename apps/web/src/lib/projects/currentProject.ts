import type { Project } from "@/lib/api/projects";

const recentProjectPrefix = "openrum:recent-project:";

export function recentProjectStorageKey(organizationId: string) {
  return `${recentProjectPrefix}${organizationId}`;
}

export function rememberProject(project: Pick<Project, "id" | "organizationId">) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(recentProjectStorageKey(project.organizationId), project.id);
  } catch {
    // Storage can be unavailable in hardened/private browser contexts.
  }
}

export function readRecentProjectId(organizationId: string) {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(recentProjectStorageKey(organizationId));
  } catch {
    return null;
  }
}

export function projectIdFromPathname(pathname: string) {
  if (import.meta.env.VITE_DEMO_MODE === "true" && pathname.startsWith(import.meta.env.BASE_URL)) {
    pathname = pathname.slice(import.meta.env.BASE_URL.length - 1);
  }
  const match = pathname.match(/^\/(?:projects|settings\/project)\/([^/]+)(?:\/|$)/);
  return match ? decodeURIComponent(match[1]) : undefined;
}

export function selectProject(
  projects: Project[],
  organizationId: string,
  requestedProjectId?: string,
) {
  const requested = projects.find((project) => project.id === requestedProjectId);
  if (requested) return requested;
  const recentProjectId = readRecentProjectId(organizationId);
  return projects.find((project) => project.id === recentProjectId) ?? projects[0];
}
