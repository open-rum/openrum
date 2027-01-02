import { apiFetch, csrfHeaders, HTTPError } from "@/lib/auth/session";
import { z } from "zod";
import { requestJSON } from "./client";

export type OrganizationRole = "owner" | "admin" | "member" | "viewer";

export type Organization = {
  id: string;
  name: string;
  slug: string;
  system?: boolean;
  role: OrganizationRole;
  createdAt: string;
  updatedAt: string;
};

export type ProjectStatus = "active" | "disabled" | "deleting";
export type SDKPlatform =
  | "javascript"
  | "react"
  | "vue"
  | "nextjs"
  | "nuxt"
  | "angular"
  | "svelte"
  | "android"
  | "ios"
  | "flutter"
  | "harmonyos"
  | "react-native"
  | "wechat-miniprogram";

export function isNativeSDKPlatform(platform?: SDKPlatform): boolean {
  return (
    platform === "android" ||
    platform === "ios" ||
    platform === "harmonyos" ||
    platform === "flutter" ||
    platform === "react-native" ||
    platform === "wechat-miniprogram"
  );
}

export type OverLimitBehavior = "reject" | "sample";

export type Project = {
  id: string;
  organizationId: string;
  name: string;
  description?: string;
  system?: boolean;
  slug: string;
  sdkPlatform: SDKPlatform;
  allowedOrigins: string[];
  /** Default environment selected when the project opens. */
  environment: string;
  /** Environments accepted by Ingest for this project. */
  environments: string[];
  retentionDays: number;
  eventSampleRate: number;
  apiSampleRate: number;
  errorSampleRate: number;
  /** Share of successful static resource loads reported; absent from an older server. */
  resourceSampleRate?: number;
  /** Null when the project has no override and the instance default applies. */
  ingestRateLimit: number | null;
  overLimitBehavior: OverLimitBehavior;
  /** What "default" currently means, so the Console does not hard-code it. */
  defaultIngestRateLimit: number;
  /**
   * Browser SDK error limits. Null (or absent from an older server) when the project
   * keeps the SDK's own values.
   */
  errorDedupeWindowMs?: number | null;
  maxErrorsPerMinute?: number | null;
  /** ISO 4217 code revenue is labelled with, or empty when none was chosen. Never converts. */
  revenueCurrency?: string;
  status: ProjectStatus;
  role: OrganizationRole;
  createdAt: string;
  updatedAt: string;
  dsn?: string;
};

export type ProjectDataPurgeStatus =
  "idle" | "queued" | "running" | "retry" | "verifying" | "completed" | "failed";

export type ProjectDataPurge = {
  projectId: string;
  status: ProjectDataPurgeStatus;
  attempts: number;
  lastError: string;
  deadlineAt?: string;
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string;
};

export type OrganizationMember = {
  userId: string;
  email: string;
  displayName: string;
  /** Profile picture reference, see lib/avatar.ts. Absent when none was chosen. */
  avatar?: string;
  role: OrganizationRole;
  createdAt: string;
  updatedAt: string;
};

const protectedRequest = { redirectOnUnauthorized: true } as const;

export function listOrganizations({ signal }: { signal?: AbortSignal } = {}) {
  return apiFetch<{ organizations: Organization[] }>(
    "/api/v1/organizations",
    { signal },
    protectedRequest,
  );
}

export function createOrganization(input: { name: string; slug: string }) {
  return apiFetch<Organization>(
    "/api/v1/organizations",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify(input),
    },
    protectedRequest,
  );
}

export function listProjects(organizationId: string, signal?: AbortSignal) {
  return apiFetch<{ projects: Project[] }>(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/projects`,
    { signal },
    protectedRequest,
  );
}

export function isOrganizationAccessDenied(error: unknown) {
  return (
    error instanceof HTTPError &&
    (error.status === 403 || error.status === 404 || error.code === "FORBIDDEN")
  );
}

export function retryProjectList(failureCount: number, error: unknown) {
  return failureCount < 1 && !isOrganizationAccessDenied(error);
}

const isoTimeSchema = z.iso.datetime({ offset: true });
const projectListSummarySchema = z.object({
  hasData: z.boolean(),
  pageViews: z.number().nonnegative(),
  uniqueUsers: z.number().int().nonnegative(),
  errorEvents: z.number().int().nonnegative(),
  latestReceivedAt: isoTimeSchema.nullable(),
  series: z.array(z.object({ bucket: isoTimeSchema, errorEvents: z.number().int().nonnegative() })),
});

const projectListSummariesSchema = z.object({
  from: isoTimeSchema,
  to: isoTimeSchema,
  intervalSeconds: z.number().int().positive(),
  receptionAvailable: z.boolean(),
  summaries: z.record(z.string(), projectListSummarySchema),
});

export type ProjectListSummary = z.infer<typeof projectListSummarySchema>;
export type ProjectListSummaries = z.infer<typeof projectListSummariesSchema>;

export function getProjectListSummaries(organizationId: string, signal: AbortSignal) {
  return requestJSON(
    projectListSummariesSchema,
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/projects/summary`,
    { signal },
  );
}

export type ReportedEnvironment = { name: string; lastSeenAt: string };

/** Environments that have actually reported data for the project, most recent first. */
export function getReportedEnvironments(projectId: string, signal?: AbortSignal) {
  return apiFetch<{ environments: ReportedEnvironment[] }>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/environments`,
    { signal },
    protectedRequest,
  );
}

export function getProject(projectId: string, signal?: AbortSignal) {
  return apiFetch<Project>(
    `/api/v1/projects/${encodeURIComponent(projectId)}`,
    { signal },
    protectedRequest,
  );
}

export function createProject(
  organizationId: string,
  input: {
    name: string;
    description?: string;
    sdkPlatform: SDKPlatform;
    allowedOrigins: string[];
    resourceSampleRate: number;
    eventSampleRate: number;
    apiSampleRate: number;
    errorSampleRate: number;
  },
) {
  return apiFetch<Project>(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/projects`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify(input),
    },
    protectedRequest,
  );
}

// Fields the Console can edit from project settings. Callers send only what changed, so
// the server keeps the rest untouched via COALESCE.
export type ProjectUpdate = {
  name?: string;
  description?: string;
  sdkPlatform?: SDKPlatform;
  allowedOrigins?: string[];
  environment?: string;
  environments?: string[];
  eventSampleRate?: number;
  apiSampleRate?: number;
  errorSampleRate?: number;
  resourceSampleRate?: number;
  /**
   * Omit to leave the override alone; send null to clear it back to the
   * instance default. The server distinguishes the two.
   */
  ingestRateLimit?: number | null;
  /** Same convention: null clears the override and the SDK's own value applies. */
  errorDedupeWindowMs?: number | null;
  maxErrorsPerMinute?: number | null;
  overLimitBehavior?: OverLimitBehavior;
  /** An ISO 4217 code from `REVENUE_CURRENCIES`, or an empty string to clear it. */
  revenueCurrency?: string;
  status?: Exclude<ProjectStatus, "deleting">;
};

export function updateProject(projectId: string, input: ProjectUpdate) {
  return apiFetch<Project>(
    `/api/v1/projects/${encodeURIComponent(projectId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify(input),
    },
    protectedRequest,
  );
}

/** Permanently deletes the project's data; the project row is kept, marked deleting. */
export function deleteProject(projectId: string) {
  return apiFetch<{ status: "deleting"; deadlineHours: number }>(
    `/api/v1/projects/${encodeURIComponent(projectId)}`,
    { method: "DELETE", headers: csrfHeaders() },
    protectedRequest,
  );
}

export function getProjectDataPurge(projectId: string, signal?: AbortSignal) {
  return apiFetch<ProjectDataPurge>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/data-purge`,
    { signal },
    protectedRequest,
  );
}

export function createProjectDataPurge(projectId: string, confirmation: string) {
  return apiFetch<ProjectDataPurge>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/data-purge`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify({ confirmation }),
    },
    protectedRequest,
  );
}

export function listMembers(organizationId: string) {
  return apiFetch<{ members: OrganizationMember[] }>(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/members`,
    {},
    protectedRequest,
  );
}

export function addMember(
  organizationId: string,
  input: { email: string; role: OrganizationRole },
) {
  return apiFetch<OrganizationMember>(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/members`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify(input),
    },
    protectedRequest,
  );
}

export function updateMemberRole(organizationId: string, userId: string, role: OrganizationRole) {
  return apiFetch<OrganizationMember>(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/members/${encodeURIComponent(userId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify({ role }),
    },
    protectedRequest,
  );
}

export function removeMember(organizationId: string, userId: string) {
  return apiFetch<void>(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/members/${encodeURIComponent(userId)}`,
    { method: "DELETE", headers: csrfHeaders() },
    protectedRequest,
  );
}

export function canManageProjects(role: OrganizationRole) {
  return role === "owner" || role === "admin";
}

export function canManageMembers(role: OrganizationRole) {
  return role === "owner" || role === "admin";
}
