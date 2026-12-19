// @vitest-environment jsdom
import { expect, it } from "vitest";
import {
  alignComparisonTrend,
  choices,
  exceedsReportWindow,
  reportOptions,
  sampleRequest,
} from "./data";
import type { Report } from "./eventReport";
const r: Report = {
  kind: "custom",
  event: "purchase",
  name: "Channels",
  environment: "production",
  days: 7,
  filters: { "property:platform": "H5", device: "" },
  fields: [
    "property:count",
    "property:payment_method",
    "count",
    "sum.order.amount",
    "avg.order.amount",
  ].map((id) => ({ id })),
  metric: "count",
  sort: "count",
  asc: false,
  rank: "country",
  chart: "area",
};
it("keeps dimensions distinct from counts and requests each measurement once", () => {
  expect(reportOptions(r)).toEqual({
    groups: ["property:count", "property:payment_method"],
    rank: "country",
    filters: { "property:platform": "H5" },
    measures: ["order.amount"],
  });
});
it("opens samples for the group's last active day, including report filters", () => {
  const end = Date.UTC(2026, 11, 12);
  const latest = end - 3 * 86400000;
  const request = sampleRequest("p", end, r, {
    "property:count": "2",
    "property:payment_method": "Apple Pay",
    latest: latest / 1000,
  });
  const { filters } = request!;
  expect(filters.to.toISOString()).toBe(new Date(latest + 60000).toISOString());
  expect(filters.from.toISOString()).toBe(new Date(latest + 60000 - 86400000).toISOString());
  expect(filters.environment).toBe("production");
  expect(filters.q).toContain("attributes.platform");
  expect(filters.q).toContain("Apple Pay");
  expect(filters.q).not.toContain("device");
});

it("only limits multiple groups or active filters to seven days", () => {
  expect(exceedsReportWindow(r)).toBe(false);
  // Directory hints follow the current selection, even for a saved 7-day report.
  expect(exceedsReportWindow(r, 30)).toBe(true);
  expect(exceedsReportWindow({ ...r, days: 30 }, 7)).toBe(false);
  expect(exceedsReportWindow({ ...r, days: 7 + 1 / 86400, filters: {} })).toBe(true);
  const single = { ...r, days: 30, fields: r.fields.slice(1) };
  expect(exceedsReportWindow(single)).toBe(true);
  expect(exceedsReportWindow({ ...single, filters: { device: "" } })).toBe(false);
  expect(exceedsReportWindow({ ...single, filters: {}, excludes: { country: ["US"] } })).toBe(true);
});

it("accepts both built-in system events and custom events with the same name", async () => {
  const signal = new AbortController().signal;
  for (const kind of ["click", "page_view", "navigation"]) {
    expect((await choices("p", 0, signal, kind, kind))[0].create().kind).toBe(kind);
    expect((await choices("p", 0, signal, "custom", kind))[0].create().kind).toBe("custom");
  }
});

it("aligns previous-period trend buckets onto the current grid for aligned and custom ranges", () => {
  const step = 3600_000;
  const start = Date.UTC(2026, 10, 8, 0, 0, 0);
  const rangeMs = 24 * step;
  const current = [0, 1, 2].map((i) => ({ time: start + i * step, values: { count: 10 + i } }));
  const previous = [0, 1, 2].map((i) => ({
    time: start - rangeMs + i * step,
    values: { count: 5 + i },
  }));
  const aligned = alignComparisonTrend(current, previous, rangeMs, 3600);
  expect(aligned.get(start)?.count).toBe(5);
  expect(aligned.get(start + step)?.count).toBe(6);
  expect(aligned.get(start + 2 * step)?.count).toBe(7);

  // Non-multiple custom duration still snaps onto the nearest bucket in the current grid.
  const customAligned = alignComparisonTrend(current, previous, rangeMs + 600_000, 3600);
  expect(customAligned.get(start)?.count).toBe(5);
  expect(customAligned.get(start + step)?.count).toBe(6);
});
