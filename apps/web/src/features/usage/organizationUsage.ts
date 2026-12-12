import { tr } from "@/i18n/settings";
import { getUsage, type UsageResponse } from "@/lib/api/usage";
import type { Project } from "@/lib/api/projects";

export const usageTypes = [
  ["all", tr("全部事件")],
  ["page_view", tr("页面访问")],
  ["error", tr("错误")],
  ["web_vital", tr("性能")],
  ["api", "API"],
  ["resource", tr("静态资源")],
  ["custom", tr("自定义事件")],
  ["log", tr("日志")],
] as const;

const eventTypeLabels: Record<string, string> = Object.fromEntries(usageTypes);

export function usageEventTypeLabel(eventType: string): string {
  if (!eventType) return tr("未知");
  return eventTypeLabels[eventType] ?? eventType;
}

export const usageOutcomeMeta: Record<string, { label: string; badgeClass: string }> = {
  accepted: { label: tr("已接收"), badgeClass: "badge badge-soft badge-success badge-sm" },
  sampled: { label: tr("采样丢弃"), badgeClass: "badge badge-soft badge-info badge-sm" },
  rejected: { label: tr("已拒绝"), badgeClass: "badge badge-soft badge-warning badge-sm" },
  failed: { label: tr("处理失败"), badgeClass: "badge badge-soft badge-error badge-sm" },
};

export function usageOutcomeInfo(outcome: string) {
  return (
    usageOutcomeMeta[outcome] ?? {
      label: outcome || tr("未知"),
      badgeClass: "badge badge-soft badge-neutral badge-sm",
    }
  );
}

const reasonLabels: Record<string, string> = {
  client_sample: tr("客户端采样"),
  invalid_event: tr("事件格式无效"),
  rate_limited: tr("触发限流"),
  queue_unavailable: tr("队列暂不可用"),
  normalize_failed: tr("规范化失败"),
  storage_failed: tr("写入存储失败"),
  other: tr("规则过滤 / 其他"),
};

export function usageReasonLabel(reason: string): string {
  if (!reason) return "—";
  return reasonLabels[reason] ?? reason;
}

export type UsageRange = { from: Date; to: Date; eventType?: string };
export type ProjectUsageResult = { project: Project; usage?: UsageResponse; unavailable?: true };
export const emptyTotals = () => ({
  accepted: 0,
  sampled: 0,
  rejected: 0,
  failed: 0,
  estimated: 0,
  bytes: 0,
});

export function readUsageRange(search: URLSearchParams, fallback: UsageRange): UsageRange {
  const from = new Date(search.get("from") ?? "");
  const to = new Date(search.get("to") ?? "");
  const valid =
    Number.isFinite(from.getTime()) &&
    Number.isFinite(to.getTime()) &&
    from < to &&
    to.getTime() - from.getTime() <= 90 * 86400000;
  const eventType = usageTypes.find(
    ([type]) => type !== "all" && type === search.get("eventType"),
  )?.[0];
  return { ...(valid ? { from, to } : fallback), eventType };
}

/** Existing per-project endpoints enforce membership; cap fan-out to four requests. */
export async function loadOrganizationUsage(
  projects: Project[],
  range: UsageRange,
  signal: AbortSignal,
): Promise<ProjectUsageResult[]> {
  const results: ProjectUsageResult[] = new Array(projects.length);
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, projects.length) }, async () => {
      while (index < projects.length) {
        signal.throwIfAborted();
        const current = index++;
        const project = projects[current];
        try {
          results[current] = { project, usage: await getUsage(project.id, range, signal) };
        } catch {
          signal.throwIfAborted();
          results[current] = { project, unavailable: true };
        }
      }
    }),
  );
  return results;
}

export function summarizeUsage(results: ProjectUsageResult[], range?: UsageRange) {
  const totals = emptyTotals();
  const buckets = new Map<string, ReturnType<typeof emptyTotals> & { bucket: string }>();
  let unavailable = 0;
  let truncated = false;
  for (const result of results) {
    if (!result.usage) {
      unavailable++;
      continue;
    }
    const usage = result.usage;
    for (const key of Object.keys(totals) as (keyof typeof totals)[])
      totals[key] += usage.totals[key];
    // The current endpoint caps reason breakdowns at 5,000 rows, without a cursor.
    truncated ||= usage.breakdown.length >= 5000;
    for (const row of usage.breakdown) {
      const bucket = new Date(row.bucket).toISOString();
      const point = buckets.get(bucket) ?? { bucket, ...emptyTotals() };
      if (
        row.outcome === "accepted" ||
        row.outcome === "sampled" ||
        row.outcome === "rejected" ||
        row.outcome === "failed"
      )
        point[row.outcome] += row.events;
      buckets.set(bucket, point);
    }
  }
  const interval = results.find((result) => result.usage)?.usage?.intervalSeconds;
  if (range && interval && buckets.size && !truncated) {
    const step = interval * 1000;
    for (
      let time = Math.floor(range.from.getTime() / step) * step;
      time < range.to.getTime();
      time += step
    ) {
      const bucket = new Date(time).toISOString();
      if (!buckets.has(bucket)) buckets.set(bucket, { bucket, ...emptyTotals() });
    }
  }
  return {
    totals,
    unavailable,
    truncated,
    intervalSeconds: interval,
    series: [...buckets.values()].sort((a, b) => a.bucket.localeCompare(b.bucket)),
  };
}

export type UsageEventTypeShare = {
  eventType: string;
  label: string;
  events: number;
  bytes: number;
  share: number;
  width: number;
};

/** Summarizes a single project's usage response into stacked time series and event-type shares. */
export function summarizeProjectUsage(usage: UsageResponse, range: UsageRange) {
  const base = summarizeUsage([{ project: {} as Project, usage }], range);
  const byTypeMap = new Map<string, { events: number; bytes: number }>();
  let totalTypeEvents = 0;
  for (const row of usage.breakdown) {
    const entry = byTypeMap.get(row.eventType) ?? { events: 0, bytes: 0 };
    entry.events += row.events;
    entry.bytes += row.bytes;
    byTypeMap.set(row.eventType, entry);
    totalTypeEvents += row.events;
  }
  const sorted = [...byTypeMap.entries()].sort((a, b) => b[1].events - a[1].events);
  const peak = Math.max(1, ...sorted.map(([, item]) => item.events));
  const byEventType: UsageEventTypeShare[] = sorted.map(([eventType, item]) => ({
    eventType,
    label: usageEventTypeLabel(eventType),
    events: item.events,
    bytes: item.bytes,
    share: totalTypeEvents ? item.events / totalTypeEvents : 0,
    width: (item.events / peak) * 100,
  }));
  return {
    ...base,
    byEventType,
  };
}

export function projectUsageLink(projectId: string, range: UsageRange) {
  const search = new URLSearchParams({
    from: range.from.toISOString(),
    to: range.to.toISOString(),
  });
  if (range.eventType) search.set("eventType", range.eventType);
  return `/settings/project/${encodeURIComponent(projectId)}/usage?${search}`;
}

export function formatUsageBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${(value / 1024 ** 3).toFixed(2)} GB`;
}
