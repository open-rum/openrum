import type {
  ResourceList,
  ResourceComparison,
  ResourceOverview,
  ResourceRow,
  ResourceSamples,
} from "@/lib/api/resources";
import { range, countries, routes } from "./storefront";

import { assets, resourceSample } from "./samples";
function stats(loads: number, failures: number, p95: number, avgTransferBytes: number) {
  const sizedLoads = loads - failures,
    cacheHits = Math.round(sizedLoads * 0.74),
    estimated = sizedLoads * 10 + failures;
  return {
    loads,
    estimated,
    failures,
    failureRate: failures / Math.max(1, estimated),
    cacheHits,
    sizedLoads,
    cacheHitRate: cacheHits / Math.max(1, sizedLoads),
    p50: Math.round(p95 * 0.29),
    p75: Math.round(p95 * 0.52),
    p95,
    transferBytes: avgTransferBytes * sizedLoads,
    avgTransferBytes,
    sufficient: loads >= 20,
  };
}

// Round cumulative shares so even a single failure survives splitting into buckets.
function split(total: number, weights: number[]) {
  const sum = weights.reduce((a, b) => a + b, 0);
  let cumulative = 0,
    allocated = 0;
  return weights.map((weight) => {
    cumulative += weight;
    const next = Math.round((total * cumulative) / sum);
    const value = next - allocated;
    allocated = next;
    return value;
  });
}

function distribute(loads: number, failures: number, weights: number[]) {
  const successes = split(loads - failures, weights);
  return split(failures, weights).map((failed, i) => ({
    loads: successes[i] + failed,
    failures: failed,
  }));
}

export function resources(
  q: URLSearchParams,
  view?: string,
  id?: string,
): ResourceOverview | ResourceList | ResourceSamples | { summary: ResourceComparison } {
  const { filters, scale, buckets, intervalSeconds, window } = range(q, id);
  const host = "cdn.openrum.dev";
  const factor = view === "overview" && q.has("country") ? scale * 0.24 : scale;
  const rows: ResourceRow[] = assets
    .map(([type, file, n, f, p, size]) => ({
      type,
      host,
      url: "https://" + host + "/assets/" + file,
      ...stats(Math.max(1, Math.round(n * factor)), Math.round(f * factor), p, size),
    }))
    .filter(
      (row) =>
        (!q.has("resourceType") || row.type === q.get("resourceType")) &&
        (!q.has("url") || row.url === q.get("url")) &&
        row.url.toLowerCase().includes(q.get("search")?.toLowerCase() ?? "") &&
        (!q.has("onlyFailed") || row.failures),
    );
  const sort = q.get("sort");
  const key =
    sort === "p95Duration"
      ? "p95"
      : sort === "p75Duration"
        ? "p75"
        : sort === "avgTransferSize"
          ? "avgTransferBytes"
          : sort === "failureRate" || sort === "failures"
            ? sort
            : "loads";
  if (!view) {
    const offset = Number(q.get("offset") ?? 0);
    const limit = Number(q.get("limit") ?? 50);
    return {
      resources: rows.sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0)).slice(offset, offset + limit),
      total: rows.length,
      offset,
      limit,
    };
  }
  function aggregate(group: ResourceRow[]) {
    const loads = group.reduce((n, r) => n + r.loads, 0),
      failures = group.reduce((n, r) => n + r.failures, 0);
    return stats(
      loads,
      failures,
      Math.max(0, ...group.map((r) => r.p95 ?? 0)),
      Math.round(group.reduce((n, r) => n + r.transferBytes, 0) / Math.max(1, loads - failures)),
    );
  }
  const summary = { ...aggregate(rows), resources: rows.length };
  if (view === "overview" && !rows.length) {
    const empty = {
      ...summary,
      failureRate: null,
      p50: null,
      p75: null,
      p95: null,
      cacheHitRate: null,
      avgTransferBytes: null,
    };
    if (q.get("view") === "comparison") return { summary: empty };
    return {
      ...window,
      intervalSeconds,
      summary: empty,
      trend: [],
      types: [],
      countries: [],
      topSlow: [],
      topFailing: [],
    };
  }
  if (view === "overview" && q.get("view") === "comparison") {
    const prior = stats(
      Math.round(summary.loads * 0.91),
      Math.round(summary.failures * 1.24),
      Math.round(summary.p95 * 1.09),
      Math.round(summary.avgTransferBytes * 0.96),
    );
    prior.cacheHits = Math.round(prior.sizedLoads * 0.702);
    prior.cacheHitRate = prior.cacheHits / Math.max(1, prior.sizedLoads);
    return { summary: prior };
  }
  const waves = buckets.map((_, i) => 1 + 0.45 * Math.cos(i * 0.43) + 0.14 * Math.sin(i * 1.44));
  const counts = distribute(summary.loads, summary.failures, waves);
  const trend = buckets.map((bucket, i) => ({
    bucket,
    ...stats(
      counts[i].loads,
      counts[i].failures,
      Math.round(summary.p95 * (0.77 + 0.22 * waves[i])),
      summary.avgTransferBytes,
    ),
    p95:
      counts[i].loads > counts[i].failures
        ? Math.round(summary.p95 * (0.77 + 0.22 * waves[i]))
        : null,
  }));
  const regions = distribute(summary.loads, summary.failures, [6, 5, 4, 3, 2, 1]).map(
    ({ loads, failures }, i) => ({
      country: countries[i],
      ...stats(
        loads,
        failures,
        Math.round(summary.p95 * (0.8 + 0.08 * i)),
        summary.avgTransferBytes,
      ),
    }),
  );
  if (view === "overview")
    return {
      ...window,
      intervalSeconds,
      summary,
      trend,
      types: Array.from(new Set(rows.map((r) => r.type)), (type) => ({
        type,
        ...aggregate(rows.filter((r) => r.type === type)),
      })),
      countries: regions,
      topSlow: [...rows].sort((a, b) => (b.p95 ?? 0) - (a.p95 ?? 0)).slice(0, 5),
      topFailing: rows
        .filter((r) => r.failures)
        .sort((a, b) => b.failures - a.failures)
        .slice(0, 5),
    };
  const row = rows[0];
  const pages = routes.slice(0, 5);
  const cells = regions.flatMap((region, index) => {
    if (q.has("country") && q.get("country") !== region.country) return [];
    return distribute(region.loads, region.failures, [5, 4, 3, 2, 1]).map(
      ({ loads, failures }, page) => ({
        region: index,
        page,
        successes: loads - failures,
        failures,
      }),
    );
  });
  const affected = pages
    .map((route, page) => {
      const group = cells.filter((cell) => cell.page === page);
      const failures = group.reduce((sum, c) => sum + c.failures, 0);
      const loads = failures + group.reduce((sum, c) => sum + c.successes, 0);
      return {
        route,
        loads,
        failures,
        p95: loads > failures ? Math.round(summary.p95 * (1.12 - page * 0.06)) : null,
      };
    })
    .filter((r) => r.loads)
    .sort((a, b) => b.loads - a.loads);
  const kind = q.get("sample");
  const available = cells.reduce(
    (sum, c) => sum + (kind === "failed" ? 0 : c.successes) + (kind === "slow" ? 0 : c.failures),
    0,
  );
  const asset = assets.findIndex(([, file]) => row?.url.endsWith("/" + file));
  const samples: ResourceSamples["samples"] = [];
  const times = trend
    .slice()
    .reverse()
    .map((t) => ({ ...t, successes: t.loads - t.failures }));
  for (let i = 0; i < Math.min(50, available); i++) {
    const success = kind === "slow" || (kind !== "failed" && cells.some((c) => c.successes));
    const field = success ? "successes" : "failures";
    const eligible = cells.filter((c) => c[field] > 0);
    const cell = eligible[i % eligible.length];
    cell[field]--;
    const bucket = times.find((t) => t[field] > 0)!;
    bucket[field]--;
    const start = Math.max(filters.from.getTime(), Date.parse(bucket.bucket));
    const end = Math.min(filters.to.getTime(), Date.parse(bucket.bucket) + intervalSeconds * 1000);
    const timestamp = new Date(
      end - 1 - Math.floor(((end - start - 1) * (i + 1)) / 51),
    ).toISOString();
    samples.push(
      resourceSample(
        asset,
        success,
        success && kind !== "slow" && i % 4 !== 0,
        i,
        filters.environment,
        timestamp,
        cell.region,
        cell.page,
      ),
    );
  }
  if (kind !== "slow") samples.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return {
    summary: row ?? null,
    intervalSeconds,
    trend,
    countries: regions.filter((r) => r.loads),
    routes: affected,
    truncated: available > 50,
    samples,
  };
}
