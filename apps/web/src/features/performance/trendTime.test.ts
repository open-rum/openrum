import { describe, expect, it } from "vitest";
import { formatTrendDate, trendAxisFormat } from "./trendTime";

describe("performance chart timestamps", () => {
  it.each([undefined, null, NaN, Infinity, 9e20, "LCP P95", {}, "bad-date"])(
    "does not crash for %s",
    (value) => {
      expect(formatTrendDate(value, true)).toBe("—");
    },
  );
  it("formats an actual payload timestamp", () => {
    expect(formatTrendDate("2026-09-12T10:00:00Z", true)).not.toBe("—");
  });

  it("omits the repeated date prefix for same-day ranges and keeps it across days", () => {
    const start = new Date(2026, 8, 12, 9, 0, 0).toISOString();
    const sameDayEnd = new Date(2026, 8, 12, 15, 0, 0).toISOString();
    const nextDayEnd = new Date(2026, 8, 13, 9, 0, 0).toISOString();
    const weekLater = new Date(2026, 8, 19, 9, 0, 0).toISOString();

    expect(trendAxisFormat([start, sameDayEnd])).toBe("time");
    expect(trendAxisFormat([start, nextDayEnd])).toBe("datetime");
    expect(trendAxisFormat([start, weekLater])).toBe("date");

    const timeOnly = formatTrendDate(start, "time");
    expect(timeOnly).toMatch(/^\d{2}:\d{2}$/);
    const withDate = formatTrendDate(start, "datetime");
    expect(withDate).toContain(timeOnly);
    expect(withDate.length).toBeGreaterThan(timeOnly.length);
  });
});
