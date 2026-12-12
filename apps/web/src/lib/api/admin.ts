import { tr } from "@/i18n";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { requestJSON, requestNoContent } from "./client";
import { csrfHeaders } from "@/lib/auth/session";

const isoTime = z.iso.datetime({ offset: true });

export const adminUpdateSchema = z.object({
  latestVersion: z.string().optional(),
  updateAvailable: z.boolean(),
  releaseUrl: z.string().url().optional(),
  publishedAt: isoTime.optional(),
  checkStatus: z.enum(["ok", "disabled", "unavailable"]),
  checkEnabled: z.boolean(),
});

export const adminOverviewSchema = z.object({
  version: z.string(),
  environment: z.string(),
  deploymentMode: z.enum(["standalone", "kubernetes"]),
  deployment: z.enum(["compose", "kubernetes"]).optional(),
  startedAt: isoTime,
  uptimeSeconds: z.number().int().nonnegative(),
  lastMigrationAt: isoTime.nullable(),
  dependencies: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      status: z.enum(["healthy", "unhealthy", "configured", "not_configured", "unknown"]),
      latencyMs: z.number().int().nonnegative().nullable(),
      detail: z.string(),
    }),
  ),
  pipeline: z.object({
    latestEventAt: isoTime.nullable(),
    kafkaLag: z.number().int().nonnegative().nullable(),
    failedJobs: z.number().int().nonnegative().nullable(),
    capacity: z.object({
      status: z.enum(["available", "unknown"]),
      mode: z.enum(["normal", "warning", "sampling", "blocked", "unknown"]),
      pressure: z.enum(["normal", "warning", "critical", "unknown"]),
      usedBytes: z.number().nonnegative().nullable(),
      freeBytes: z.number().nonnegative().nullable(),
      capacityBytes: z.number().nonnegative().nullable(),
      usedPercent: z.number().nonnegative().max(100).nullable(),
      automaticSamplingActive: z.boolean(),
      automaticSamplingRate: z.number().min(0).max(1).nullable(),
      ingestBlocked: z.boolean(),
      observedAt: isoTime.nullable(),
      detail: z.string(),
    }),
  }),
  update: adminUpdateSchema.optional(),
});

export type AdminOverview = z.infer<typeof adminOverviewSchema>;

export type ReauthenticationCredentials =
  { currentPassword: string } | { ldap: { username: string; password: string } };

export function reauthenticateAdmin(input: ReauthenticationCredentials) {
  return requestJSON(
    z.object({ elevated: z.literal(true), expiresInSeconds: z.number().int().positive() }),
    "/api/v1/auth/reauthenticate",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify(input),
    },
  );
}

export function adminOverviewQueryOptions() {
  return queryOptions({
    queryKey: ["admin", "overview"],
    queryFn: ({ signal }) => requestJSON(adminOverviewSchema, "/api/v1/admin/overview", { signal }),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export const objectStorageStatusSchema = z.object({
  provider: z.enum(["none", "oss", "s3"]),
  providerLabel: z.string(),
  configured: z.boolean(),
  region: z.string(),
  bucket: z.string(),
  endpoint: z.string(),
  diagnosticPrefix: z.string(),
  credentialSource: z.enum([
    "none",
    "ram_role",
    "iam_role",
    "environment",
    "kubernetes_secret",
    "managed_encrypted",
  ]),
  maskedIdentity: z.string(),
  managedBy: z.string(),
  testAvailable: z.boolean(),
  managedSecretsAvailable: z.boolean(),
  configurationSource: z.string(),
  // False once storage refused a delete: uploads still work, deletions leave objects.
  deleteAllowed: z.boolean().default(true),
  // Ready Source Map objects in the active Bucket; absent when usage is unavailable.
  artifactCount: z.number().int().nonnegative().optional(),
  artifactBytes: z.number().int().nonnegative().optional(),
});

export const objectStorageProbeSchema = z.object({
  success: z.boolean(),
  errorCode: z.string().optional(),
  detail: z.string().optional(),
  startedAt: isoTime,
  durationMs: z.number().int().nonnegative(),
  steps: z.array(
    z.object({
      name: z.enum(["write", "read", "delete", "multipart_create", "multipart_abort"]),
      status: z.enum(["passed", "failed"]),
      errorCode: z.string().optional(),
      detail: z.string().optional(),
      latencyMs: z.number().int().nonnegative(),
    }),
  ),
  // Limits that do not block saving: "delete_forbidden", "cleanup_failed",
  // "multipart_forbidden", "multipart_failed", "abort_forbidden", "abort_failed".
  warnings: z.array(z.string()).default([]),
});

export type ObjectStorageStatus = z.infer<typeof objectStorageStatusSchema>;
export type ObjectStorageProbe = z.infer<typeof objectStorageProbeSchema>;

export function objectStorageStatusQueryOptions() {
  return queryOptions({
    queryKey: ["admin", "object-storage"],
    queryFn: ({ signal }) =>
      requestJSON(objectStorageStatusSchema, "/api/v1/admin/object-storage", { signal }),
  });
}

export function testObjectStorage() {
  return requestJSON(objectStorageProbeSchema, "/api/v1/admin/object-storage/test", {
    method: "POST",
    headers: csrfHeaders(),
  });
}

export function putManagedObjectStorage(input: {
  provider: "oss" | "s3";
  endpoint: string;
  bucket: string;
  region: string;
  forcePathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
}) {
  return requestJSON(
    z.object({
      configured: z.literal(true),
      version: z.number().int().positive(),
      keyId: z.string(),
      probe: objectStorageProbeSchema,
    }),
    "/api/v1/admin/object-storage/managed",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify(input),
    },
  );
}

export const emailSecuritySchema = z.enum(["starttls", "tls", "none"]);
export type EmailSecurity = z.infer<typeof emailSecuritySchema>;

export const emailStatusSchema = z.object({
  configured: z.boolean(),
  // "deployment" is read-only: it comes from SMTP_* environment variables or Helm values.
  source: z.enum(["none", "deployment", "managed"]),
  locked: z.boolean(),
  managedSecretsAvailable: z.boolean(),
  settings: z
    .object({
      host: z.string(),
      port: z.number().int(),
      security: emailSecuritySchema,
      username: z.string(),
      from: z.string(),
      passwordSet: z.boolean(),
    })
    .nullable(),
  // A Console-managed server is stored, but the deployment's takes precedence over it.
  managedOverridden: z.boolean(),
  updatedAt: isoTime.optional(),
});

// Delivery stages the API reports, in the order an attempt passes through them.
export const emailDeliveryResultSchema = z.object({
  success: z.boolean(),
  stage: z.enum(["connect", "tls", "auth", "sender", "recipient", "send"]).optional(),
  message: z.string().optional(),
  recipient: z.string().optional(),
});

export type EmailStatus = z.infer<typeof emailStatusSchema>;
export type EmailDeliveryResult = z.infer<typeof emailDeliveryResultSchema>;

export function emailStatusQueryOptions() {
  return queryOptions({
    queryKey: ["admin", "email"],
    queryFn: ({ signal }) => requestJSON(emailStatusSchema, "/api/v1/admin/email", { signal }),
  });
}

export function testEmail() {
  return requestJSON(emailDeliveryResultSchema, "/api/v1/admin/email/test", {
    method: "POST",
    headers: csrfHeaders(),
  });
}

export function putManagedEmail(input: {
  host: string;
  // 0 lets the API pick the conventional port for the security mode.
  port: number;
  security: EmailSecurity;
  username: string;
  password: string;
  from: string;
}) {
  return requestJSON(
    z.object({ configured: z.literal(true), version: z.number().int().positive() }),
    "/api/v1/admin/email/managed",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify(input),
    },
  );
}

export function deleteManagedEmail() {
  return requestNoContent(
    "/api/v1/admin/email/managed",
    { method: "DELETE", headers: csrfHeaders() },
    tr("无法移除邮件服务配置。"),
  );
}

export const adminSettingSchema = z.object({
  namespace: z.string(),
  key: z.string(),
  effectiveValue: z.number().int(),
  source: z.enum(["default", "instance", "project", "deployment"]),
  locked: z.boolean(),
  version: z.number().int().nonnegative(),
  updatedAt: isoTime.nullable(),
});

export const adminConfigurationSchema = z.object({ settings: z.array(adminSettingSchema) });
export type AdminSetting = z.infer<typeof adminSettingSchema>;

export function adminConfigurationQueryOptions() {
  return queryOptions({
    queryKey: ["admin", "configuration"],
    queryFn: ({ signal }) =>
      requestJSON(adminConfigurationSchema, "/api/v1/admin/configuration", { signal }),
  });
}

export function updateAdminSetting(input: {
  namespace: string;
  key: string;
  value: number;
  expectedVersion: number;
}) {
  return requestJSON(adminSettingSchema, "/api/v1/admin/configuration", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...csrfHeaders() },
    body: JSON.stringify(input),
  });
}

export const retentionPreviewSchema = z.object({
  previewToken: z.string(),
  expiresAt: isoTime,
  projectId: z.string(),
  rawDays: z.number().int().positive(),
  aggregateDays: z.number().int().positive(),
  affectedRows: z.number().int().nonnegative(),
  deleteRows: z.number().int().nonnegative(),
  cannotRestoreDeletedData: z.boolean(),
  steps: z.array(
    z.object({
      table: z.string(),
      timeColumn: z.string(),
      month: z.number().int(),
      retentionDays: z.number().int().positive(),
      affectedRows: z.number().int().nonnegative(),
      deleteRows: z.number().int().nonnegative(),
    }),
  ),
});

export const maintenanceJobSchema = z.object({
  id: z.string(),
  type: z.string(),
  status: z.enum(["queued", "running", "retry", "completed", "failed"]),
  projectId: z.string(),
  rawDays: z.number().int().positive(),
  aggregateDays: z.number().int().positive(),
  affectedRows: z.number().int().nonnegative(),
  deleteRows: z.number().int().nonnegative(),
  totalSteps: z.number().int().nonnegative(),
  completedSteps: z.number().int().nonnegative(),
  attempts: z.number().int().nonnegative(),
  lastError: z.string().optional(),
  createdAt: isoTime,
  updatedAt: isoTime,
  startedAt: isoTime.nullable(),
  completedAt: isoTime.nullable(),
});

export type RetentionPreview = z.infer<typeof retentionPreviewSchema>;
export type MaintenanceJob = z.infer<typeof maintenanceJobSchema>;

export function previewRetention(input: {
  projectId: string;
  rawDays: number;
  aggregateDays: number;
}) {
  return requestJSON(retentionPreviewSchema, "/api/v1/admin/retention-policy/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...csrfHeaders() },
    body: JSON.stringify(input),
  });
}

export function createRetentionJob(input: { previewToken: string } & ReauthenticationCredentials) {
  return requestJSON(maintenanceJobSchema, "/api/v1/admin/retention-jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...csrfHeaders() },
    body: JSON.stringify(input),
  });
}

export function maintenanceJobsQueryOptions() {
  return queryOptions({
    queryKey: ["admin", "maintenance-jobs"],
    queryFn: ({ signal }) =>
      requestJSON(
        z.object({ jobs: z.array(maintenanceJobSchema) }),
        "/api/v1/admin/maintenance-jobs",
        {
          signal,
        },
      ),
    refetchInterval: (query) =>
      query.state.data?.jobs.some((job) => ["queued", "running", "retry"].includes(job.status))
        ? 3_000
        : false,
  });
}

export const emergencyCleanupJobSchema = z.object({
  id: z.string(),
  status: z.enum(["queued", "running", "retry", "completed", "failed"]),
  usedBytesBefore: z.number().int().nonnegative(),
  capacityBytes: z.number().int().positive(),
  estimatedReleaseBytes: z.number().int().nonnegative(),
  targetUsedPercent: z.number().int().min(1).max(99),
  protectedAfter: isoTime,
  canReachTarget: z.boolean(),
  totalSteps: z.number().int().positive(),
  completedSteps: z.number().int().nonnegative(),
  attempts: z.number().int().nonnegative(),
  lastError: z.string().optional(),
  createdAt: isoTime,
  updatedAt: isoTime,
  startedAt: isoTime.nullable(),
  completedAt: isoTime.nullable(),
});

export const emergencyCleanupPreviewSchema = z.object({
  previewToken: z.string(),
  expiresAt: isoTime,
  usedBytes: z.number().int().nonnegative(),
  capacityBytes: z.number().int().positive(),
  estimatedReleaseBytes: z.number().int().positive(),
  projectedUsedBytes: z.number().int().nonnegative(),
  targetUsedPercent: z.number().int().min(1).max(99),
  protectedAfter: isoTime,
  canReachTarget: z.boolean(),
  groups: z.array(
    z.object({
      projectId: z.string(),
      projectName: z.string(),
      month: z.number().int(),
      affectedRows: z.number().int().nonnegative(),
      estimatedBytes: z.number().int().positive(),
      oldestAt: isoTime,
      newestAt: isoTime,
    }),
  ),
});

export type EmergencyCleanupJob = z.infer<typeof emergencyCleanupJobSchema>;
export type EmergencyCleanupPreview = z.infer<typeof emergencyCleanupPreviewSchema>;

export function previewEmergencyCleanup() {
  return requestJSON(emergencyCleanupPreviewSchema, "/api/v1/admin/emergency-cleanup/preview", {
    method: "POST",
    headers: csrfHeaders(),
  });
}

export function createEmergencyCleanupJob(
  input: { previewToken: string; confirmation: string } & ReauthenticationCredentials,
) {
  return requestJSON(emergencyCleanupJobSchema, "/api/v1/admin/emergency-cleanup/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...csrfHeaders() },
    body: JSON.stringify(input),
  });
}

export function emergencyCleanupJobQueryOptions() {
  return queryOptions({
    queryKey: ["admin", "emergency-cleanup", "latest"] as const,
    queryFn: ({ signal }) =>
      requestJSON(
        z.object({ job: emergencyCleanupJobSchema.nullable() }),
        "/api/v1/admin/emergency-cleanup/jobs/latest",
        { signal },
      ),
    refetchInterval: (query) =>
      query.state.data?.job && ["queued", "running", "retry"].includes(query.state.data.job.status)
        ? 2_000
        : false,
  });
}

export const instanceAuditEntrySchema = z.object({
  id: z.number().int().positive(),
  actorEmail: z.string(),
  requestId: z.string(),
  action: z.string(),
  resourceType: z.string(),
  resourcePath: z.string(),
  configSource: z.string(),
  changeSummary: z.record(z.string(), z.unknown()),
  createdAt: isoTime,
});

export type InstanceAuditEntry = z.infer<typeof instanceAuditEntrySchema>;

export function instanceAuditQueryOptions() {
  return queryOptions({
    queryKey: ["admin", "audit-logs"],
    queryFn: ({ signal }) =>
      requestJSON(
        z.object({ entries: z.array(instanceAuditEntrySchema) }),
        "/api/v1/admin/audit-logs",
        {
          signal,
        },
      ),
  });
}

export const directoryUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  status: z.string(),
  accessStatus: z.string(),
  instanceRole: z.string(),
  organizationCount: z.number().int().nonnegative(),
  createdAt: isoTime,
});

export const directoryProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  status: z.string(),
  description: z.string(),
  createdAt: isoTime,
});

export const directoryOrganizationSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  isDefault: z.boolean(),
  memberCount: z.number().int().nonnegative(),
  projectCount: z.number().int().nonnegative(),
  createdAt: isoTime,
  projects: z.array(directoryProjectSchema),
});

export type DirectoryUser = z.infer<typeof directoryUserSchema>;
export type DirectoryProject = z.infer<typeof directoryProjectSchema>;
export type DirectoryOrganization = z.infer<typeof directoryOrganizationSchema>;

export type DirectoryPageInput = { search: string; limit: number; offset: number };

/** The query string for a directory page; an empty search and a zero offset are left out. */
export function directoryPagePath(path: string, { search, limit, offset }: DirectoryPageInput) {
  const params = new URLSearchParams();
  const query = search.trim();
  if (query) params.set("q", query);
  params.set("limit", String(limit));
  if (offset > 0) params.set("offset", String(offset));
  return `${path}?${params.toString()}`;
}

export function directoryUsersQueryOptions(input: DirectoryPageInput) {
  return queryOptions({
    queryKey: ["admin", "directory", "users", input],
    queryFn: ({ signal }) =>
      requestJSON(
        z.object({ total: z.number().int().nonnegative(), items: z.array(directoryUserSchema) }),
        directoryPagePath("/api/v1/admin/users", input),
        { signal },
      ),
  });
}

export function directoryOrganizationsQueryOptions(input: DirectoryPageInput) {
  return queryOptions({
    queryKey: ["admin", "directory", "organizations", input],
    queryFn: ({ signal }) =>
      requestJSON(
        z.object({
          total: z.number().int().nonnegative(),
          items: z.array(directoryOrganizationSchema),
        }),
        directoryPagePath("/api/v1/admin/organizations", input),
        { signal },
      ),
  });
}
