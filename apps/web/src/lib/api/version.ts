import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { requestJSON } from "./client";

const isoTime = z.iso.datetime({ offset: true });

export const systemVersionSchema = z.object({
  currentVersion: z.string(),
  checkEnabled: z.boolean(),
  docsUrl: z.string().url().optional(),
  latestVersion: z.string().optional(),
  updateAvailable: z.boolean().optional(),
  releaseUrl: z.string().url().optional(),
  publishedAt: isoTime.optional(),
  checkStatus: z.enum(["ok", "disabled", "unavailable"]).optional(),
  deployment: z.enum(["compose", "kubernetes"]).optional(),
});

export type SystemVersion = z.infer<typeof systemVersionSchema>;

const dismissedUpdateKey = "openrum-dismissed-update-version";

export function currentVersionQueryOptions() {
  return queryOptions({
    queryKey: ["system", "version", "current"],
    queryFn: ({ signal }) =>
      requestJSON(
        systemVersionSchema.pick({ currentVersion: true }),
        "/api/v1/system/version/current",
        {
          signal,
          redirectOnUnauthorized: false,
        },
      ),
    staleTime: 30 * 60 * 1000,
    retry: false,
  });
}

export function systemVersionQueryOptions() {
  return queryOptions({
    queryKey: ["system", "version"],
    queryFn: ({ signal }) => requestJSON(systemVersionSchema, "/api/v1/system/version", { signal }),
    staleTime: 30 * 60 * 1000,
    retry: false,
  });
}

export function readDismissedUpdateVersion(): string | null {
  try {
    return window.localStorage.getItem(dismissedUpdateKey);
  } catch {
    return null;
  }
}

export function dismissUpdateVersion(version: string) {
  try {
    window.localStorage.setItem(dismissedUpdateKey, version);
  } catch {
    // Ignore quota / private-mode failures; the banner can reappear this session.
  }
}

export function isUpdateDismissed(latestVersion: string | undefined): boolean {
  if (!latestVersion) return false;
  return readDismissedUpdateVersion() === latestVersion;
}

/**
 * Short Product label for the Console. Go module pseudo-versions such as
 * `v0.1.4-0.20261127…+dirty` become `v0.1.4`.
 */
export function formatDisplayVersion(version: string): string {
  const trimmed = version.trim();
  const match = /^v(\d+\.\d+\.\d+)/i.exec(trimmed);
  return match ? `v${match[1]}` : trimmed;
}
