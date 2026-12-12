import { ENDPOINTS, mockAPISamples } from "@/features/apis/mockApis";
import { ROUTES } from "@/features/performance/mockPerformance";
import { defaultAPIFilters, type APIFilters } from "@/lib/api/apis";
import { performanceMetricNames, type PerformanceMetricName } from "@/lib/api/performance";
import type { BehaviorKind } from "@/lib/api/analytics";
import type { SessionTimelineEvent } from "@/lib/api/sessions";
import { ago, project, routes, visitor } from "./storefront";

export const assets: [string, string, number, number, number, number][] = [
  ["script", "checkout-d192af.js", 18374, 32, 395, 98725],
  ["image", "runner-pro-2.webp", 16742, 129, 1120, 325184],
  ["script", "ProductGallery-8f2a9c.js", 15402, 218, 625, 168302],
  ["stylesheet", "storefront.css", 23918, 7, 148, 29105],
  ["font", "Inter-latin.woff2", 22174, 2, 241, 38294],
  ["image", "summit-shell.webp", 8009, 48, 891, 210027],
  ["script", "vendor-528ebb.js", 22489, 12, 432, 185201],
  ["other", "site.webmanifest", 10234, 0, 95, 1739],
];
export const catalog = [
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

// One session per sampled event. Its UUID identifies the fixture family, variant,
// environment and row, so a native link works in a fresh tab without a cache.
// The final 12 hex digits preserve the sample time across reloads.
export function identity(
  family: number,
  variant: number,
  i: number,
  environment: string | undefined,
  timestamp: string,
) {
  const serial = family * 100000 + variant * 100 + i;
  const seed = String(serial).padStart(6, "0");
  const suffix = Date.parse(timestamp).toString(16).padStart(12, "0");
  const key = `${seed}0${environment === "staging" ? 1 : 0}-b118-4904-8021-${suffix}`;
  return {
    ...visitor(i, environment),
    sessionId: key,
    eventId: key.replace("-b118-", "-b119-"),
    timestamp,
  };
}

export function apiSamples(filters: APIFilters, user: string) {
  const variant = ENDPOINTS.findIndex((e) => e.method === filters.method && e.url === filters.url);
  const { samples } = mockAPISamples(filters, "");
  const rows = samples.map((s, i) => ({
    ...s,
    ...identity(1, variant, i, filters.environment, s.timestamp),
    userId: s.userId,
    visitorId: s.anonymousUserId,
    url: s.url.replace("shop.example.com", "shop.openrum.dev"),
    pageUrl: s.pageUrl.replace("shop.example.com", "shop.openrum.dev"),
  }));
  return {
    samples: user
      ? rows.filter((s) => s.anonymousUserId?.startsWith(user) || s.userId?.startsWith(user))
      : rows,
    truncated: false,
  };
}

export function resourceSample(
  asset: number,
  success: boolean,
  cacheHit: boolean,
  i: number,
  environment: string | undefined,
  timestamp: string,
) {
  const [type, file, , , p95, size] = assets[asset];
  const host = "cdn.openrum.dev";
  return {
    ...identity(2, asset * 3 + (!success ? 2 : cacheHit ? 1 : 0), i, environment, timestamp),
    type,
    url: "https://" + host + "/assets/" + file,
    host,
    status: success ? 200 : 503,
    success,
    cacheHit,
    durationMs: cacheHit ? 9 : Math.round(p95 * (1.6 - i * 0.09)),
    transferSize: cacheHit ? 0 : size,
    encodedBodySize: size,
    pageUrl: "https://shop.openrum.dev/checkout",
    route: "/checkout",
  };
}

export function behaviorSample(
  name: string,
  i: number,
  environment: string | undefined,
  timestamp: string,
) {
  const variant = catalog.indexOf(name);
  const v = identity(3, variant, i, environment, timestamp);
  const kind: BehaviorKind =
    name === "click" || name === "navigation" || name === "page_view" ? name : "custom";
  return {
    ...v,
    device: v.deviceType,
    kind,
    name,
    route: "/checkout",
    attributes: { category: "running", sku: "RUN-PRO-2" },
    breadcrumbs: ["/", "/cart", "/checkout"],
  };
}

// Overview and Performance expose overlapping route catalogs.
export const vitalRoutes = [
  ...ROUTES,
  ...routes
    .filter((route) => !ROUTES.some((r) => r.route === route))
    .map((route) => ({
      route,
      p75: { lcp: 2880, inp: 215, cls: 0.14, fcp: 1740, ttfb: 690 },
      sampleQuery: "",
    })),
];

export function vitalSample(
  route: string,
  metric: PerformanceMetricName,
  i: number,
  environment: string | undefined,
  timestamp: string,
) {
  const index = vitalRoutes.findIndex((r) => r.route === route);
  const spec = vitalRoutes[index];
  const variant = index * performanceMetricNames.length + performanceMetricNames.indexOf(metric);
  const p75 = spec.p75[metric.toLowerCase() as keyof typeof spec.p75];
  const value = Number((p75 * (2.1 - i * 0.04)).toFixed(metric === "CLS" ? 3 : 0));
  const path = route
    .replace(":id", String(1042 + i * 17))
    .replace(":slug", i % 2 ? "running-gear" : "autumn-essentials");
  return {
    ...identity(4, variant, i, environment, timestamp),
    value,
    route,
    metric,
    pageUrl: "https://shop.openrum.dev" + path + (spec.sampleQuery ?? ""),
  };
}

export function decodeIdentity(id: string) {
  if (!/^[1-6]\d{5}0[01]-b11[89]-4904-8021-[a-f0-9]{12}$/.test(id)) return;
  return {
    family: Number(id[0]),
    variant: Number(id.slice(1, 4)),
    i: Number(id.slice(4, 6)),
    environment: id[7] === "1" ? "staging" : "production",
    timestamp: ago(0, parseInt(id.slice(-12), 16)),
  };
}

export function sessionSample(id: string) {
  const decoded = decodeIdentity(id);
  if (!decoded || decoded.family > 4) return;
  const { family, variant, i, environment, timestamp } = decoded;
  type Step = Partial<SessionTimelineEvent> & Pick<SessionTimelineEvent, "kind" | "title">;
  function pair<T extends { eventId: string; timestamp: string; route?: string; pageUrl?: string }>(
    client: T,
    step: Step,
  ) {
    const { eventId, timestamp, route, pageUrl } = client;
    return { client, i, step: { eventId, timestamp, route, pageUrl, ...step } };
  }
  if (family === 1 && ENDPOINTS[variant] && i < 40) {
    const { method, url } = ENDPOINTS[variant];
    const filters = defaultAPIFilters(
      project.id,
      new URLSearchParams({ method, url, environment }),
    );
    const s = apiSamples(filters, "").samples[i];
    return pair(
      {
        ...s,
        timestamp,
        sessionId: id,
        eventId: id.replace("-b118-", "-b119-"),
      },
      {
        kind: "api",
        title: s.method + " " + new URL(s.url).pathname,
        apiMethod: s.method,
        apiUrl: s.url,
        apiStatus: s.status,
        apiFailure: s.failure,
        durationMs: s.durationMs,
        transferSize: s.transferSize,
        traceId: s.traceId,
      },
    );
  }
  if (family === 2 && assets[Math.floor(variant / 3)] && i < 12) {
    const s = resourceSample(
      Math.floor(variant / 3),
      variant % 3 !== 2,
      variant % 3 === 1,
      i,
      environment,
      timestamp,
    );
    return pair(s, {
      kind: "resource",
      title: s.url.split("/").at(-1)!,
      resourceType: s.type,
      resourceUrl: s.url,
      resourceStatus: s.status,
      resourceSuccess: s.success,
      resourceCacheHit: s.cacheHit,
      durationMs: s.durationMs,
      transferSize: s.transferSize,
    });
  }
  if (family === 3 && catalog[variant] && i < 12) {
    const s = behaviorSample(catalog[variant], i, environment, timestamp);
    return pair(s, { kind: s.kind, title: s.name, attributes: s.attributes });
  }
  const route = vitalRoutes[Math.floor(variant / performanceMetricNames.length)];
  if (family === 4 && route && i < 25) {
    const s = vitalSample(
      route.route,
      performanceMetricNames[variant % performanceMetricNames.length],
      i,
      environment,
      timestamp,
    );
    return pair(s, {
      kind: "web_vital",
      title: s.metric,
      metricName: s.metric,
      metricValue: s.value,
    });
  }
}
