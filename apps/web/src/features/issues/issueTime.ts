import { tr } from "@/i18n/issues";
import { formatLocale } from "@/i18n";
import type { IssueFilters } from "@/lib/api/issues";
import { keepTimePreset, MAX_ANALYSIS_RANGE, rollingRangeEnd } from "@/lib/filters/timeRange";

const relative = new Intl.RelativeTimeFormat(formatLocale, { numeric: "auto" });
const shortDate = new Intl.DateTimeFormat(formatLocale, {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "刚刚", "3 分钟前", "5 小时前", "2 天前"; older than a week falls back to a short date. */
export function formatRelativeTime(value: string, now = Date.now()) {
  const elapsed = now - new Date(value).getTime();
  if (elapsed < MINUTE) return tr("刚刚");
  if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), "minute");
  if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), "hour");
  if (elapsed < 7 * DAY) return relative.format(-Math.floor(elapsed / DAY), "day");
  return shortDate.format(new Date(value));
}

export function formatAbsoluteTime(value: string) {
  return new Date(value).toLocaleString(formatLocale);
}

/** An Issue first seen inside the analysed range is new to that range. */
export function isNewInRange(firstSeenAt: string, from: Date) {
  return new Date(firstSeenAt).getTime() >= from.getTime();
}

/**
 * Keeps a relative range ("最近 7 天") relative on the page a link opens: the link names the
 * preset instead of the from/to resolved for this page, so the next page resolves it again.
 */
export function withTimePreset(parameters: URLSearchParams) {
  return keepTimePreset(parameters, new URLSearchParams(window.location.search));
}

/**
 * Stretches a range that reaches the present to the Issue's latest event. Issue counts come
 * from 5-minute rollups, so the list can count an event that a range ending on the current
 * minute leaves out of the raw samples; ending after `lastSeenAt` keeps that newest event on the
 * detail page. A range that ended in the past is the user's chosen window and stays as it is.
 * The range stays within 30 days by moving its start forward when it has to.
 */
export function coverLastSeen(
  filters: IssueFilters,
  lastSeenAt: string | undefined,
  now = Date.now(),
): IssueFilters {
  const lastSeen = lastSeenAt ? Date.parse(lastSeenAt) : Number.NaN;
  if (!Number.isFinite(lastSeen) || lastSeen < filters.to.getTime()) return filters;
  if (filters.to.getTime() < now - 5 * MINUTE) return filters;
  const to = rollingRangeEnd(new Date(lastSeen));
  const from = new Date(Math.max(filters.from.getTime(), to.getTime() - MAX_ANALYSIS_RANGE));
  return { ...filters, from, to };
}
