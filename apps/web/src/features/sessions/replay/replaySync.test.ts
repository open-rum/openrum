import { describe, expect, it } from "vitest";
import {
  computeSeekOffsetMs,
  findNearestTimelineEventId,
  formatReplayTime,
  parseSelectorLines,
  replaySeekTimes,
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

describe("replaySeekTimes", () => {
  const iso = (ms: number) => new Date(ms).toISOString();
  const segment = (start: number, end: number) => ({ startedAt: iso(start), endedAt: iso(end) });
  const events = (...times: number[]) =>
    times.map((time) => ({ eventId: String(time), timestamp: iso(time) }));

  it("only offers jumps for recorded anomalies and keeps the lead-in out of gaps", () => {
    const jumps = replaySeekTimes(
      [
        ...events(999, 1000, 6900, 6950, 7000, 16000, 18000, 18001),
        { eventId: "bad", timestamp: "invalid" },
      ],
      {
        storageState: "ready",
        segments: [segment(1000, 6900), segment(7000, 9000), segment(16000, 18000)],
      },
    );
    expect([...jumps]).toEqual([
      ["1000", 1000],
      ["6900", 3900],
      ["7000", 4000],
      ["16000", 16000],
      ["18000", 16000],
    ]);
  });

  it("omits playback shortcuts until a recording is available", () => {
    const anomaly = events(4000);
    expect(replaySeekTimes(anomaly).size).toBe(0);
    expect(
      replaySeekTimes(anomaly, { storageState: "unavailable", segments: [segment(1, 5000)] }).size,
    ).toBe(0);
    expect(replaySeekTimes(anomaly, { storageState: "ready", segments: [] }).size).toBe(0);
  });
});
