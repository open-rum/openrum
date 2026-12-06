import { describe, expect, it } from "vitest";
import {
  findTimePreset,
  keepTimePreset,
  resolvePresetRange,
  resolveSearchRange,
  rollingRangeEnd,
  validAnalysisRange,
  writeSearchRange,
} from "./timeRange";

describe("rollingRangeEnd", () => {
  it("ends after the current minute so events from this minute stay in range", () => {
    expect(rollingRangeEnd(new Date("2026-12-06T09:12:09.500Z")).toISOString()).toBe(
      "2026-12-06T09:13:00.000Z",
    );
    // `to` is exclusive: even on the minute, the current instant must be inside the range.
    expect(rollingRangeEnd(new Date("2026-12-06T09:12:00.000Z")).toISOString()).toBe(
      "2026-12-06T09:13:00.000Z",
    );
  });
});

describe("resolvePresetRange", () => {
  it("keeps 最近 30 天 within the 30-day limit after rounding up", () => {
    const range = resolvePresetRange(findTimePreset("30d")!, new Date("2026-12-06T09:12:09Z"));
    expect(validAnalysisRange(range.from, range.to)).toBe(true);
    expect(range.to.toISOString()).toBe("2026-12-06T09:13:00.000Z");
  });

  it("keeps 今天 valid in the last minute of the day", () => {
    const now = new Date(2026, 11, 6, 23, 59, 30);
    const range = resolvePresetRange(findTimePreset("today")!, now);
    expect(range.from).toEqual(new Date(2026, 11, 6));
    expect(range.to).toEqual(new Date(2026, 11, 7));
    expect(validAnalysisRange(range.from, range.to)).toBe(true);
  });

  it("ends closed calendar days at midnight", () => {
    const range = resolvePresetRange(findTimePreset("yesterday")!, new Date(2026, 11, 6, 9, 12));
    expect(range).toEqual({ from: new Date(2026, 11, 5), to: new Date(2026, 11, 6) });
  });
});

describe("resolveSearchRange", () => {
  const now = new Date("2026-12-06T09:12:09Z");

  it("resolves a named preset against now, ignoring stale from/to of old links", () => {
    const range = resolveSearchRange(
      new URLSearchParams(
        "timePreset=1h&from=2026-12-01T00:00:00.000Z&to=2026-12-01T01:00:00.000Z",
      ),
      now,
    );
    expect(range).toEqual({
      from: new Date("2026-12-06T08:13:00.000Z"),
      to: new Date("2026-12-06T09:13:00.000Z"),
      timePreset: "1h",
    });
  });

  it("keeps old links with only from/to as a fixed range", () => {
    const range = resolveSearchRange(
      new URLSearchParams("from=2026-12-01T00:00:00.000Z&to=2026-12-01T01:00:00.000Z"),
      now,
    );
    expect(range).toEqual({
      from: new Date("2026-12-01T00:00:00.000Z"),
      to: new Date("2026-12-01T01:00:00.000Z"),
    });
  });

  it("falls back to the last 24 hours for unknown presets, reversed or too long ranges", () => {
    for (const search of [
      "timePreset=2h",
      "from=2026-12-02T00:00:00Z&to=2026-12-01T00:00:00Z",
      "from=2026-10-01T00:00:00Z&to=2026-12-01T00:00:00Z",
      "from=2026-12-01T00:00:00&to=2026-12-01T01:00:00",
    ]) {
      expect(resolveSearchRange(new URLSearchParams(search), now, { requireOffset: true })).toEqual(
        {
          from: new Date("2026-12-05T09:13:00.000Z"),
          to: new Date("2026-12-06T09:13:00.000Z"),
          timePreset: "24h",
        },
      );
    }
  });
});

describe("writing ranges to the URL", () => {
  const range = {
    from: new Date("2026-12-05T09:13:00.000Z"),
    to: new Date("2026-12-06T09:13:00.000Z"),
  };

  it("stores a preset by name and a custom range as from/to", () => {
    expect(
      writeSearchRange(new URLSearchParams("from=a&to=b&environment=production"), {
        ...range,
        timePreset: "24h",
      }).toString(),
    ).toBe("environment=production&timePreset=24h");
    expect(writeSearchRange(new URLSearchParams("timePreset=24h"), range).toString()).toBe(
      "from=2026-12-05T09%3A13%3A00.000Z&to=2026-12-06T09%3A13%3A00.000Z",
    );
  });

  it("replaces resolved bounds with the current page's preset on links", () => {
    const link = keepTimePreset(
      new URLSearchParams({ from: range.from.toISOString(), to: range.to.toISOString() }),
      new URLSearchParams("timePreset=7d"),
    );
    expect(link.toString()).toBe("timePreset=7d");
    const fixed = keepTimePreset(
      new URLSearchParams({ from: range.from.toISOString() }),
      new URLSearchParams("timePreset=bogus"),
    );
    expect(fixed.has("from")).toBe(true);
    expect(fixed.has("timePreset")).toBe(false);
  });
});
