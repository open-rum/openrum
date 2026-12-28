import { describe, expect, it } from "vitest";
import {
  computeSeekOffsetMs,
  findNearestTimelineEventId,
  formatReplayTime,
  parseSelectorLines,
} from "./replaySync";

describe("replaySync", () => {
  it("computes clamped seek offsets with optional pre-roll", () => {
    const start = Date.parse("2026-12-28T10:00:00.000Z");
    const duration = 60_000;

    expect(computeSeekOffsetMs("2026-12-28T10:00:25.000Z", start, duration)).toBe(25_000);
    expect(computeSeekOffsetMs("2026-12-28T10:00:25.000Z", start, duration, 3_000)).toBe(22_000);
    expect(computeSeekOffsetMs("2026-12-28T09:59:50.000Z", start, duration)).toBe(0);
    expect(computeSeekOffsetMs("2026-12-28T10:02:00.000Z", start, duration)).toBe(60_000);
  });

  it("finds the latest timeline event at or before playback time", () => {
    const events = [
      { eventId: "e1", timestamp: "2026-12-28T10:00:05.000Z" },
      { eventId: "e2", timestamp: "2026-12-28T10:00:15.000Z" },
      { eventId: "e3", timestamp: "2026-12-28T10:00:30.000Z" },
    ];
    expect(
      findNearestTimelineEventId(events, Date.parse("2026-12-28T10:00:01.000Z")),
    ).toBeUndefined();
    expect(findNearestTimelineEventId(events, Date.parse("2026-12-28T10:00:15.000Z"))).toBe("e2");
    expect(findNearestTimelineEventId(events, Date.parse("2026-12-28T10:00:29.500Z"))).toBe("e2");
    expect(findNearestTimelineEventId(events, Date.parse("2026-12-28T10:01:00.000Z"))).toBe("e3");
  });

  it("formats replay time and deduplicates selector lines", () => {
    expect(formatReplayTime(0)).toBe("00:00");
    expect(formatReplayTime(65_400)).toBe("01:05");
    expect(parseSelectorLines(" .pii \n\n.pii\n[data-secret]\n")).toEqual([
      ".pii",
      "[data-secret]",
    ]);
  });
});
