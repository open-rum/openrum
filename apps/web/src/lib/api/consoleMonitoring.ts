import { queryOptions } from "@tanstack/react-query";
import { apiFetch } from "@/lib/auth/session";

export type ConsoleMonitoring = {
  dsn: string;
  apiSampleRate?: number;
  projectId?: string;
  organizationId?: string;
};

export function consoleMonitoringQueryOptions() {
  return queryOptions({
    queryKey: ["console-monitoring"],
    queryFn: async ({ signal }) =>
      (await apiFetch<ConsoleMonitoring | undefined>("/api/v1/console-monitoring", { signal })) ??
      null,
  });
}
