import { countryLabel, deviceLabel } from "@/features/filters/dimensionLabels";
import type { EventDetail } from "@/lib/api/issues";

/** Every safe field captured on the event, formatted for human reading. */
export function eventFacts(event: EventDetail): [string, string][] {
  return compact([
    ["页面 URL", event.pageUrl],
    ["路由", event.route],
    ["环境", event.environment],
    ["版本", event.release],
    ["Dist", event.dist],
    ["浏览器", join(event.browser, event.browserVersion)],
    ["系统", join(event.os, event.osVersion)],
    ["设备", event.deviceType ? deviceLabel(event.deviceType) : undefined],
    ["国家 / 地区", event.country ? countryLabel(event.country) : undefined],
    ["捕获机制", event.errorMechanism],
    ["重复次数", repeatLabel(event.repeatCount)],
    ["会话", event.sessionId],
    ["匿名访客", event.visitorId],
    ["事件 ID", event.eventId],
    ["发生时间", new Date(event.timestamp).toLocaleString("zh-CN")],
    ["接收时间", new Date(event.receivedAt).toLocaleString("zh-CN")],
  ]);
}

/**
 * Formats the time offset between a related event (such as an API request) and the error itself,
 * making cause-and-effect order obvious at a glance.
 */
export function formatRelativeOffset(targetIso: string, errorIso: string): string {
  const target = Date.parse(targetIso);
  const error = Date.parse(errorIso);
  if (!Number.isFinite(target) || !Number.isFinite(error)) return "";
  const diffMs = target - error;
  if (Math.abs(diffMs) < 500) return "报错同时";
  const prefix = diffMs < 0 ? "报错前" : "报错后";
  return `${prefix} ${formatDelta(Math.abs(diffMs))}`;
}

function formatDelta(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  const remSeconds = Math.round(seconds % 60);
  return remSeconds ? `${minutes}m ${remSeconds}s` : `${minutes}m`;
}

/**
 * How many occurrences an error event stands for, as shown next to it. The Browser SDK
 * folds repeats of one error into a summary event; a single occurrence shows nothing.
 */
export function repeatLabel(count: number | undefined): string | undefined {
  return count && count > 1 ? `重复 ${count.toLocaleString("zh-CN")} 次` : undefined;
}

function compact(entries: [string, string | undefined][]) {
  return entries.filter((entry): entry is [string, string] => Boolean(entry[1]));
}

function join(first?: string, second?: string) {
  return [first, second].filter(Boolean).join(" ");
}
