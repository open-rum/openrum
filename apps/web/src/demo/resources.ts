import type {
  ResourceList,
  ResourceOverview,
  ResourceRow,
  ResourceSamples,
} from "@/lib/api/resources";
import { ago, range, visitor, uuid, countries, routes } from "./storefront";

const assets: [string, string, number, number, number, number][] = [
  ["script", "checkout-d192af.js", 18374, 32, 395, 98725],
  ["image", "runner-pro-2.webp", 16742, 129, 1120, 325184],
  ["script", "ProductGallery-8f2a9c.js", 15402, 218, 625, 168302],
  ["stylesheet", "storefront.css", 23918, 7, 148, 29105],
  ["font", "Inter-latin.woff2", 22174, 2, 241, 38294],
  ["image", "summit-shell.webp", 8009, 48, 891, 210027],
  ["script", "vendor-528ebb.js", 22489, 12, 432, 185201],
  ["other", "site.webmanifest", 10234, 0, 95, 1739],
];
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

export function resources(
  q: URLSearchParams,
  view?: string,
): ResourceOverview | ResourceList | ResourceSamples {
  const { filters, scale, buckets, intervalSeconds, window } = range(q);
  const host = "cdn.openrum.dev";
  const factor = scale * (q.has("country") ? 0.24 : 1);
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
  if (!view)
    return {
      resources: rows.sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0)),
      total: rows.length,
      offset: 0,
      limit: 50,
    };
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
  const trend = buckets.map((bucket, i) => {
    const wave = 1 + 0.45 * Math.cos(i * 0.43) + 0.14 * Math.sin(i * 1.44);
    const loads = Math.round((summary.loads * wave) / buckets.length);
    return {
      bucket,
      ...stats(
        loads,
        Math.min(loads, Math.round((summary.failures * wave) / buckets.length)),
        Math.round(summary.p95 * (0.77 + 0.22 * wave)),
        summary.avgTransferBytes,
      ),
    };
  });
  const regions = countries.map((country, i) => ({
    country,
    ...stats(
      Math.round((summary.loads * (6 - i)) / 21),
      Math.round((summary.failures * (6 - i)) / 21),
      Math.round(summary.p95 * (0.8 + 0.08 * i)),
      summary.avgTransferBytes,
    ),
  }));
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
  return {
    summary: row ?? null,
    intervalSeconds,
    trend,
    countries: regions,
    routes: routes.slice(0, 6).map((route, i) => ({
      route,
      loads: Math.round((summary.loads * (6 - i)) / 21),
      failures: Math.round((summary.failures * (6 - i)) / 21),
      p95: summary.p95,
    })),
    truncated: false,
    samples: row
      ? Array.from({ length: 12 }, (_, i) => {
          const success =
            q.get("sample") !== "failed" &&
            (q.get("sample") === "slow" || i !== 3 || !row.failures);
          const cacheHit = success && i % 2 === 1 && q.get("sample") !== "slow";
          return {
            ...visitor(i, filters.environment),
            eventId: uuid(600 + i),
            timestamp: ago(i + 1, filters.to.getTime()),
            type: row.type,
            url: row.url,
            host,
            status: success ? 200 : 503,
            success,
            cacheHit,
            durationMs: cacheHit ? 9 : Math.round(summary.p95 * (1.6 - i * 0.09)),
            transferSize: cacheHit ? 0 : summary.avgTransferBytes,
            encodedBodySize: summary.avgTransferBytes,
            pageUrl: "https://shop.openrum.dev/checkout",
            route: "/checkout",
          };
        })
      : [],
  };
}
