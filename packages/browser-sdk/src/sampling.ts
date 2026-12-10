import type { EventType } from "@openrum/protocol";

export interface SamplingOptions {
  eventSampleRate: number;
  apiSampleRate: number;
  errorSampleRate: number;
  /** Share of Sessions whose successful static resource loads are reported. Failures always are. */
  resourceSampleRate: number;
}

export type EventPriority = "critical" | "normal" | "low";

export const defaultSamplingOptions: SamplingOptions = {
  eventSampleRate: 1,
  apiSampleRate: 0.2,
  errorSampleRate: 1,
  resourceSampleRate: 0.1,
};

export function normalizeSamplingOptions(input: Partial<SamplingOptions>): SamplingOptions {
  return {
    eventSampleRate: validRate(input.eventSampleRate, defaultSamplingOptions.eventSampleRate),
    apiSampleRate: validRate(input.apiSampleRate, defaultSamplingOptions.apiSampleRate),
    errorSampleRate: validRate(input.errorSampleRate, defaultSamplingOptions.errorSampleRate),
    resourceSampleRate: validRate(
      input.resourceSampleRate,
      defaultSamplingOptions.resourceSampleRate,
    ),
  };
}

/**
 * The rate an event of this type is kept at, as recorded in `sample_rate`.
 *
 * Every rate is the share of Sessions that keep that type, and every decision
 * compares the same per-Session fraction (see shouldSample), so the kept sets
 * nest: a Session that keeps its API Requests also keeps its page views. API
 * Requests are therefore capped at the event rate: a higher API rate would
 * record requests of Sessions that have no page views. Errors are the one
 * exception and may be kept above the event rate; see sessionSampled. Resource
 * loads nest like API Requests; a failed one is always kept (see the client).
 */
export function sampleRateFor(eventType: EventType, options: SamplingOptions): number {
  if (eventType === "error") return options.errorSampleRate;
  if (eventType === "api") return Math.min(options.apiSampleRate, options.eventSampleRate);
  if (eventType === "resource")
    return Math.min(options.resourceSampleRate, options.eventSampleRate);
  return options.eventSampleRate;
}

/**
 * One decision per Session: the Session's fraction is compared with each
 * type's rate, so page views, API Requests and errors of a Session are kept or
 * dropped together rather than by independent coin flips.
 */
export function shouldSample(
  sessionFraction: number,
  eventType: EventType,
  options: SamplingOptions,
): boolean {
  return sessionFraction < sampleRateFor(eventType, options);
}

/**
 * Whether the Session is kept as a whole. An error kept by a higher error rate
 * from a Session that is not is reported with `session_sampled: false`: its
 * page views and API Requests were not recorded.
 */
export function sessionSampled(sessionFraction: number, options: SamplingOptions): boolean {
  return sessionFraction < options.eventSampleRate;
}

export function eventPriority(eventType: EventType): EventPriority {
  if (eventType === "error") return "critical";
  if (eventType === "api" || eventType === "log" || eventType === "resource") return "low";
  return "normal";
}

export function deterministicFraction(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  // FNV-1a mixes the last characters poorly into the high bits; the murmur3
  // finaliser spreads them so neighbouring ids do not share a decision.
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0x1_0000_0000;
}

function validRate(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : fallback;
}
