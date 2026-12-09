import { queryOptions } from "@tanstack/react-query";
import { apiFetch } from "@/lib/auth/session";

export function consoleMonitoringQueryOptions() {
  return queryOptions({
    queryKey: ["console-monitoring"],
    queryFn: async ({ signal }) =>
      (await apiFetch<{ dsn: string; projectId?: string; organizationId?: string } | undefined>(
        "/api/v1/console-monitoring",
        { signal },
      )) ?? null,
  });
}
