import { tr, formatLocale } from "@/i18n";
/** Console-wide policy. Read docs/agents/time-series.md before changing it. */
export const TIME_SERIES_MAX_POINTS = 30;

export function intervalSeconds(interval: string) {
  const match = /^(\d+) (MINUTE|HOUR|DAY)$/.exec(interval);
  return match ? Number(match[1]) * ({ MINUTE: 60, HOUR: 3600, DAY: 86400 }[match[2]] ?? 0) : 0;
}

export function intervalLabel(seconds: number) {
  if (seconds >= 86400) return tr("{0} 天", seconds / 86400);
  if (seconds >= 3600) return tr("{0} 小时", seconds / 3600);
  return tr("{0} 分钟", seconds / 60);
}

/**
 * Which edge buckets cover less than a whole interval. The first bucket starts before `from`
 * when the range is not aligned, and the last ends after `to` while its interval is still
 * running; either holds fewer events than a full bucket would, so the chart marks them
 * instead of drawing a fall or a rise that did not happen. `buckets` are bucket start times
 * in milliseconds, ascending. Unknown intervals mark nothing rather than guess.
 */
export function partialBucketEdges(
  buckets: number[],
  seconds: number,
  from: number,
  to: number,
): { first: boolean; last: boolean } {
  if (!seconds || buckets.length < 2 || !Number.isFinite(from) || !Number.isFinite(to)) {
    return { first: false, last: false };
  }
  return {
    first: buckets[0] < from,
    last: buckets[buckets.length - 1] + seconds * 1000 > to,
  };
}

export type TimeSeriesRow = Record<string, string | number | null>;
export type TimeSeriesRange = { from?: string; to?: string; intervalSeconds?: number };

// Fill absent buckets with nulls, never zeroes; do not average P75/rates or sum UV.
export function continuousRows(
  rows: TimeSeriesRow[],
  from: string,
  to: string,
  seconds: number,
  keys: string[],
): TimeSeriesRow[] {
  if (!seconds || !rows.length) return rows;
  const step = seconds * 1000;
  const start = Math.floor(Date.parse(from) / step) * step;
  const end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || (end - start) / step > 1000) return rows;
  const byTime = new Map(rows.map((row) => [Date.parse(String(row.label)), row]));
  const result: TimeSeriesRow[] = [];
  for (let at = start; at < end; at += step) {
    result.push(
      byTime.get(at) ?? {
        label: new Date(at).toISOString(),
        ...Object.fromEntries(keys.map((key) => [key, null])),
      },
    );
  }
  return result;
}

/** Adapt API buckets without guessing intervals for older servers. */
export function bucketRows(
  points: Array<{ bucket: string } & Record<string, string | number>>,
  range: TimeSeriesRange,
) {
  const rows = points.map((point) => ({ ...point, label: point.bucket }));
  const keys = points.length ? Object.keys(points[0]).filter((key) => key !== "bucket") : [];
  const padded =
    range.from && range.to && range.intervalSeconds
      ? continuousRows(rows, range.from, range.to, range.intervalSeconds, keys)
      : rows;
  return padded.map((row) => ({ ...row, timestamp: Date.parse(String(row.label)) }));
}

// Keep actual bucket positions (including gaps) and a small, width-based label budget.
const DAY_MS = 86_400_000;

/**
 * The 2–6 bucket labels a time axis names. Over more than two days the labels are dates, so
 * they sit on the first bucket of a local day and step by whole days: evenly spaced buckets
 * would name 11/05, 11/07, 11/08 at uneven distances and at arbitrary times of day. The
 * partial first day is skipped. Shorter ranges spread the labels evenly across the buckets.
 */
export function chartTicks(rows: TimeSeriesRow[], width: number): string[] {
  const count = Math.max(2, Math.min(6, Math.floor((width - 72) / 110)));
  if (rows.length <= count) return rows.map((row) => String(row.label));
  const times = rows.map((row) => Date.parse(String(row.label)));
  if (times.every(Number.isFinite) && times[times.length - 1] - times[0] > 2 * DAY_MS) {
    const day = (time: number) => new Date(time).toDateString();
    const starts = rows
      .map((row, index) => ({ label: String(row.label), index }))
      .filter(({ index }) => index > 0 && day(times[index - 1]) !== day(times[index]))
      .map(({ label }) => label);
    if (starts.length >= 2) {
      const step = Math.ceil(starts.length / count);
      return starts.filter((_, index) => index % step === 0);
    }
  }
  return Array.from({ length: count }, (_, index) =>
    String(rows[Math.round((index * (rows.length - 1)) / (count - 1))].label),
  );
}

/**
 * A bucket's label on the time axis. A range of a day or more names the same clock time on
 * two dates (24 hours runs from 21:00 to 21:00), so its labels carry the date as well.
 */
export function timeTickLabel(value: string, rangeMs: number) {
  const date = new Date(value);
  if (rangeMs > 2 * DAY_MS)
    return date.toLocaleDateString(formatLocale, { month: "2-digit", day: "2-digit" });
  const time = date.toLocaleTimeString(formatLocale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  if (rangeMs < DAY_MS) return time;
  return `${date.toLocaleDateString(formatLocale, { month: "2-digit", day: "2-digit" })} ${time}`;
}
