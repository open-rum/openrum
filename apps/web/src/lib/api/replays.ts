import { z } from "zod";
import { requestJSON } from "./client";
import { csrfHeaders } from "@/lib/auth/session";

const isoTime = z.iso.datetime({ offset: true });

export const replayPrivacyModeSchema = z.enum(["balanced", "strict"]);
export const replayTriggerKindSchema = z.enum(["error", "manual"]);
export const replayStorageStateSchema = z.enum(["ready", "not_configured", "unavailable"]);

export const sessionReplaySegmentSchema = z.object({
  seq: z.number().int().nonnegative(),
  startedAt: isoTime,
  endedAt: isoTime,
  eventCount: z.number().int().nonnegative(),
  compressedBytes: z.number().int().nonnegative(),
  rawBytes: z.number().int().nonnegative(),
  hasFullSnapshot: z.boolean(),
});

export const sessionReplaySchema = z.object({
  projectId: z.uuid(),
  sessionId: z.uuid(),
  environment: z.string().optional(),
  release: z.string().optional(),
  browser: z.string().optional(),
  os: z.string().optional(),
  deviceType: z.string().optional(),
  initialRoute: z.string().optional(),
  userId: z.string().optional(),
  triggerKind: replayTriggerKindSchema,
  privacyMode: replayPrivacyModeSchema,
  startedAt: isoTime,
  endedAt: isoTime,
  segmentCount: z.number().int().nonnegative(),
  eventCount: z.number().int().nonnegative(),
  totalBytes: z.number().int().nonnegative(),
  expiresAt: isoTime,
  segments: z.array(sessionReplaySegmentSchema).default([]),
  storageState: replayStorageStateSchema,
});

export const projectReplaySettingsSchema = z.object({
  enabled: z.boolean(),
  errorSampleRate: z.number().min(0).max(1).optional(),
  privacyMode: replayPrivacyModeSchema.optional(),
  maskSelectors: z.array(z.string()).optional(),
  unmaskSelectors: z.array(z.string()).optional(),
  blockSelectors: z.array(z.string()).optional(),
  blockMedia: z.boolean(),
  preErrorBufferSeconds: z.number().int().optional(),
  postErrorCaptureSeconds: z.number().int().optional(),
  maxSessionDurationSeconds: z.number().int().optional(),
});

export const projectReplaySettingsResponseSchema = z.object({
  settings: projectReplaySettingsSchema,
  storageState: replayStorageStateSchema,
  storageReady: z.boolean(),
  retentionDays: z.number().int().positive(),
  limits: z.object({
    minPreErrorBufferSeconds: z.number().int(),
    maxPreErrorBufferSeconds: z.number().int(),
    minPostErrorCaptureSeconds: z.number().int(),
    maxPostErrorCaptureSeconds: z.number().int(),
    minMaxSessionDurationSeconds: z.number().int(),
    maxMaxSessionDurationSeconds: z.number().int(),
    maxSelectorsPerList: z.number().int(),
  }),
});

export type ReplayPrivacyMode = z.infer<typeof replayPrivacyModeSchema>;
export type ReplayTriggerKind = z.infer<typeof replayTriggerKindSchema>;
export type ReplayStorageState = z.infer<typeof replayStorageStateSchema>;
export type SessionReplaySegment = z.infer<typeof sessionReplaySegmentSchema>;
export type SessionReplay = z.infer<typeof sessionReplaySchema>;
export type ProjectReplaySettings = z.infer<typeof projectReplaySettingsSchema>;
export type ProjectReplaySettingsResponse = z.infer<typeof projectReplaySettingsResponseSchema>;

export function replaySettingsHref(projectId: string) {
  return `/settings/project/${encodeURIComponent(projectId)}/replay`;
}

export function getSessionReplay(projectId: string, sessionId: string, signal?: AbortSignal) {
  return requestJSON(
    sessionReplaySchema,
    `/api/v1/projects/${encodeURIComponent(projectId)}/sessions/${encodeURIComponent(sessionId)}/replay`,
    { signal },
  );
}

const replaySegmentEventsSchema = z.array(z.unknown());

export function getSessionReplaySegment(
  projectId: string,
  sessionId: string,
  seq: number,
  signal?: AbortSignal,
): Promise<unknown[]> {
  return requestJSON(
    replaySegmentEventsSchema,
    `/api/v1/projects/${encodeURIComponent(projectId)}/sessions/${encodeURIComponent(sessionId)}/replay/segments/${seq}`,
    { signal },
  );
}

export function getProjectReplaySettings(projectId: string, signal?: AbortSignal) {
  return requestJSON(
    projectReplaySettingsResponseSchema,
    `/api/v1/projects/${encodeURIComponent(projectId)}/replay-settings`,
    { signal },
  );
}

export function updateProjectReplaySettings(projectId: string, settings: ProjectReplaySettings) {
  return requestJSON(
    projectReplaySettingsResponseSchema,
    `/api/v1/projects/${encodeURIComponent(projectId)}/replay-settings`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify(settings),
    },
  );
}
