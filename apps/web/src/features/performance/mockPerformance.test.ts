import { describe, expect, it } from "vitest";
import {
  performanceMetricNames,
  performanceResponseSchema,
  type PerformanceFilters,
  type PerformanceMetricKey,
  type PerformanceResponse,
} from "@/lib/api/performance";
import { mockPerformance } from "./mockPerformance";
import {
  denseDistribution,
  latestReleases,
  previousRange,
  quantileMarks,
  ratingShares,
  releaseMarkers,
  trendGrid,
} from "./routeDetailModel";
import { overallPerformanceScore, performanceRating } from "./score";

const makeFilters = (patch: Partial<PerformanceFilters> = {}): PerformanceFilters => ({
  projectId: "project-1",
  from: new Date("2026-11-10T00:00:00Z"),
  to: new Date("2026-11-11T00:00:00Z"),
  metric: "LCP",
  percentile: "p75",
  ...patch,
});

function expectMonotonicMetric(metric: PerformanceResponse["routes"][number]["lcp"] | undefined) {
  if (!metric || metric.samples === 0) return;
  expect(metric.p50).not.toBeNull();
  expect(metric.p75).not.toBeNull();
  expect(metric.p95).not.toBeNull();
  expect(metric.p50!).toBeLessThanOrEqual(metric.p75!);
  expect(metric.p75!).toBeLessThanOrEqual(metric.p95!);
}

describe("mockPerformance", () => {
  it("produces schema-valid overview data with ~82 score, all sufficient vitals and 3 rating tiers", () => {
    const response = mockPerformance(makeFilters());
    expect(() => performanceResponseSchema.parse(response)).not.toThrow();

    expect(response.trend.length).toBeGreaterThanOrEqual(24);
    expect(response.trend.length).toBeLessThanOrEqual(30);
    expect(response.routes.length).toBeGreaterThanOrEqual(8);
    expect(response.routes.length).toBeLessThanOrEqual(10);
    expect(response.detail).toBeUndefined();

    // All 5 vitals are sufficient and span good / needs-improvement / poor.
    const summary = response.summary!;
    const ratings = new Set(
      performanceMetricNames.map((name) => {
        const key = name.toLowerCase() as PerformanceMetricKey;
        const m = summary[key]!;
        expect(m.sufficient).toBe(true);
        expectMonotonicMetric(m);
        return performanceRating(m.p75, name);
      }),
    );
    expect(ratings.has("good")).toBe(true);
    expect(ratings.has("needs-improvement")).toBe(true);
    expect(ratings.has("poor")).toBe(true);

    const scoring = overallPerformanceScore(summary);
    expect(scoring.complete).toBe(true);
    expect(scoring.score).toBeGreaterThanOrEqual(79);
    expect(scoring.score).toBeLessThanOrEqual(85);

    // Routes cover good, needs-improvement and poor tiers and sort slowest-first.
    const routeRatings = new Set(
      response.routes.map((route) => performanceRating(route.lcp.p75, "LCP")),
    );
    expect(routeRatings.has("good")).toBe(true);
    expect(routeRatings.has("needs-improvement")).toBe(true);
    expect(routeRatings.has("poor")).toBe(true);
    expect(response.routes[0]!.lcp.p75!).toBeGreaterThanOrEqual(response.routes[1]!.lcp.p75!);

    // Every trend point and route metric satisfies P50 <= P75 <= P95.
    for (const point of response.trend) {
      for (const name of performanceMetricNames) {
        expectMonotonicMetric(point[name.toLowerCase() as PerformanceMetricKey]);
      }
    }
    for (const route of response.routes) {
      for (const name of performanceMetricNames) {
        expectMonotonicMetric(route[name.toLowerCase() as PerformanceMetricKey]);
      }
    }
  });

  it("is deterministic and stable across filters, time ranges and metric switches", () => {
    const base = makeFilters();
    expect(mockPerformance(base)).toEqual(mockPerformance(base));

    const ranges: [Date, Date][] = [
      [new Date("2026-11-10T23:00:00Z"), new Date("2026-11-11T00:00:00Z")],
      [new Date("2026-11-04T00:00:00Z"), new Date("2026-11-11T00:00:00Z")],
      [new Date("2026-10-12T00:00:00Z"), new Date("2026-11-11T00:00:00Z")],
    ];
    for (const [from, to] of ranges) {
      const response = mockPerformance(makeFilters({ from, to }));
      expect(() => performanceResponseSchema.parse(response)).not.toThrow();
      expect(response.trend.length).toBeGreaterThanOrEqual(24);
      expect(response.trend.length).toBeLessThanOrEqual(31);
    }

    for (const metric of performanceMetricNames) {
      const response = mockPerformance(
        makeFilters({
          metric,
          percentile: "p95",
          environment: "staging",
          deviceType: "mobile",
          browser: "Safari",
          country: "JP",
          release: "web@2.4.0",
        }),
      );
      expect(() => performanceResponseSchema.parse(response)).not.toThrow();
      const key = metric.toLowerCase() as PerformanceMetricKey;
      expect(response.routes[0]![key]!.p95!).toBeGreaterThanOrEqual(response.routes[1]![key]!.p95!);
    }
  });

  it("keeps route histogram counts and quantiles consistent with the selected metric", () => {
    for (const metric of performanceMetricNames) {
      const response = mockPerformance(makeFilters({ route: "/checkout", metric }));
      const data = response.detail!.distribution;
      const stat = response.summary![metric.toLowerCase() as PerformanceMetricKey]!;
      const shares = ratingShares(data, metric)!;
      expect(shares.total).toBe(stat.samples);
      if (metric === "LCP") expect(shares.poor).toBeGreaterThan(0.25);
      for (const rank of [50, 75, 95] as const) {
        const value = stat[`p${rank}`]!;
        const below = data
          .filter((b) => !b.overflow && b.to <= value)
          .reduce((sum, b) => sum + b.samples, 0);
        const through = data.filter((b) => b.from <= value).reduce((sum, b) => sum + b.samples, 0);
        const target = Math.round((stat.samples * rank) / 100);
        expect(below).toBeLessThanOrEqual(target);
        expect(through).toBeGreaterThanOrEqual(target);
      }
    }
  });

  it("builds complete route detail with distinct quantile bars, release markers and previous window", () => {
    const currentFilters = makeFilters({ route: "/checkout", metric: "LCP" });
    const current = mockPerformance(currentFilters);
    const prev = mockPerformance({
      ...currentFilters,
      ...previousRange(currentFilters.from, currentFilters.to),
    });

    expect(() => performanceResponseSchema.parse(current)).not.toThrow();
    expect(() => performanceResponseSchema.parse(prev)).not.toThrow();
    expect(current.summary?.route).toBe("/checkout");
    expect(prev.to).toBe(current.from);

    const detail = current.detail!;
    expect(detail.route).toBe("/checkout");
    expect(detail.samples.length).toBe(25);
    expect(detail.samples[0]!.value).toBeGreaterThanOrEqual(detail.samples.at(-1)!.value);

    // P50, P75 and P95 land on three distinct histogram buckets.
    const dense = denseDistribution(detail.distribution);
    const marks = quantileMarks(dense, [
      { label: "P50", value: current.summary!.lcp.p50 },
      { label: "P75", value: current.summary!.lcp.p75 },
      { label: "P95", value: current.summary!.lcp.p95 },
    ]);
    expect(marks).toHaveLength(3);

    // Release markers appear inside the window and latestReleases yields a pair.
    const grid = trendGrid(detail.trend, current);
    expect(releaseMarkers(grid, detail.releases).length).toBeGreaterThanOrEqual(1);
    expect(latestReleases(grid, detail.releases, "p75")).not.toBeNull();

    // All breakdown dimensions satisfy monotonicity.
    for (const group of [detail.deviceTypes, detail.browsers, detail.countries, detail.releases]) {
      expect(group.length).toBeGreaterThan(0);
      for (const row of group) expectMonotonicMetric(row.metric);
    }
    for (const point of detail.trend) expectMonotonicMetric(point.metric);

    // Switching to any other metric or unknown route remains schema-valid.
    for (const metric of performanceMetricNames) {
      const other = mockPerformance(makeFilters({ route: "/product/:id", metric }));
      expect(() => performanceResponseSchema.parse(other)).not.toThrow();
      expect(other.detail?.metric).toBe(metric);
    }
    const unknownRoute = mockPerformance(makeFilters({ route: "/custom/unknown" }));
    expect(() => performanceResponseSchema.parse(unknownRoute)).not.toThrow();
    expect(unknownRoute.detail?.route).toBe("/custom/unknown");
  });
});
