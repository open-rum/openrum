import { describe, it, expect } from "vitest";
import { groupedTrend, analyze, samples, catalog } from "./eventReport";
const end = Date.UTC(2026, 11, 13);
describe("event analysis preview", () => {
  it("includes the first partial hour of a non-aligned month and excludes the end", () => {
    const to = Date.UTC(2026, 11, 14, 0, 20);
    const from = to - 30 * 86400000;
    const nextHour = from + 40 * 60000;
    for (const [name, count] of [
      ["begin_checkout", 31],
      ["purchase", 25],
      ["payment_failed", 4],
    ] as const) {
      const rows = samples(name, to);
      expect(rows[0].timestamp).toBeGreaterThanOrEqual(from);
      expect(rows.at(-1)!.timestamp).toBeLessThan(to);
      const edge = rows.filter((e) => e.timestamp < nextHour);
      expect(edge).toHaveLength(count);
      expect(edge).toEqual(samples(name, nextHour).filter((e) => e.timestamp >= from));
    }
  });

  it("reconciles filtered payment rows and time buckets with the selected events", () => {
    const events = samples("purchase", end);
    const selected = events.filter(
      (e) =>
        e.timestamp >= end - 7 * 86400000 &&
        e.attributes.platform === "H5" &&
        e.attributes.psp === "Airwallex",
    );
    const { total, rows, trend } = analyze(
      events,
      end,
      7,
      { platform: "H5", psp: "Airwallex" },
      ["platform", "psp", "payment_method", "count", "users", "sum.amount", "share"].map((id) => ({
        id,
      })),
      "payment_method",
    );
    expect(rows.map((r) => r.payment_method).sort()).toEqual(["Apple Pay", "Google Pay"]);
    expect(total.count).toBe(selected.length);
    expect(total.users).toBe(new Set(selected.map((e) => e.user)).size);
    expect(total.sessions).toBe(new Set(selected.map((e) => e.session)).size);
    expect(trend.reduce((sum, b) => sum + Number(b.values.count), 0)).toBe(selected.length);
    expect(rows.reduce((sum, r) => sum + Number(r["sum.amount"]), 0)).toBeCloseTo(
      selected.reduce((sum, e) => sum + e.measurements.amount, 0),
    );
    expect(rows.reduce((sum, r) => sum + Number(r.share), 0)).toBeCloseTo(100);
  });
  it("derives signup fields and calculates P95 by source", () => {
    const events = samples("signup_completed", end);
    const { values, numbers } = catalog(events);
    expect(values.has("psp")).toBe(false);
    expect(numbers).toEqual(["duration_ms"]);
    const { rows } = analyze(
      events,
      end,
      30,
      {},
      [{ id: "source" }, { id: "p95.duration_ms" }],
      "source",
    );
    expect(rows.length).toBe(5);
    for (const r of rows) {
      const durations = events
        .filter((e) => e.attributes.source === r.source)
        .map((e) => e.measurements.duration_ms)
        .sort((a, b) => a - b);
      expect(r["p95.duration_ms"]).toBe(durations[Math.ceil(durations.length * 0.95) - 1]);
    }
  });
  it("uses the same buckets and filters for each selected group as for its own report", () => {
    const at = end + 17 * 60000;
    const events = samples("purchase", at);
    for (const metric of ["count", "users", "sum.amount", "p95.amount"]) {
      const points = groupedTrend(events, at, 1, { platform: "H5" }, "psp", ["Airwallex"], metric);
      const result = analyze(
        events,
        at,
        1,
        { platform: "H5", psp: "Airwallex" },
        [{ id: "psp" }, { id: metric }],
        "psp",
      );
      expect(points.length).toBeGreaterThan(0);
      expect(points.map((p) => p.key)).toEqual(points.map(() => "Airwallex"));
      expect(points.map((p) => [p.time, p.values[metric]]).sort()).toEqual(
        result.trend
          .filter((t) => t.values.count)
          .map((t) => [t.time, t.values[metric]])
          .sort(),
      );
    }
  });
  it("only returns zero counts for missing groups in observed buckets", () => {
    const timestamp = end - 3600000;
    const data = groupedTrend(
      [
        {
          timestamp,
          user: 1,
          session: 1,
          attributes: { source: "A" },
          measurements: { duration: 7 },
        },
      ],
      end,
      1,
      {},
      "source",
      ["A", "B"],
      "sum.duration",
    );
    expect(data).toHaveLength(2);
    expect(data[0]).toMatchObject({
      time: timestamp,
      key: "A",
      values: { count: 1, "sum.duration": 7 },
    });
    expect(data[1]).toEqual({ time: timestamp, key: "B", values: { count: 0 } });
  });
});
