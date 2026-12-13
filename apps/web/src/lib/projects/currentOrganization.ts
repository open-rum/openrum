import { createContext, useContext, useState } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type { Organization } from "@/lib/api/projects";

export const CurrentOrganizationContext = createContext<{
  organization?: Organization;
  selectOrganization: (id: string) => void;
  openCreateOrganization: (trigger: HTMLButtonElement | null) => void;
  denyOrganization?: (id: string) => void;
} | null>(null);

export function useCurrentOrganization() {
  return useContext(CurrentOrganizationContext);
}

export function useOrganizationSelector(organizations: Organization[]) {
  const current = useCurrentOrganization();
  const [localId, setLocalId] = useState("");
  return current
    ? ([current.organization?.id ?? "", current.selectOrganization] as const)
    : ([
        organizations.find(({ id }) => id === localId)?.id ?? organizations[0]?.id ?? "",
        setLocalId,
      ] as const);
}

export function removeOrganizationAccess(client: QueryClient, id: string) {
  const key = ["organizations"];
  const cached = client.getQueryData<{ organizations: Organization[] }>(key);
  client.removeQueries({ queryKey: ["projects", id], exact: true });
  client.removeQueries({ queryKey: ["project-list-summaries", id], exact: true });
  if (!cached?.organizations.some((organization) => organization.id === id)) return;

  // An organization list begun before the refusal can still contain old membership.
  // Keep the filtered cache usable even if the next read temporarily fails.
  void client.cancelQueries({ queryKey: key, exact: true });
  const organizations = cached.organizations.filter((organization) => organization.id !== id);
  client.setQueryData(key, { ...cached, organizations });
  void client.invalidateQueries({ queryKey: key, exact: true });
}

export function readOrganizationPreference(userId: string) {
  try {
    return window.localStorage.getItem(`openrum:organization:${userId}`) ?? "";
  } catch {
    return "";
  }
}

export function rememberOrganization(userId: string, organizationId: string) {
  try {
    window.localStorage.setItem(`openrum:organization:${userId}`, organizationId);
  } catch {
    // Browser storage can be unavailable.
  }
}
