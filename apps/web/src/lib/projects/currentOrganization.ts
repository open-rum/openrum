import { createContext, useContext, useState } from "react";
import type { Organization } from "@/lib/api/projects";

export const CurrentOrganizationContext = createContext<{
  organization?: Organization;
  selectOrganization: (id: string) => void;
  openCreateOrganization: (trigger: HTMLButtonElement | null) => void;
} | null>(null);

export function useCurrentOrganization() {
  return useContext(CurrentOrganizationContext);
}

export function useOrganizationSelector(organizations: Organization[]) {
  const current = useCurrentOrganization();
  const [localId, setLocalId] = useState("");
  return current
    ? ([current.organization?.id ?? "", current.selectOrganization] as const)
    : ([localId || organizations[0]?.id || "", setLocalId] as const);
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
