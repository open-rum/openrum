import { tr } from "@/i18n";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const MAX_ANALYSIS_RANGE = 30 * DAY;

export const analysisRangePresets = [
  { value: "5m", label: tr("最近 5 分钟"), duration: 5 * MINUTE },
  { value: "15m", label: tr("最近 15 分钟"), duration: 15 * MINUTE },
  { value: "30m", label: tr("最近 30 分钟"), duration: 30 * MINUTE },
  { value: "1h", label: tr("最近 1 小时"), duration: 60 * MINUTE },
  { value: "6h", label: tr("最近 6 小时"), duration: 6 * 60 * MINUTE },
  { value: "12h", label: tr("最近 12 小时"), duration: 12 * 60 * MINUTE },
  { value: "24h", label: tr("最近 24 小时"), duration: DAY },
  { value: "7d", label: tr("最近 7 天"), duration: 7 * DAY },
  { value: "30d", label: tr("最近 30 天"), duration: MAX_ANALYSIS_RANGE },
  { value: "yesterday", label: tr("昨天"), calendar: "yesterday" },
  { value: "day-before-yesterday", label: tr("前天"), calendar: "day-before-yesterday" },
  { value: "same-day-last-week", label: tr("上周的今天"), calendar: "same-day-last-week" },
  { value: "last-week", label: tr("上周"), calendar: "last-week" },
  { value: "today", label: tr("今天"), calendar: "today" },
  { value: "month-to-date", label: tr("本月"), calendar: "month-to-date" },
] as const;

export type AnalysisRangePreset = (typeof analysisRangePresets)[number];
export type AnalysisRangePresetValue = AnalysisRangePreset["value"];
export type TimeRange = { from: Date; to: Date };

/** The URL parameter that names a relative range ("24h") instead of fixed from/to. */
export const TIME_PRESET_PARAM = "timePreset";
const DEFAULT_PRESET = "24h";

/**
 * The end of a range that runs up to now: the start of the next minute. Queries treat `to` as
 * exclusive, so 09:12:09 and 09:12:00 both become 09:13:00 and the current minute's events stay
 * in range. The end only moves once a minute, which keeps query keys and caches stable.
 */
export function rollingRangeEnd(now = new Date()) {
  return new Date(Math.floor(now.getTime() / MINUTE) * MINUTE + MINUTE);
}

/** The last `duration` milliseconds up to now, ending at `rollingRangeEnd`. */
export function rollingRange(duration: number, now = new Date()): TimeRange {
  const to = rollingRangeEnd(now);
  return { from: new Date(to.getTime() - duration), to };
}

export function findTimePreset(value: string | null | undefined) {
  return analysisRangePresets.find((item) => item.value === value);
}

/** Resolves a preset against `now`; calendar days follow the browser's time zone. */
export function resolvePresetRange(item: AnalysisRangePreset, now = new Date()): TimeRange {
  if ("duration" in item) return rollingRange(item.duration, now);

  const end = rollingRangeEnd(now);
  const today = startOfLocalDay(now);
  if (item.calendar === "yesterday") return { from: addLocalDays(today, -1), to: today };
  if (item.calendar === "day-before-yesterday") {
    return { from: addLocalDays(today, -2), to: addLocalDays(today, -1) };
  }
  if (item.calendar === "same-day-last-week") {
    return { from: addLocalDays(today, -7), to: addLocalDays(today, -6) };
  }
  if (item.calendar === "last-week") {
    const currentWeek = addLocalDays(today, -((today.getDay() + 6) % 7));
    return { from: addLocalDays(currentWeek, -7), to: currentWeek };
  }
  if (item.calendar === "today") return { from: today, to: end };
  return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: end };
}

export function validAnalysisRange(from: Date, to: Date) {
  const duration = to.getTime() - from.getTime();
  return !Number.isNaN(duration) && duration > 0 && duration <= MAX_ANALYSIS_RANGE;
}

export type ResolvedSearchRange = TimeRange & { timePreset?: AnalysisRangePresetValue };

/**
 * The range a URL asks for, resolved at `now`. A named preset wins over from/to, so a relative
 * range rolls forward on every query, reload and navigation; old links that carry only from/to
 * keep their fixed range. Without either, the range is the last 24 hours.
 */
export function resolveSearchRange(
  search: URLSearchParams,
  now = new Date(),
  options: { requireOffset?: boolean } = {},
): ResolvedSearchRange {
  const preset = findTimePreset(search.get(TIME_PRESET_PARAM));
  if (preset) {
    const range = resolvePresetRange(preset, now);
    if (validAnalysisRange(range.from, range.to)) return { ...range, timePreset: preset.value };
  }
  const from = parseTimestamp(search.get("from"), options.requireOffset);
  const to = parseTimestamp(search.get("to"), options.requireOffset);
  if (from && to && validAnalysisRange(from, to)) return { from, to };
  return {
    ...resolvePresetRange(findTimePreset(DEFAULT_PRESET)!, now),
    timePreset: DEFAULT_PRESET,
  };
}

/**
 * Writes a range into URL parameters: a preset by name only, a custom range as from/to.
 */
export function writeSearchRange(
  target: URLSearchParams,
  range: TimeRange & { timePreset?: string },
) {
  if (range.timePreset && findTimePreset(range.timePreset)) {
    target.set(TIME_PRESET_PARAM, range.timePreset);
    target.delete("from");
    target.delete("to");
  } else {
    target.delete(TIME_PRESET_PARAM);
    target.set("from", range.from.toISOString());
    target.set("to", range.to.toISOString());
  }
  return target;
}

/**
 * Keeps the relative preset of `current` on parameters built from resolved filters, which
 * always carry from/to: the preset replaces them so the link still rolls forward.
 */
export function keepTimePreset(target: URLSearchParams, current: URLSearchParams) {
  const preset = findTimePreset(current.get(TIME_PRESET_PARAM));
  if (!preset) return target;
  target.set(TIME_PRESET_PARAM, preset.value);
  target.delete("from");
  target.delete("to");
  return target;
}

function parseTimestamp(value: string | null, requireOffset = false) {
  if (!value) return undefined;
  if (requireOffset && !/(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function startOfLocalDay(value: Date) {
  const result = new Date(value);
  result.setHours(0, 0, 0, 0);
  return result;
}

function addLocalDays(value: Date, days: number) {
  const result = new Date(value);
  result.setDate(result.getDate() + days);
  return result;
}
