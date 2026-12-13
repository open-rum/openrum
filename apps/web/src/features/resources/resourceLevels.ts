import { formatResourcePercent, type ResourceCountry } from "@/lib/api/resources";

export type Level = "unknown" | "zero" | "normal" | "warning" | "danger";

/** How worrying an estimated failure rate (in percent) is: 0% reads muted, ≥1% warning, >5% danger. */
export function failureLevel(percent: number | null): Level {
  if (percent === null) return "unknown";
  if (percent === 0) return "zero";
  if (percent > 5) return "danger";
  if (percent >= 1) return "warning";
  return "normal";
}

/** A static resource taking a second is slow, three seconds is a problem. */
export function durationLevel(ms: number | null): Level {
  if (ms === null) return "unknown";
  if (ms >= 3000) return "danger";
  if (ms >= 1000) return "warning";
  return "normal";
}

/** Cache hit rate cue: half or more of the loads served from cache reads as healthy. */
export function cacheLevel(rate: number | null): "unknown" | "good" | "normal" {
  if (rate === null) return "unknown";
  return rate >= 0.5 ? "good" : "normal";
}

/** The drawer's country rows with each country's share of the busiest one, for its bar. */
export function countryBars(countries: ResourceCountry[]) {
  const top = Math.max(0, ...countries.map((country) => country.estimated));
  return countries.map((country) => ({
    ...country,
    share: top > 0 ? country.estimated / top : 0,
  }));
}

export function formatFailurePercent(percent: number | null) {
  return percent !== null && percent > 0 && percent < 0.01
    ? "<0.01%"
    : formatResourcePercent(percent);
}

// Presentation cues only, independent of alert rules.
export function transferLevel(bytes: number | null): Level {
  if (bytes === null) return "unknown";
  if (bytes >= 1024 * 1024) return "danger";
  return bytes >= 500 * 1024 ? "warning" : "normal";
}
