import { formatLocale } from "@/i18n";
const dateFormat = new Intl.DateTimeFormat(formatLocale, { month: "2-digit", day: "2-digit" });
const timeFormat = new Intl.DateTimeFormat(formatLocale, {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const dateTimeFormat = new Intl.DateTimeFormat(formatLocale, {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export type TrendDateFormat = "date" | "time" | "datetime";

function sameLocalDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Picks the axis label granularity for a bucket series:
 * - Same calendar day: time only (HH:mm) to avoid repeating the same date prefix.
 * - Cross-day within 48 hours: date + time (MM/DD HH:mm).
 * - Multi-day (≥ 48 hours): date only (MM/DD).
 */
export function trendAxisFormat(buckets: readonly string[]): TrendDateFormat {
  if (buckets.length === 0) return "date";
  const first = new Date(buckets[0]);
  const last = new Date(buckets[buckets.length - 1]);
  if (!Number.isFinite(first.getTime()) || !Number.isFinite(last.getTime())) return "date";
  if (sameLocalDay(first, last)) return "time";
  return last.getTime() - first.getTime() < 2 * 86400000 ? "datetime" : "date";
}

export function formatTrendDate(value: unknown, format: boolean | TrendDateFormat = false) {
  if (typeof value !== "string" && typeof value !== "number") return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  const mode: TrendDateFormat =
    typeof format === "boolean" ? (format ? "datetime" : "date") : format;
  if (mode === "time") return timeFormat.format(date);
  if (mode === "datetime") return dateTimeFormat.format(date);
  return dateFormat.format(date);
}
