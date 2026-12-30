import type { SamplingOptions } from "./sampling.ts";
import { normalizeSamplingOptions } from "./sampling.ts";
import type { ErrorLimitOptions } from "./errorLimits.ts";
import { normalizeErrorLimits } from "./errorLimits.ts";

import {
  compileCapture,
  parseCaptureSettings,
  type CompiledCapture,
} from "@openrum/protocol/capture";

export interface RemoteConfig {
  version: number;
  refreshAfterSeconds: number;
  sampling: SamplingOptions;
  emergency: boolean;
  emergencySampleRate?: number;
  errorLimits?: Partial<ErrorLimitOptions>;
  eventFields: Set<string>;
  capture?: CompiledCapture;
}

export async function fetchRemoteConfig(
  endpoint: string,
  key: string,
  fetchFn: typeof globalThis.fetch,
): Promise<RemoteConfig | null> {
  try {
    const response = await fetchFn(endpoint, {
      method: "GET",
      headers: {
        "X-OpenRUM-Key": key,
        Accept: "application/json",
      },
    });
    if (!response.ok) return null;
    const raw = (await response.json()) as Record<string, unknown>;
    return parseRemoteConfig(raw);
  } catch {
    return null;
  }
}

export function parseRemoteConfig(raw: Record<string, unknown>): RemoteConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const version = typeof raw.version === "number" ? raw.version : 0;
  const refreshAfterSeconds =
    typeof raw.refreshAfterSeconds === "number" && raw.refreshAfterSeconds > 0
      ? Math.min(3600, Math.max(30, raw.refreshAfterSeconds))
      : 300;
  const baseSampling = normalizeSamplingOptions({
    eventSampleRate: typeof raw.eventSampleRate === "number" ? raw.eventSampleRate : undefined,
    apiSampleRate: typeof raw.apiSampleRate === "number" ? raw.apiSampleRate : undefined,
    errorSampleRate: typeof raw.errorSampleRate === "number" ? raw.errorSampleRate : undefined,
  });
  const emergency = raw.emergency === true;
  const emergencySampleRate =
    typeof raw.emergencySampleRate === "number" &&
    Number.isFinite(raw.emergencySampleRate) &&
    raw.emergencySampleRate >= 0 &&
    raw.emergencySampleRate <= 1
      ? raw.emergencySampleRate
      : undefined;

  const sampling: SamplingOptions =
    emergency && emergencySampleRate !== undefined
      ? {
          eventSampleRate: Math.min(baseSampling.eventSampleRate, emergencySampleRate),
          apiSampleRate: Math.min(baseSampling.apiSampleRate, emergencySampleRate),
          errorSampleRate: Math.min(baseSampling.errorSampleRate, emergencySampleRate),
        }
      : baseSampling;

  const eventFields = new Set<string>();
  if (Array.isArray(raw.eventFields)) {
    for (const item of raw.eventFields) {
      if (typeof item === "string") eventFields.add(item);
    }
  }

  const errorLimitsInput: Partial<ErrorLimitOptions> = {};
  if (typeof raw.errorDedupeWindowMs === "number") {
    errorLimitsInput.errorDedupeWindowMs = raw.errorDedupeWindowMs;
  }
  if (typeof raw.maxErrorsPerMinute === "number") {
    errorLimitsInput.maxErrorsPerMinute = raw.maxErrorsPerMinute;
  }
  const errorLimits =
    Object.keys(errorLimitsInput).length > 0 ? normalizeErrorLimits(errorLimitsInput) : undefined;

  return {
    version,
    refreshAfterSeconds,
    sampling,
    emergency,
    emergencySampleRate,
    errorLimits,
    eventFields,
    capture: compileCapture(parseCaptureSettings(raw.apiCapture)),
  };
}
