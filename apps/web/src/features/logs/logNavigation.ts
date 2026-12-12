import { formatLocale } from "@/i18n";
import type { LogEntry } from "@/lib/api/logs";
import { resolveSearchRange, writeSearchRange } from "@/lib/filters/timeRange";

export function logDetailKey(projectId: string, eventId: string, timestamp: string) {
  return ["log-detail", projectId, eventId, timestamp] as const;
}

export function logDetailLink(href: string, entry: LogEntry) {
  const url = new URL(href);
  // A shared link pins the range resolved now instead of a preset that keeps moving.
  if (url.searchParams.has("timePreset")) {
    const { from, to } = resolveSearchRange(url.searchParams);
    writeSearchRange(url.searchParams, { from, to });
  }
  url.searchParams.delete("cursor");
  url.searchParams.set("log", entry.eventId);
  url.searchParams.set("logAt", entry.timestamp);
  return url.toString();
}

export function logBucketRange(bucket: string, intervalSeconds: number, from: string, to: string) {
  const start = Math.max(Date.parse(bucket), Date.parse(from));
  const end = Math.min(Date.parse(bucket) + intervalSeconds * 1000, Date.parse(to));
  return Number.isFinite(start) && Number.isFinite(end) && end > start
    ? { from: new Date(start).toISOString(), to: new Date(end).toISOString() }
    : null;
}

export function logTime(timestamp: string, milliseconds = false) {
  return new Date(timestamp).toLocaleString(formatLocale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    ...(milliseconds ? { fractionalSecondDigits: 3 as const } : {}),
    hour12: false,
  });
}
