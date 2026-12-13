import { describe, expect, it } from "vitest";
import type { APITrendPoint } from "@/lib/api/apis";
import { apiErrorsPlot, apiLatencyPlot, apiRequestsPlot, hasApiErrors } from "./plotData";

const point = (bucket: string, overrides: Partial<APITrendPoint> = {}): APITrendPoint => ({
  bucket,
  requests: 100,
  failures: 6,
  clientErrors: 10,
  serverErrors: 4,
  networkErrors: 2,
  p50: 80,
  p75: 200,
  p95: 600,
  ...overrides,
});

const range = { from: "2026-10-11T10:00:00Z", to: "2026-10-11T11:00:00Z", interval: "1 HOUR" };
const trend = [point("2026-10-11T10:00:00Z")];

describe("apiRequestsPlot", () => {
  it("reads failure rate on its own right-hand axis", () => {
    const plot = apiRequestsPlot(trend, range);
    expect(plot.series.map((series) => [series.key, series.axis ?? "left"])).toEqual([
      ["requests", "left"],
      ["failureRate", "right"],
    ]);
    expect(plot.rows[0]).toMatchObject({ requests: 100 });
    expect(plot.rows[0].failureRate).toBeCloseTo(6, 5);
  });

  it("keeps a partial count in the bar and separates the dashed rate", () => {
    const plot = apiRequestsPlot([...trend, point("2026-10-11T11:00:00Z")], {
      ...range,
      from: "2026-10-11T10:05:00Z",
      to: "2026-10-11T12:00:00Z",
    });
    expect(plot.series[0].renderAs).toBe("bar");
    expect(plot.rows[0]).toMatchObject({
      partialBucket: 1,
      requests: 100,
      failureRate: null,
      failureRate__partial: 6,
    });
    expect(plot.series[1].formatValue?.(0.002)).toBe("<0.01%");
  });
  it("leaves failure rate empty for a bucket with no requests, not 0%", () => {
    const plot = apiRequestsPlot(
      [point("2026-10-11T10:00:00Z", { requests: 0, failures: 0 })],
      range,
    );
    expect(plot.rows[0].failureRate).toBeNull();
  });

  it("flags an empty range", () => {
    expect(apiRequestsPlot([], range).empty).toBe(true);
    expect(apiRequestsPlot(trend, range).empty).toBe(false);
  });
});

describe("apiLatencyPlot", () => {
  it("draws the three percentiles in milliseconds", () => {
    const plot = apiLatencyPlot(trend, range);
    expect(plot.series.map((series) => [series.label, series.unit])).toEqual([
      ["P50", "ms"],
      ["P75", "ms"],
      ["P95", "ms"],
    ]);
    expect(plot.series[2].renderAs).toBe("area");
    expect(plot.rows[0]).toMatchObject({ p50: 80, p75: 200, p95: 600 });
  });

  it("keeps a missing percentile as a gap", () => {
    const plot = apiLatencyPlot(
      [point("2026-10-11T10:00:00Z", { p50: null, p75: null, p95: null })],
      range,
    );
    expect(plot.rows[0].p95).toBeNull();
    expect(plot.empty).toBe(true);
  });
});

describe("apiErrorsPlot", () => {
  it("stacks the responses that were not a success, and leaves successes out", () => {
    const plot = apiErrorsPlot(trend, range);
    expect(plot.stacked).toBe(true);
    expect(plot.series.map((series) => series.key)).toEqual(["client", "server", "network"]);
    expect(plot.rows[0]).toMatchObject({ client: 10, server: 4, network: 2 });
    expect(plot.rows[0].ok).toBeUndefined();
  });

  it("pads missing buckets with gaps when the interval is known", () => {
    const wide = { ...range, to: "2026-10-11T13:00:00Z" };
    const plot = apiErrorsPlot(trend, wide);
    expect(plot.rows).toHaveLength(3);
    expect(plot.rows[2].server).toBeNull();
  });
});

describe("hasApiErrors", () => {
  it("is false when every request succeeded", () => {
    const clean = point("2026-10-11T10:00:00Z", {
      failures: 0,
      clientErrors: 0,
      serverErrors: 0,
      networkErrors: 0,
    });
    expect(hasApiErrors([clean])).toBe(false);
    expect(hasApiErrors(trend)).toBe(true);
  });
});
