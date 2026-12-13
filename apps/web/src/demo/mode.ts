import { projectSwitchDestination } from "@/features/projects/projectSwitchDestination";
import { localPlayground } from "@/lib/appBase";
const mockKey = "openrum.devMockMode";

function readDevMockMode() {
  try {
    return localStorage.getItem(mockKey) === "true";
  } catch {
    return false;
  }
}

// Snapshot once per document. Another tab changing storage must never redirect
// an in-flight demo session's requests to the real backend.
export const devMockMode =
  import.meta.env.DEV &&
  import.meta.env.VITE_DEMO_MODE !== "true" &&
  (localPlayground || readDevMockMode());

// Let the next document resolve its own accessible, most recent project.
// The placeholder carries the module, never the other source's project or detail ID.
const pageKey = "mockPage";

function switchPath({ pathname, search }: Location) {
  if (!pathname || pathname === "/") return "/";
  if (
    /^\/(?:projects(?:\/new)?|usage|settings\/(?:account|org|instance)(?:\/[a-z-]+)?)$/.test(
      pathname,
    )
  )
    return pathname;
  const page = pathname
    .replace(/^\/(funnels|paths|retention)$/, "/projects/_/analytics/$1")
    .replace(
      /^\/(sessions|events|issues|performance|apis|resources|alerts|onboarding)$/,
      "/projects/_/$1",
    );
  const destination = projectSwitchDestination("_", page, search);
  const params = new URLSearchParams(destination.search);
  params.set(pageKey, destination.to);
  return "/?" + params;
}

export function switchedProjectDestination(projectId: string, search: string) {
  const page = new URLSearchParams(search).get(pageKey);
  // Re-apply the route allowlist rather than navigating to an arbitrary URL.
  return page ? projectSwitchDestination(projectId, page, search) : undefined;
}

export function switchDevMockMode() {
  if (!import.meta.env.DEV || import.meta.env.VITE_DEMO_MODE === "true" || localPlayground) return;
  const target = switchPath(window.location);
  if (devMockMode) localStorage.removeItem(mockKey);
  else localStorage.setItem(mockKey, "true");
  // A fresh document isolates the two query clients. Login resumes an existing
  // session directly and preserves the destination if authentication is needed.
  const login = target === "/" ? "/login" : "/login?returnTo=" + encodeURIComponent(target);
  window.location.replace(devMockMode ? login : target);
}
