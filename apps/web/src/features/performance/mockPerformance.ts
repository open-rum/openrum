import {
  performanceMetricNames,
  type PerformanceFilters,
  type PerformanceMetricKey,
  type PerformanceMetricName,
  type PerformanceResponse,
} from "@/lib/api/performance";
import { TIME_SERIES_MAX_POINTS } from "@/lib/charts/timeSeries";

// Playground performance fixtures. Built deterministically
// in the browser from the active filters, never sent or stored.

type MetricValue = PerformanceResponse["routes"][number]["lcp"];
type RouteRow = PerformanceResponse["routes"][number];
type Detail = NonNullable<PerformanceResponse["detail"]>;

type MockRouteSpec = {
  route: string;
  /** Page views per 24 hours. */
  dailyPageViews: number;
  /** Baseline P75 values for the five Web Vitals. */
  p75: Record<PerformanceMetricKey, number>;
  sampleQuery?: string;
};

// Ten storefront routes aligned with mockApis.ts, spanning poor, needs-improvement and good.
export const ROUTES: MockRouteSpec[] = [
  {
    route: "/checkout",
    dailyPageViews: 1840,
    p75: { lcp: 4380, inp: 390, cls: 0.34, fcp: 2480, ttfb: 1120 },
    sampleQuery: "?step=payment",
  },
  {
    route: "/promotions/:slug",
    dailyPageViews: 2190,
    p75: { lcp: 4120, inp: 285, cls: 0.355, fcp: 2290, ttfb: 920 },
    sampleQuery: "?campaign=autumn-sale",
  },
  {
    route: "/search",
    dailyPageViews: 4120,
    p75: { lcp: 3560, inp: 245, cls: 0.31, fcp: 2040, ttfb: 860 },
    sampleQuery: "?q=running+shoes",
  },
  {
    route: "/product/:id",
    dailyPageViews: 9650,
    p75: { lcp: 3120, inp: 186, cls: 0.315, fcp: 1740, ttfb: 690 },
    sampleQuery: "?sku=SKU-2048",
  },
  {
    route: "/category/:slug",
    dailyPageViews: 6380,
    p75: { lcp: 2860, inp: 172, cls: 0.295, fcp: 1640, ttfb: 640 },
    sampleQuery: "?sort=popular",
  },
  {
    route: "/",
    dailyPageViews: 12400,
    p75: { lcp: 2420, inp: 158, cls: 0.275, fcp: 1510, ttfb: 560 },
  },
  {
    route: "/cart",
    dailyPageViews: 3450,
    p75: { lcp: 2140, inp: 148, cls: 0.142, fcp: 1320, ttfb: 500 },
  },
  {
    route: "/account/orders",
    dailyPageViews: 1560,
    p75: { lcp: 1860, inp: 132, cls: 0.068, fcp: 1200, ttfb: 520 },
  },
  {
    route: "/account",
    dailyPageViews: 1120,
    p75: { lcp: 1620, inp: 124, cls: 0.048, fcp: 1090, ttfb: 430 },
  },
  {
    route: "/login",
    dailyPageViews: 2280,
    p75: { lcp: 1380, inp: 108, cls: 0.032, fcp: 960, ttfb: 360 },
  },
];

// Allowed Console time-series intervals (docs/agents/time-series.md).
const ALLOWED_INTERVALS = [
  60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 14400, 21600, 43200, 86400, 172800,
] as const;

const DEVICES = [
  { value: "mobile", weight: 0.56, factor: 1.18 },
  { value: "desktop", weight: 0.36, factor: 0.78 },
  { value: "tablet", weight: 0.08, factor: 0.96 },
] as const;

const BROWSERS = [
  { value: "Chrome", weight: 0.42, factor: 0.88 },
  { value: "Safari", weight: 0.24, factor: 1.06 },
  { value: "Chrome Android", weight: 0.18, factor: 1.24 },
  { value: "Edge", weight: 0.1, factor: 0.92 },
  { value: "Firefox", weight: 0.06, factor: 0.98 },
] as const;

const COUNTRIES = [
  { value: "CN", weight: 0.36, factor: 0.96 },
  { value: "US", weight: 0.22, factor: 0.86 },
  { value: "JP", weight: 0.13, factor: 0.91 },
  { value: "SG", weight: 0.1, factor: 1.04 },
  { value: "DE", weight: 0.09, factor: 1.19 },
  { value: "GB", weight: 0.06, factor: 1.02 },
  { value: "CA", weight: 0.04, factor: 0.92 },
] as const;

const RELEASES = [
  { value: "web@2.3.1", weight: 0.22, factor: 0.93, offset: 0 },
  { value: "web@2.3.2", weight: 0.34, factor: 0.96, offset: 0.32 },
  { value: "web@2.4.0", weight: 0.44, factor: 1.12, offset: 0.66 },
] as const;

const HISTOGRAM_SPEC: Record<
  PerformanceMetricName,
  { width: number; buckets: number; overflowAt: number }
> = {
  LCP: { width: 500, buckets: 11, overflowAt: 5500 },
  INP: { width: 50, buckets: 12, overflowAt: 600 },
  CLS: { width: 0.03, buckets: 12, overflowAt: 0.36 },
  FCP: { width: 350, buckets: 11, overflowAt: 3850 },
  TTFB: { width: 200, buckets: 11, overflowAt: 2200 },
};

const MINIMUM_SUFFICIENT_SAMPLES = 75;

/** Deterministic seeded PRNG so the same filters always produce identical figures. */
function random(seed: string) {
  let state = 2166136261;
  for (const character of seed) {
    state = Math.imul(state ^ character.charCodeAt(0), 16777619);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function chooseIntervalSeconds(from: Date, to: Date): number {
  const span = Math.max(60, (to.getTime() - from.getTime()) / 1000);
  return (
    ALLOWED_INTERVALS.find((seconds) => span / seconds <= TIME_SERIES_MAX_POINTS) ??
    ALLOWED_INTERVALS[ALLOWED_INTERVALS.length - 1]
  );
}

/** Daytime storefront rhythm: busier and slightly slower during business hours. */
function dayTraffic(timeMs: number): number {
  const date = new Date(timeMs);
  const hour = date.getUTCHours() + date.getUTCMinutes() / 60;
  return 0.42 + 0.58 * Math.max(0, Math.sin(((hour - 4) / 24) * 2 * Math.PI)) ** 1.3;
}

function roundMetric(value: number, key: PerformanceMetricKey): number {
  if (key === "cls") return Math.round(value * 1000) / 1000;
  return Math.round(value);
}

/**
 * Builds a monotonic quantile triplet (P50 <= P75 <= P95) around a target P75.
 * Wide enough right-skew so P50, P75 and P95 land in distinct histogram buckets.
 */
function buildMetric(
  p75Raw: number,
  samples: number,
  key: PerformanceMetricKey,
  next: () => number,
): MetricValue {
  if (samples <= 0) {
    return { p50: null, p75: null, p95: null, samples: 0, sufficient: false };
  }
  const p75 = Math.max(key === "cls" ? 0.005 : 20, roundMetric(p75Raw, key));
  const p50Ratio = key === "cls" ? 0.56 + next() * 0.08 : 0.62 + next() * 0.06;
  const p95Ratio = key === "cls" ? 1.52 + next() * 0.14 : 1.48 + next() * 0.14;
  const p50 = Math.min(p75, roundMetric(p75 * p50Ratio, key));
  const p95 = Math.max(p75, roundMetric(p75 * p95Ratio, key));
  return {
    p50,
    p75,
    p95,
    samples,
    sufficient: samples >= MINIMUM_SUFFICIENT_SAMPLES,
  };
}

function filterMultiplier(filters: PerformanceFilters): { latency: number; volume: number } {
  let latency = 1;
  let volume = 1;
  if (filters.environment === "staging") {
    latency *= 1.08;
    volume *= 0.35;
  } else if (filters.environment === "development") {
    latency *= 1.15;
    volume *= 0.2;
  } else if (filters.environment === "test") {
    latency *= 1.04;
    volume *= 0.25;
  }
  const device = DEVICES.find((item) => item.value === filters.deviceType);
  if (device) {
    latency *= device.factor;
    volume *= device.weight;
  }
  const browser = BROWSERS.find((item) => item.value === filters.browser);
  if (browser) {
    latency *= browser.factor;
    volume *= browser.weight;
  }
  const country = COUNTRIES.find((item) => item.value === filters.country);
  if (country) {
    latency *= country.factor;
    volume *= country.weight;
  }
  const release = RELEASES.find((item) => item.value === filters.release);
  if (release) {
    latency *= release.factor;
    volume *= release.weight;
  }
  return { latency, volume };
}

export function buildBuckets(from: Date, to: Date, intervalSeconds: number): number[] {
  const step = intervalSeconds * 1000;
  const start = Math.floor(from.getTime() / step) * step;
  const end = to.getTime();
  const buckets: number[] = [];
  for (let at = start; at < end; at += step) {
    buckets.push(at);
  }
  return buckets.length ? buckets : [start];
}

type Period = "current" | "previous";

// Before the storefront changes, loading and interactions were slower, but
// layouts were steadier. Keep the comparison stable across refreshes.
const previousBaseline = { lcp: 1.145, inp: 1.08, cls: 0.875, fcp: 1.093, ttfb: 0.949 };

function periodSpike(progress: number, period: Period): number {
  if (period === "previous") {
    // Earlier traffic peak, distinct from the current release.
    return 1 + 0.17 * Math.exp(-(((progress - 0.32) / 0.095) ** 2));
  }
  // Noticeable bump right after web@2.4.0 rolls out around 66% into the window.
  const distance = progress - 0.68;
  if (distance < -0.04) return 1;
  return 1 + 0.19 * Math.exp(-((distance / 0.11) ** 2));
}

function buildRouteRow(
  period: Period,
  spec: MockRouteSpec,
  spanDays: number,
  scale: { latency: number; volume: number },
  seed: string,
): RouteRow {
  const next = random(`${seed}:route:${spec.route}`);
  const pageViews = Math.max(
    180,
    Math.round(
      spec.dailyPageViews * Math.max(0.25, spanDays) * scale.volume * (0.94 + next() * 0.12),
    ),
  );
  const sampleCount = (ratio: number) =>
    Math.max(MINIMUM_SUFFICIENT_SAMPLES + 15, Math.round(pageViews * ratio));
  const target = (key: PerformanceMetricKey) =>
    spec.p75[key] * scale.latency * (period === "previous" ? previousBaseline[key] : 1);
  return {
    route: spec.route,
    pageViews,
    lcp: buildMetric(target("lcp"), sampleCount(0.76), "lcp", next),
    inp: buildMetric(target("inp"), sampleCount(0.62), "inp", next),
    cls: buildMetric(target("cls"), sampleCount(0.79), "cls", next),
    fcp: buildMetric(target("fcp"), sampleCount(0.82), "fcp", next),
    ttfb: buildMetric(target("ttfb"), sampleCount(0.84), "ttfb", next),
  };
}

function aggregateSummary(routes: RouteRow[]): RouteRow {
  const pageViews = routes.reduce((sum, route) => sum + route.pageViews, 0);
  const merge = (key: PerformanceMetricKey): MetricValue => {
    const measured = routes
      .map((route) => route[key])
      .filter((metric): metric is MetricValue => Boolean(metric && metric.samples > 0));
    const samples = measured.reduce((sum, metric) => sum + metric.samples, 0);
    if (!samples) return { p50: null, p75: null, p95: null, samples: 0, sufficient: false };
    const weighted = (percentile: "p50" | "p75" | "p95") =>
      measured.reduce((sum, metric) => sum + (metric[percentile] ?? 0) * metric.samples, 0) /
      samples;
    const p50 = roundMetric(weighted("p50"), key);
    const p75 = Math.max(p50, roundMetric(weighted("p75"), key));
    const p95 = Math.max(p75, roundMetric(weighted("p95"), key));
    return {
      p50,
      p75,
      p95,
      samples,
      sufficient: samples >= MINIMUM_SUFFICIENT_SAMPLES,
    };
  };
  return {
    route: "*",
    pageViews,
    lcp: merge("lcp"),
    inp: merge("inp"),
    cls: merge("cls"),
    fcp: merge("fcp"),
    ttfb: merge("ttfb"),
  };
}

function buildOverviewTrend(
  period: Period,
  summary: RouteRow,
  buckets: number[],
  seed: string,
): PerformanceResponse["trend"] {
  const next = random(`${seed}:trend`);
  const totalBuckets = Math.max(1, buckets.length);
  return buckets.map((bucketMs, index) => {
    const progress = totalBuckets > 1 ? index / (totalBuckets - 1) : 0.5;
    const traffic = dayTraffic(bucketMs);
    const rhythm = 0.9 + 0.16 * traffic;
    const spike = periodSpike(progress, period);
    const pointMetric = (key: PerformanceMetricKey): MetricValue => {
      const base = summary[key];
      const targetP75 = base?.p75 ?? 0;
      const jitter = 0.94 + next() * 0.12;
      const metricSpike = key === "cls" ? 1 + (spike - 1) * 0.75 : spike;
      const bucketSamples = Math.max(
        18,
        Math.round(((base?.samples ?? 300) / totalBuckets) * (0.65 + traffic * 0.7)),
      );
      return buildMetric(targetP75 * rhythm * metricSpike * jitter, bucketSamples, key, next);
    };
    return {
      bucket: new Date(bucketMs).toISOString(),
      lcp: pointMetric("lcp"),
      inp: pointMetric("inp"),
      cls: pointMetric("cls"),
      fcp: pointMetric("fcp"),
      ttfb: pointMetric("ttfb"),
    };
  });
}

function buildDistribution(
  metricName: PerformanceMetricName,
  metricValue: MetricValue,
): Detail["distribution"] {
  const spec = HISTOGRAM_SPEC[metricName];
  const { samples, p50, p75, p95 } = metricValue;
  if (!samples || p50 == null || p75 == null || p95 == null) return [];

  // Anchor the cumulative distribution at the same quantiles shown in the cards.
  // Round cumulative counts so all buckets, including the tail, sum to samples.
  const cumulative = (edge: number) => {
    if (edge <= p50) return 0.5 * (edge / p50) ** 2;
    if (edge <= p75) return 0.5 + (0.25 * (edge - p50)) / (p75 - p50);
    if (edge <= p95) return 0.75 + (0.2 * (edge - p75)) / (p95 - p75);
    return 1 - 0.05 * Math.exp(-(edge - p95) / (p95 - p75));
  };
  const buckets: Detail["distribution"] = [];
  let assigned = 0;
  for (let index = 0; index < spec.buckets; index += 1) {
    const from = roundEdge(index * spec.width, metricName);
    const to = roundEdge((index + 1) * spec.width, metricName);
    const count = Math.round(samples * cumulative(to));
    if (count > assigned) buckets.push({ from, to, samples: count - assigned });
    assigned = count;
  }
  if (assigned < samples)
    buckets.push({
      from: spec.overflowAt,
      to: roundEdge(spec.overflowAt + spec.width, metricName),
      samples: samples - assigned,
      overflow: true,
    });
  return buckets;
}

function roundEdge(value: number, metric: PerformanceMetricName): number {
  return metric === "CLS" ? Math.round(value * 1000) / 1000 : Math.round(value);
}

function buildDetail(
  period: Period,
  routeSpec: MockRouteSpec,
  routeRow: RouteRow,
  filters: PerformanceFilters,
  buckets: number[],
  seed: string,
): Detail {
  const metricName = filters.metric;
  const key = metricName.toLowerCase() as PerformanceMetricKey;
  const baseMetric = routeRow[key]!;
  const next = random(`${seed}:detail:${routeSpec.route}:${metricName}`);
  const totalBuckets = Math.max(1, buckets.length);
  const targetP75 = baseMetric.p75 ?? 1000;

  const trend: Detail["trend"] = buckets.map((bucketMs, index) => {
    const progress = totalBuckets > 1 ? index / (totalBuckets - 1) : 0.5;
    const traffic = dayTraffic(bucketMs);
    const rhythm = 0.89 + 0.18 * traffic;
    const spike = periodSpike(progress, period);
    const jitter = 0.93 + next() * 0.14;
    const bucketSamples = Math.max(
      14,
      Math.round((baseMetric.samples / totalBuckets) * (0.65 + traffic * 0.7)),
    );
    return {
      bucket: new Date(bucketMs).toISOString(),
      metric: buildMetric(targetP75 * rhythm * spike * jitter, bucketSamples, key, next),
    };
  });

  if (period === "previous") {
    return {
      route: routeSpec.route,
      metric: metricName,
      trend,
      distribution: [],
      browsers: [],
      deviceTypes: [],
      countries: [],
      releases: [],
      samples: [],
    };
  }

  const makeBreakdown = <T extends { value: string; weight: number; factor: number }>(
    items: readonly T[],
  ) =>
    items.map((item) => {
      const samples = Math.max(
        MINIMUM_SUFFICIENT_SAMPLES,
        Math.round(baseMetric.samples * item.weight * (0.92 + next() * 0.16)),
      );
      return {
        value: item.value,
        metric: buildMetric(targetP75 * item.factor * (0.96 + next() * 0.08), samples, key, next),
      };
    });

  const releases: Detail["releases"] = RELEASES.map((item) => {
    const bucketIndex = Math.min(
      buckets.length - 1,
      Math.max(0, Math.floor((buckets.length - 1) * item.offset)),
    );
    const samples = Math.max(
      MINIMUM_SUFFICIENT_SAMPLES,
      Math.round(baseMetric.samples * item.weight * (0.94 + next() * 0.12)),
    );
    return {
      value: item.value,
      metric: buildMetric(targetP75 * item.factor, samples, key, next),
      firstSeen: new Date(buckets[bucketIndex]! + 60_000).toISOString(),
    };
  });

  const spanMs = Math.max(60_000, filters.to.getTime() - filters.from.getTime());
  const p95 = baseMetric.p95 ?? targetP75 * 1.5;
  const samples: Detail["samples"] = Array.from({ length: 25 }, (_, index) => {
    const rankFactor = 1.95 - (index / 25) * 0.85 + (next() - 0.5) * 0.06;
    const value = roundMetric(Math.max(targetP75 * 1.05, p95 * rankFactor), key);
    const device = DEVICES[Math.floor(next() * DEVICES.length)]!.value;
    const browser =
      device === "mobile"
        ? next() < 0.55
          ? "Chrome Android"
          : "Safari"
        : BROWSERS[Math.floor(next() * BROWSERS.length)]!.value;
    const country = COUNTRIES[Math.floor(next() * COUNTRIES.length)]!.value;
    const release = RELEASES[index < 12 ? 2 : index < 20 ? 1 : 0]!.value;
    const concretePath = routeSpec.route
      .replace(":id", String(1042 + index * 17))
      .replace(":slug", index % 2 === 0 ? "autumn-essentials" : "running-gear");
    return {
      eventId: `mock-perf-${metricName.toLowerCase()}-${index + 1}`,
      timestamp: new Date(
        filters.to.getTime() - Math.round(spanMs * (0.04 + next() * 0.88)),
      ).toISOString(),
      value,
      pageUrl: `https://shop.example.com${concretePath}${routeSpec.sampleQuery ?? ""}`,
      browser,
      deviceType: device,
      country,
      release,
      sessionId: `mock-session-${100 + index}`,
    };
  }).sort((a, b) => b.value - a.value);

  return {
    route: routeSpec.route,
    metric: metricName,
    trend,
    distribution: buildDistribution(metricName, baseMetric),
    browsers: makeBreakdown(BROWSERS),
    deviceTypes: makeBreakdown(DEVICES),
    countries: makeBreakdown(COUNTRIES),
    releases,
    samples,
  };
}

export function mockPerformance(
  filters: PerformanceFilters,
  profile = { volume: 1, latency: 1 },
  period: Period = "current",
): PerformanceResponse {
  const intervalSeconds = chooseIntervalSeconds(filters.from, filters.to);
  const buckets = buildBuckets(filters.from, filters.to, intervalSeconds);
  const spanDays = Math.max(0.05, (filters.to.getTime() - filters.from.getTime()) / 86_400_000);
  const scale = filterMultiplier(filters);
  scale.volume *= profile.volume * (period === "previous" ? 0.91 : 1);
  scale.latency *= profile.latency;
  const seed = [
    filters.projectId,
    filters.environment ?? "",
    filters.release ?? "",
    filters.browser ?? "",
    filters.deviceType ?? "",
    filters.country ?? "",
    period,
  ].join(":");

  const metricKey = filters.metric.toLowerCase() as PerformanceMetricKey;
  const percentile = filters.percentile ?? "p75";

  const routes = ROUTES.map((spec) => buildRouteRow(period, spec, spanDays, scale, seed)).sort(
    (left, right) => (right[metricKey]?.[percentile] ?? -1) - (left[metricKey]?.[percentile] ?? -1),
  );

  const selectedSpec = filters.route
    ? (ROUTES.find((spec) => spec.route === filters.route) ?? {
        route: filters.route,
        dailyPageViews: 1400,
        p75: { lcp: 2880, inp: 215, cls: 0.14, fcp: 1720, ttfb: 690 },
      })
    : null;
  const selectedRow = selectedSpec
    ? (routes.find((row) => row.route === selectedSpec.route) ??
      buildRouteRow(period, selectedSpec, spanDays, scale, seed))
    : null;

  const summary = selectedRow ?? aggregateSummary(routes);
  const trend = buildOverviewTrend(period, summary, buckets, `${seed}:${summary.route}`);
  const detail =
    selectedSpec && selectedRow
      ? buildDetail(period, selectedSpec, selectedRow, filters, buckets, seed)
      : undefined;

  if (period === "previous") {
    return {
      from: filters.from.toISOString(),
      to: filters.to.toISOString(),
      intervalSeconds,
      summary,
      trend: detail ? [] : trend,
      detail,
      routes: [],
    };
  }

  const totalSamples = summary.lcp.samples;
  const toFacet = <T extends { value: string; weight: number }>(items: readonly T[]) =>
    items.map((item) => ({ value: item.value, samples: Math.round(totalSamples * item.weight) }));

  return {
    from: filters.from.toISOString(),
    to: filters.to.toISOString(),
    intervalSeconds,
    routes,
    trend,
    summary,
    detail,
    facets: {
      routes: routes.map((route) => ({ value: route.route, samples: route.lcp.samples })),
      browsers: toFacet(BROWSERS),
      deviceTypes: toFacet(DEVICES),
      countries: toFacet(COUNTRIES),
      releases: toFacet(RELEASES),
    },
  };
}

export { performanceMetricNames };
