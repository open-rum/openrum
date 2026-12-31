import type { EventType } from "@openrum/protocol";

export interface SamplingOptions {
  eventSampleRate: number;
  apiSampleRate: number;
  errorSampleRate: number;
}

export type EventPriority = "critical" | "normal" | "low";

export const defaultSamplingOptions: SamplingOptions = {
  eventSampleRate: 1,
  apiSampleRate: 0.2,
  errorSampleRate: 1,
};

export function normalizeSamplingOptions(input: Partial<SamplingOptions>): SamplingOptions {
  return {
    eventSampleRate: validRate(input.eventSampleRate, defaultSamplingOptions.eventSampleRate),
    apiSampleRate: validRate(input.apiSampleRate, defaultSamplingOptions.apiSampleRate),
    errorSampleRate: validRate(input.errorSampleRate, defaultSamplingOptions.errorSampleRate),
  };
}

export function sampleRateFor(eventType: EventType, options: SamplingOptions): number {
  if (eventType === "error") return options.errorSampleRate;
  if (eventType === "api") return Math.min(options.apiSampleRate, options.eventSampleRate);
  return options.eventSampleRate;
}

export function shouldSample(
  sessionFraction: number,
  eventType: EventType,
  options: SamplingOptions,
): boolean {
  return sessionFraction < sampleRateFor(eventType, options);
}

export function sessionSampled(sessionFraction: number, options: SamplingOptions): boolean {
  return sessionFraction < options.eventSampleRate;
}

export function eventPriority(eventType: EventType): EventPriority {
  if (eventType === "error") return "critical";
  if (eventType === "api" || eventType === "log") return "low";
  return "normal";
}

export function deterministicFraction(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0x1_0000_0000;
}

function validRate(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : fallback;
}
