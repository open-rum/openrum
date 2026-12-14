import {
  samples as reportSamples,
  summary,
  eventNames,
  kindOf,
  type Sample,
  type EventKey,
} from "./eventReport";
import { tr } from "@/i18n";
import type {
  BehaviorAnalyticsResponse,
  BehaviorSample,
  FunnelDefinition,
  FunnelResult,
  PathResult,
  RetentionResult,
} from "@/lib/api/analytics";
import { ago, range, browsers, countries, routes, matches } from "./storefront";

import { sessions, timeline } from "./activity";
import { behaviorSample, catalog, categories, reportSample } from "./samples";
const dimensions: Record<string, string[]> = {
  country: countries,
  browser: browsers,
  device: ["mobile", "desktop", "tablet"],
  source: ["google", "direct", "instagram", "newsletter"],
  "property:category": categories,
};
function split(dimension: string) {
  return dimensions[dimension] ?? dimensions.country;
}
function weights(dimension: string) {
  const labels = split(dimension);
  const total = labels.reduce((n, _, i) => n + 0.68 ** i, 0);
  return labels.map((value, i) => ({ value, share: 0.68 ** i / total }));
}
function matchingSamples(
  event: EventKey,
  q: URLSearchParams,
  filters: ReturnType<typeof range>["filters"],
  anchor = +filters.to,
) {
  const query = q.get("q");
  return reportSamples(event, anchor, filters.environment).filter(
    (e) =>
      e.timestamp >= +filters.from &&
      e.timestamp < +filters.to &&
      (!query ||
        matches(q, {
          name: event,
          event,
          route: "/checkout",
          ...e.attributes,
          ...Object.fromEntries(
            Object.entries(e.attributes).map(([key, v]) => ["attributes." + key, v]),
          ),
        })),
  );
}

const sampleMetric = (rows: Sample[]) => ({
  events: rows.length,
  estimated: rows.length,
  uniqueUsers: new Set(rows.map((r) => r.user)).size,
  uniqueSessions: new Set(rows.map((r) => r.session)).size,
  approximate: false,
});

function sampleDetail(
  items: Sample[],
  dimension: string,
  measurement: string,
  buckets: string[],
  step: number,
) {
  const metric = sampleMetric;
  const groups = (field: string) => {
    const map = new Map<string, Sample[]>();
    for (const row of items) {
      const value = row.attributes[field];
      if (value === undefined) continue;
      const rows = map.get(value) ?? [];
      rows.push(row);
      map.set(value, rows);
    }
    return [...map].sort((a, b) => b[1].length - a[1].length);
  };
  const distribution = groups(dimension.replace(/^property:/, ""));
  const keys = Object.keys(items[0]?.measurements ?? {});
  const measure = keys.includes(measurement) ? measurement : keys[0];
  const series = buckets.map(() => [] as Sample[]);
  const start = Date.parse(buckets[0]);
  for (const row of items) series[Math.floor((row.timestamp - start) / step)]?.push(row);
  const amounts = (rows: Sample[], key: string) => {
    const total = rows.reduce((sum, r) => sum + r.measurements[key], 0);
    return { samples: rows.length, total, estimated: total, average: total / rows.length };
  };
  return {
    totals: metric(items),
    sampleCount: items.length,
    trend: buckets.map((bucket, i) => ({ bucket, metric: metric(series[i]) })),
    breakdown: distribution.map(([value, rows]) => ({ value, metric: metric(rows) })),
    properties: Object.keys(items[0]?.attributes ?? {})
      .filter((key) => !["country", "device", "browser", "os", "release", "route"].includes(key))
      .sort()
      .flatMap((name) => {
        const values = groups(name);
        return values.length
          ? [
              {
                name,
                cardinality: values.length,
                events: items.length,
                topValues: values.map(([value, rows]) => ({ value, events: rows.length })),
              },
            ]
          : [];
      }),
    measurements: items.length
      ? keys.map((name) => {
          const values = items.map((r) => r.measurements[name]).sort((a, b) => a - b);
          return {
            name,
            ...amounts(items, name),
            minimum: values[0],
            maximum: values[values.length - 1],
            p50: values[Math.ceil(values.length * 0.5) - 1],
            p90: values[Math.ceil(values.length * 0.9) - 1],
          };
        })
      : [],
    measurementBreakdown: measure
      ? distribution.map(([value, rows]) => ({
          value,
          ...amounts(rows, measure),
        }))
      : [],
  };
}

export function events(q: URLSearchParams, id?: string): BehaviorAnalyticsResponse {
  const { window, buckets, filters, intervalSeconds } = range(q, id);
  const dimension = q.get("dimension") || "country";
  const metric = (n: number, index = 0) => ({
    events: Math.round(n),
    estimated: Math.round(n),
    uniqueUsers: Math.round(n * (0.44 + (index % 4) * 0.057)),
    uniqueSessions: Math.round(n * (0.58 + (index % 4) * 0.06)),
    approximate: true,
  });
  const span = +filters.to - +filters.from;
  const compare = span > 0 && span <= 7 * 86400000 && span % 60000 === 0 && !q.get("q");
  const directory = q.get("projection") === "directory";
  const name = q.get("eventName");
  const kind = q.get("eventKind");
  const keys = (catalog as EventKey[]).filter(
    (key) => !directory || ((!name || key === name) && (!kind || kindOf(key) === kind)),
  );
  const before =
    compare && directory
      ? summary(+filters.from - span, +filters.from, filters.environment, +filters.to, keys)
      : undefined;
  const stats = summary(+filters.from, +filters.to, filters.environment, +filters.to, keys);
  const counts = keys.map((key) => ({
    name: key,
    kind: kindOf(key),
    metric: stats.metrics.get(key)!,
    previousEvents: before?.metrics.get(key)?.events,
  }));
  if (directory) {
    let totals = stats.totals;
    if (q.get("q")) {
      const users = new Set<number>(),
        sessions = new Set<number>();
      let events = 0;
      for (const row of counts) {
        const matches = matchingSamples(row.name, q, filters);
        for (const e of matches) {
          users.add(e.user);
          sessions.add(e.session);
        }
        events += matches.length;
        row.metric = sampleMetric(matches);
      }
      totals = {
        events,
        estimated: events,
        uniqueUsers: users.size,
        uniqueSessions: sessions.size,
        approximate: false,
      };
    }
    return {
      ...window,
      dimension,
      interval: intervalSeconds / 60 + " MINUTE",
      catalog: q.get("q") ? counts.filter((row) => row.metric.events) : counts,
      totals,
      sampleCount: totals.events,
      rowLimit: 20,
      trend: [],
      breakdown: [],
      properties: [],
      measurements: [],
      freshness: { latestReceivedAt: ago(0.4, +filters.to), ageSeconds: 24, stale: false },
    };
  }
  if (name && Object.hasOwn(eventNames, name)) {
    const prev =
      compare && q.get("projection") === "detail"
        ? sampleDetail(
            matchingSamples(
              name as EventKey,
              q,
              {
                ...filters,
                from: new Date(+filters.from - span),
                to: filters.from,
              },
              +filters.to,
            ).map((row) => ({ ...row, timestamp: row.timestamp + span })),
            dimension,
            "",
            buckets,
            intervalSeconds * 1000,
          )
        : undefined;
    return {
      ...window,
      dimension,
      interval: intervalSeconds / 60 + " MINUTE",
      catalog: counts,
      rowLimit: 20,
      freshness: { latestReceivedAt: ago(0.4, +filters.to), ageSeconds: 24, stale: false },
      previous: prev?.totals.events ? { totals: prev.totals, trend: prev.trend } : undefined,
      ...sampleDetail(
        matchingSamples(name as EventKey, q, filters),
        dimension,
        q.get("measurement") ?? "amount",
        buckets,
        intervalSeconds * 1000,
      ),
    };
  }
  const fields = (c: (typeof counts)[number]) => ({
    name: c.name,
    event: c.name,
    route: routes.join(","),
    country: countries.join(","),
    browser: browsers.join(","),
    device: "desktop,mobile,tablet",
    release: "web@2.14.3",
    "attributes.category": categories.join(","),
  });
  const selected = counts.filter(
    (c) =>
      (!name || name === c.name) &&
      (!q.get("eventKind") || q.get("eventKind") === c.kind) &&
      categories.some((value) => matches(q, { ...fields(c), "attributes.category": value })),
  );
  const propertyValues = weights("property:category").filter(({ value }) =>
    selected.some((c) =>
      matches(q, {
        ...fields(c),
        "attributes.category": value,
      }),
    ),
  );
  const fraction = propertyValues.reduce((sum, item) => sum + item.share, 0);
  const factor =
    fraction *
    (q.get("q")?.includes(":") && !q.get("q")?.includes("attributes.category:") ? 0.38 : 1);
  const total = selected.reduce((n, c) => n + c.metric.events, 0) * factor;
  const index = name ? Math.max(0, catalog.indexOf(name)) : 0;
  const totals = metric(total, index);
  const normalized = propertyValues.map((item) => ({ ...item, share: item.share / fraction }));
  const distribution = dimension === "property:category" ? normalized : weights(dimension);
  const wave = buckets.map((_, i) => 1 + 0.48 * Math.sin(i * 0.49) + 0.23 * Math.cos(i * 1.4));
  const sum = wave.reduce((a, b) => a + b, 0);
  return {
    ...window,
    dimension,
    interval: intervalSeconds / 60 + " MINUTE",
    totals,
    trend: buckets.map((bucket, i) => ({ bucket, metric: metric((total * wave[i]) / sum, index) })),
    breakdown: distribution.map(({ value, share }) => ({
      value,
      metric: metric(total * share, index),
    })),
    catalog: counts,
    properties: [
      {
        name: "category",
        cardinality: normalized.length,
        events: totals.events,
        topValues: normalized.map(({ value, share }) => ({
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
  const event = q.get("eventName") ?? "";
  if (Object.hasOwn(eventNames, event)) {
    const selected = matchingSamples(event as EventKey, q, filters)
      .slice(-12)
      .reverse();
    return {
      window,
      limit: 12,
      samples: selected.map((e) => reportSample(event as EventKey, e)),
    };
  }
  return {
    window,
    limit: 12,
    samples: Array.from({ length: 12 }, (_, i): BehaviorSample => {
      const name =
        q.get("eventName") || (q.get("eventKind") !== "custom" && q.get("eventKind")) || "purchase";
      return behaviorSample(
        catalog.includes(name) ? name : "purchase",
        i,
        filters.environment,
        ago(
          (i + 0.5) * Math.min(1, (filters.to.getTime() - filters.from.getTime()) / 720000),
          filters.to.getTime(),
        ),
      );
    }).filter((sample) =>
      matches(q, {
        name: sample.name,
        event: sample.name,
        route: sample.route ?? "",
        browser: sample.browser ?? "",
        country: sample.country ?? "",
        device: sample.device ?? "",
        release: "web@2.14.3",
        "attributes.category": sample.attributes.category,
        "attributes.sku": sample.attributes.sku,
      }),
    ),
  };
}

export function funnel(
  input: Omit<FunnelDefinition, "from" | "to"> & { from: string; to: string },
  id?: string,
): FunnelResult {
  const { from, to, dimension, windowSeconds, steps } = input;
  const query = new URLSearchParams({ from, to, environment: input.environment ?? "" });
  const { scale } = range(query, id);
  const samples: FunnelResult["samples"] = [];
  for (const { sessionId } of sessions(query, id).sessions) {
    let reachedStep = 0;
    let started = 0;
    let lastSeenAt = "";
    for (const event of timeline(query, sessionId).events) {
      const at = Date.parse(event.timestamp);
      if (at < Date.parse(from) || at >= Date.parse(to)) continue;
      const step = steps[reachedStep];
      if (!step || (reachedStep && at - started > windowSeconds * 1000)) break;
      if (
        step.kind !== event.kind ||
        step.name !== (event.kind === "custom" ? event.title : event.kind)
      )
        continue;
      if (!reachedStep) started = at;
      reachedStep++;
      lastSeenAt = event.timestamp;
    }
    if (reachedStep) samples.push({ sessionId, reachedStep, lastSeenAt });
    if (samples.length === 8) break;
  }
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
    samples,
  };
}

export function paths(q: URLSearchParams, id?: string): PathResult {
  const { window, scale } = range(q, id);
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
    definition: tr("首次访问后再次访问的用户占比"),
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
