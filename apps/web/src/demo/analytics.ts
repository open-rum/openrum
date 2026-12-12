import type {
  BehaviorAnalyticsResponse,
  BehaviorSample,
  FunnelDefinition,
  FunnelResult,
  PathResult,
  RetentionResult,
} from "@/lib/api/analytics";
import { ago, range, browsers, countries, visitor, uuid, routes, matches } from "./storefront";

const dimensions: Record<string, string[]> = {
  country: countries,
  browser: browsers,
  device: ["mobile", "desktop", "tablet"],
  source: ["google", "direct", "instagram", "newsletter"],
  "property:category": ["running", "outdoor", "training"],
};
const catalog = [
  "page_view",
  "click",
  "navigation",
  "view_item",
  "add_to_cart",
  "begin_checkout",
  "purchase",
  "apply_coupon",
  "search",
];
function split(dimension: string) {
  return dimensions[dimension] ?? dimensions.country;
}
function weights(dimension: string) {
  const labels = split(dimension);
  const total = labels.reduce((n, _, i) => n + 0.68 ** i, 0);
  return labels.map((value, i) => ({ value, share: 0.68 ** i / total }));
}
export function events(q: URLSearchParams): BehaviorAnalyticsResponse {
  const { window, buckets, scale, intervalSeconds } = range(q);
  const dimension = q.get("dimension") || "country";
  const metric = (n: number) => ({
    events: Math.round(n),
    estimated: Math.round(n),
    uniqueUsers: Math.round(n * 0.44),
    uniqueSessions: Math.round(n * 0.58),
    approximate: true,
  });
  const counts = catalog.map((name, i) => ({
    name,
    kind: i < 3 ? name : "custom",
    metric: metric([186321, 120305, 99310, 77120, 34675, 19236, 9231, 5240, 4930][i] * scale),
  }));
  const name = q.get("eventName");
  const selected = counts.filter(
    (c) =>
      (!name || name === c.name) &&
      (!q.get("eventKind") || q.get("eventKind") === c.kind) &&
      matches(q, {
        name: c.name,
        event: c.name,
        route: routes.join(","),
        country: countries.join(","),
        browser: browsers.join(","),
        device: "desktop,mobile,tablet",
        release: "web@2.14.3",
        "attributes.category": "running,outdoor,training",
      }),
  );
  const total =
    selected.reduce((n, c) => n + c.metric.events, 0) * (q.get("q")?.includes(":") ? 0.38 : 1);
  const totals = metric(total);
  const distribution = weights(dimension);
  const wave = buckets.map((_, i) => 1 + 0.48 * Math.sin(i * 0.49) + 0.23 * Math.cos(i * 1.4));
  const sum = wave.reduce((a, b) => a + b, 0);
  return {
    ...window,
    dimension,
    interval: intervalSeconds / 60 + "m",
    totals,
    trend: buckets.map((bucket, i) => ({ bucket, metric: metric((total * wave[i]) / sum) })),
    breakdown: distribution.map(({ value, share }) => ({ value, metric: metric(total * share) })),
    catalog: q.get("q") ? selected : counts,
    properties: [
      {
        name: "category",
        cardinality: 3,
        events: totals.events,
        topValues: weights("property:category").map(({ value, share }) => ({
          value,
          events: Math.round(total * share),
        })),
      },
    ],
    measurements: [
      {
        name: "amount",
        samples: totals.events,
        total: totals.events * 82,
        estimated: totals.events * 82,
        average: 82,
        minimum: 19,
        maximum: 429,
        p50: 79,
        p90: 146,
      },
    ],
    measurementBreakdown: distribution.map(({ value, share }) => ({
      value,
      samples: Math.round(total * share),
      total: total * share * 82,
      estimated: total * share * 82,
      average: 82,
    })),
    freshness: { latestReceivedAt: ago(0.4, Date.parse(window.to)), ageSeconds: 24, stale: false },
    sampleCount: totals.events,
    rowLimit: 20,
  };
}

export function samples(q: URLSearchParams) {
  const { window, filters } = range(q);
  return {
    window,
    limit: 12,
    samples: Array.from({ length: 12 }, (_, i): BehaviorSample => {
      const v = visitor(i, filters.environment);
      return {
        ...v,
        device: v.deviceType,
        eventId: uuid(400 + i),
        timestamp: ago(i + 0.5, filters.to.getTime()),
        kind: q.get("eventKind") || "custom",
        name: q.get("eventName") || "purchase",
        route: "/checkout",
        attributes: { category: "running", sku: "RUN-PRO-2" },
        breadcrumbs: ["/", "/cart", "/checkout"],
      };
    }),
  };
}

export function funnel(
  input: Omit<FunnelDefinition, "from" | "to"> & { from: string; to: string },
): FunnelResult {
  const { from, to, dimension, windowSeconds, steps } = input;
  const { scale } = range(new URLSearchParams({ from, to, environment: input.environment ?? "" }));
  const counts = steps.map((_, i) => Math.max(1, Math.round(41782 * scale * 0.58 ** i)));
  return {
    from,
    to,
    dimension,
    windowSeconds,
    identity: "session_id",
    approximate: true,
    steps: steps.map((step, i) => ({
      ...step,
      index: i + 1,
      sessions: counts[i],
      conversionFromPrevious: i ? counts[i] / counts[i - 1] : null,
      conversionFromFirst: counts[i] / counts[0],
    })),
    breakdown: weights(dimension).map(({ value, share }) => ({
      value,
      stepCounts: counts.map((n) => Math.round(n * share)),
    })),
    samples: Array.from({ length: 8 }, (_, i) => ({
      sessionId: visitor(i, input.environment).sessionId,
      reachedStep: 1 + (i % steps.length),
      lastSeenAt: ago(i + 1, Date.parse(to)),
    })),
  };
}

export function paths(q: URLSearchParams): PathResult {
  const { window, scale } = range(q);
  const depth = Number(q.get("depth") || 4);
  const totalSessions = Math.round(scale * 68142);
  const journeys = [
    ["/", "/products/:slug", "/cart", "/checkout", "/thanks"],
    ["/collections/running", "/products/:slug", "/cart", "/checkout"],
    ["/search", "/products/:slug", "/search", "/cart"],
    ["/products/:slug", "/cart", "/checkout", "/thanks"],
    ["/cart", "/checkout", "/account/orders"],
    ["/", "/search", "/products/:slug"],
    ["/checkout", "/cart", "/checkout"],
    ["/account", "/account/orders", "/help"],
  ];
  const topN = q.get("topN") === "5" ? 5 : q.get("topN") === "20" ? 20 : 10;
  return {
    ...window,
    depth,
    topN,
    totalSessions,
    identity: "session_id",
    approximate: true,
    paths: journeys.slice(0, topN).map((events, i) => {
      const share = [0.26, 0.18, 0.14, 0.11, 0.09, 0.06, 0.04, 0.03][i];
      return {
        events: events.slice(0, depth).map((route) => "page:" + route),
        sessions: Math.round(totalSessions * share),
        share,
      };
    }),
  };
}
export function retention(q: URLSearchParams): RetentionResult {
  const { window } = range(q);
  const weeks = Number(q.get("weeks") || 8);
  const monday = new Date(window.to);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  monday.setUTCHours(0, 0, 0, 0);
  return {
    ...window,
    weeks,
    identity: "anonymous_user_id",
    approximate: true,
    definition: "首次访问后再次访问的用户占比",
    cohorts: Array.from({ length: weeks }, (_, i) => {
      const users = 8402 + i * 325;
      return {
        cohortWeek: ago(10080 * (weeks - 1 - i), monday.getTime()),
        users,
        retention: Array.from({ length: weeks - i }, (_, weekIndex) => {
          const rate = weekIndex ? (0.45 + i * 0.012) * 0.87 ** weekIndex : 1;
          return { weekIndex, users: Math.round(users * rate), rate };
        }),
      };
    }),
  };
}
