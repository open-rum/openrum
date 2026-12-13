import { formatLocale, tr } from "@/i18n";
import { TIME_SERIES_MAX_POINTS } from "@/lib/charts/timeSeries";

const hourOptions: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};
const hourFormat = new Intl.DateTimeFormat(formatLocale, hourOptions);
const offsetHourFormat = new Intl.DateTimeFormat(formatLocale, {
  ...hourOptions,
  timeZoneName: "shortOffset",
});

export function projectErrorHours(from?: string, to?: string, intervalSeconds?: number) {
  const start = Date.parse(from ?? "");
  const end = Date.parse(to ?? "");
  const step = (intervalSeconds ?? 0) * 1000;
  const count = (end - start) / step;
  if (step <= 0 || !Number.isInteger(count) || count < 1 || count > TIME_SERIES_MAX_POINTS)
    return [];

  return Array.from({ length: count }, (_, index) => {
    const timestamp = start + index * step;
    const first = new Date(timestamp);
    const last = new Date(timestamp + step);
    // Show both offsets when a daylight-saving change repeats or skips a local hour.
    const label =
      first.getTimezoneOffset() === last.getTimezoneOffset()
        ? hourFormat.formatRange(first, last)
        : tr("{0} 至 {1}", offsetHourFormat.format(first), offsetHourFormat.format(last));
    return { timestamp, label };
  });
}
