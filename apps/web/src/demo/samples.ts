import { kindOf, eventNames, sampleAt, type EventKey, type Sample } from "./eventReport";
import { apiFixture, ENDPOINTS, mockAPISamples } from "@/features/apis/mockApis";
import { ROUTES } from "@/features/performance/mockPerformance";
import { type APIFilters } from "@/lib/api/apis";
import { performanceMetricNames, type PerformanceMetricName } from "@/lib/api/performance";
import type { BehaviorKind } from "@/lib/api/analytics";
import type { SessionTimelineEvent } from "@/lib/api/sessions";
import { ago, countries, project, routes, visitor } from "./storefront";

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
  "signup_completed",
  "subscription_started",
  "ad_clicked",
  "payment_failed",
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
  slot = 0,
) {
  const serial = family * 100000 + variant * 100 + i;
  const seed = String(serial).padStart(6, "0");
  const suffix = Date.parse(timestamp).toString(16).padStart(12, "0");
  const key = `${seed}${slot.toString(16)}${environment === "staging" ? 1 : 0}-b118-4904-8021-${suffix}`;
  return {
    ...visitor(i, environment),
    sessionId: key,
    eventId: key.replace("-b118-", "-b119-"),
    timestamp,
  };
}

export function apiSamples(
  filters: APIFilters,
  user: string,
  kind: string,
  threshold: number,
  volume: number,
) {
  const variant = ENDPOINTS.findIndex((e) => e.method === filters.method && e.url === filters.url);
  const { samples, truncated } = mockAPISamples(filters, user, kind, threshold, volume);
  return {
    truncated,
    samples: samples.map((s) => {
      const [slot, i] = s.eventId.split("-").map(Number);
      const { sessionId, eventId } = identity(
        1,
        variant,
        i,
        filters.environment,
        s.timestamp,
        slot,
      );
      return { ...s, sessionId, eventId, visitorId: s.anonymousUserId };
    }),
  };
}

export function resourceSample(
  asset: number,
  success: boolean,
  cacheHit: boolean,
  i: number,
  environment: string | undefined,
  timestamp: string,
  region: number,
  page: number,
) {
  const [type, file, , , p95, size] = assets[asset];
  const host = "cdn.openrum.dev";
  return {
    // Store the region in the hundreds digit and the page in the slot for session links.
    ...identity(
      2,
      region * 100 + asset * 3 + (!success ? 2 : cacheHit ? 1 : 0),
      i,
      environment,
      timestamp,
      page,
    ),
    country: countries[region],
    type,
    url: "https://" + host + "/assets/" + file,
    host,
    status: success ? 200 : 503,
    success,
    cacheHit,
    durationMs: cacheHit ? 9 : Math.round(p95 * (1.6 - i * 0.021)),
    transferSize: cacheHit ? 0 : size,
    encodedBodySize: size,
    pageUrl: "https://shop.openrum.dev" + routes[page].replace(":slug", "runner-pro-2"),
    route: routes[page],
  };
}

// Derive the category from the sample index so session links reconstruct the same attributes.
export const categories = ["running", "outdoor", "training"];
const skus = ["RUN-PRO-2", "TRAIL-18", "CORE-4"];
export function reportSample(name: EventKey, e: Sample) {
  const environment = e.user % 10 === 0 ? "staging" : "production";
  const i = e.user % 100;
  const { userId, visitorId } = visitor(e.user, environment);
  const timestamp = new Date(e.timestamp).toISOString();
  const key = identity(3, 100 + Object.keys(eventNames).indexOf(name), i, environment, timestamp);
  return {
    ...key,
    breadcrumbs: ["/", "/cart", "/checkout"],
    userId,
    visitorId,
    deviceType: e.attributes.device.toLowerCase(),
    os: e.attributes.os,
    release: e.attributes.release,
    kind: kindOf(name),
    name,
    device: e.attributes.device,
    browser: e.attributes.browser,
    country: e.attributes.country,
    route:
      e.attributes.route ??
      (name === "signup_completed" ? "/signup" : name === "ad_clicked" ? "/" : "/checkout"),
    attributes: {
      ...e.attributes,
      ...Object.fromEntries(Object.entries(e.measurements).map(([k, v]) => [k, String(v)])),
    },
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
    attributes: { category: categories[i % categories.length], sku: skus[i % categories.length] },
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
  if (!/^[1-6]\d{5}[0-9a-f][01]-b11[89]-4904-8021-[a-f0-9]{12}$/.test(id)) return;
  return {
    family: Number(id[0]),
    slot: parseInt(id[6], 16),
    variant: Number(id.slice(1, 4)),
    i: Number(id.slice(4, 6)),
    environment: id[7] === "1" ? "staging" : "production",
    timestamp: ago(0, parseInt(id.slice(-12), 16)),
  };
}

export function sessionSample(id: string, projectId = project.id) {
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
  if (family === 1 && ENDPOINTS[variant] && decoded.slot < 6) {
    const s = apiFixture(ENDPOINTS[variant], decoded.slot, i, environment, timestamp, projectId);
    return pair(
      {
        ...s,
        visitorId: s.anonymousUserId,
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
  if (family === 2) {
    const region = Math.floor(variant / 100);
    const asset = Math.floor((variant % 100) / 3);
    const state = (variant % 100) % 3;
    if (!countries[region] || !assets[asset] || i >= 50 || decoded.slot >= 5) return;
    const s = resourceSample(
      asset,
      state !== 2,
      state === 1,
      i,
      environment,
      timestamp,
      region,
      decoded.slot,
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
  if (family === 3 && variant >= 100 && variant < 100 + Object.keys(eventNames).length) {
    const name = Object.keys(eventNames)[variant - 100] as EventKey;
    const sample = sampleAt(name, Date.parse(timestamp));
    if (sample) {
      const s = reportSample(name, sample);
      return pair(s, { kind: s.kind, title: s.name, attributes: s.attributes });
    }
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
