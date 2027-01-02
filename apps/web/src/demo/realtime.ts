import type {
  RealtimeFeed,
  RealtimeFeedItem,
  RealtimeGeoPoint,
  RealtimeLocationDetail,
  RealtimeSummary,
} from "@/lib/api/realtime";
import { sessions as demoSessions } from "./activity";
import {
  harmonyFailures,
  flutterFailures,
  demoPlatformKind,
  MOBILE_DEMO_SPECS,
  profile,
} from "./storefront";

interface DemoCitySeed {
  country: string;
  city: string;
  lat: number;
  lon: number;
  weight: number;
  errorBias: number;
}

const DEMO_CITIES: DemoCitySeed[] = [
  { country: "CN", city: "Shanghai", lat: 31.23, lon: 121.47, weight: 38, errorBias: 2 },
  { country: "CN", city: "Beijing", lat: 39.9, lon: 116.4, weight: 31, errorBias: 0 },
  { country: "CN", city: "Shenzhen", lat: 22.54, lon: 114.06, weight: 26, errorBias: 1 },
  { country: "CN", city: "Hangzhou", lat: 30.27, lon: 120.15, weight: 19, errorBias: 0 },
  { country: "JP", city: "Tokyo", lat: 35.68, lon: 139.69, weight: 28, errorBias: 0 },
  { country: "SG", city: "Singapore", lat: 1.35, lon: 103.82, weight: 21, errorBias: 0 },
  { country: "US", city: "San Francisco", lat: 37.77, lon: -122.42, weight: 34, errorBias: 1 },
  { country: "US", city: "New York", lat: 40.71, lon: -74.01, weight: 29, errorBias: 0 },
  { country: "US", city: "Seattle", lat: 47.61, lon: -122.33, weight: 16, errorBias: 0 },
  { country: "GB", city: "London", lat: 51.51, lon: -0.13, weight: 24, errorBias: 0 },
  { country: "DE", city: "Frankfurt", lat: 50.11, lon: 8.68, weight: 22, errorBias: 1 },
  { country: "FR", city: "Paris", lat: 48.86, lon: 2.35, weight: 14, errorBias: 0 },
  { country: "NL", city: "Amsterdam", lat: 52.37, lon: 4.9, weight: 12, errorBias: 0 },
  { country: "AU", city: "Sydney", lat: -33.87, lon: 151.21, weight: 15, errorBias: 0 },
  { country: "IN", city: "Bengaluru", lat: 12.97, lon: 77.59, weight: 18, errorBias: 0 },
  { country: "BR", city: "Sao Paulo", lat: -23.55, lon: -46.63, weight: 11, errorBias: 0 },
  { country: "CA", city: "Toronto", lat: 43.65, lon: -79.38, weight: 13, errorBias: 0 },
  { country: "KR", city: "Seoul", lat: 37.57, lon: 126.98, weight: 17, errorBias: 0 },
];

const DEMO_ROUTES = [
  "/checkout",
  "/products/:slug",
  "/",
  "/cart",
  "/orders/:id",
  "/search",
  "/account/billing",
];

const DEMO_REFERRERS = ["google.com", "github.com", "x.com", "news.ycombinator.com", "openrum.dev"];
const DEMO_BROWSERS = ["Chrome", "Safari", "Firefox", "Edge"];
const DEMO_OS = ["macOS", "Windows", "iOS", "Android"];
const DEMO_CUSTOM_NAMES = ["purchase", "checkout_started", "coupon_applied", "plan_upgraded"];
const DEMO_PURCHASE_AMOUNTS = [9.99, 29.0, 49.99, 79.99, 149.0];
const DEMO_ERRORS = [
  { type: "TypeError", message: "Cannot read properties of undefined (reading 'currency')" },
  { type: "ChunkLoadError", message: "Loading chunk 418 failed after 3 retries" },
  { type: "NetworkError", message: "POST /api/payments/confirm timed out after 8000ms" },
];
const DEMO_IOS_ERRORS = [
  {
    type: "NSInvalidArgumentException",
    message: "-[CheckoutSheetViewModel confirmOrder]: nil currency code",
  },
  { type: "EXC_BAD_ACCESS", message: "KERN_INVALID_ADDRESS in ProductGalleryLoader.decodeImage()" },
  { type: "URLError", message: "POST /api/payments/confirm timed out (-1001)" },
];
const DEMO_ANDROID_ERRORS = [
  {
    type: "NullPointerException",
    message: "Attempt to invoke virtual method 'getCurrency()' on a null object reference",
  },
  {
    type: "IllegalStateException",
    message: "Fragment ProductDetailFragment not attached to a context",
  },
  {
    type: "SocketTimeoutException",
    message: "POST /api/payments/confirm failed to respond after 8000ms",
  },
];
const DEMO_RN_ERRORS = [
  {
    type: "TypeError",
    message: "Cannot read property 'currency' of undefined (index.android.bundle:1:45210)",
  },
  {
    type: "Invariant Violation",
    message: "Text strings must be rendered within a <Text> component",
  },
  {
    type: "TypeError",
    message: "Network request failed (POST /api/payments/confirm)",
  },
];
const DEMO_WXMP_ERRORS = [
  {
    type: "TypeError",
    message: "Cannot read property 'total' of undefined (https://usr/app-service.js:1:45210)",
  },
  {
    type: "PageNotFoundError",
    message: "Mini Program page not found: pages/legacy/promo",
  },
  {
    type: "Error",
    message: "request:fail timeout (POST /api/v1/orders)",
  },
];

function seededWave(seed: number, step: number): number {
  const x = Math.sin(seed * 12.9898 + step * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function buildDemoPoints(projectId: string, q: URLSearchParams, tick: number): RealtimeGeoPoint[] {
  const { volume, errors } = profile(projectId);
  const countryFilter = q.get("country")?.toUpperCase() || "";
  const referrerFilter = q.get("referrer")?.trim() || "";
  const envScale = q.get("environment") === "staging" ? 0.25 : 1;
  const refIdx = referrerFilter ? DEMO_REFERRERS.indexOf(referrerFilter) : -1;
  const refScale = referrerFilter ? (refIdx >= 0 ? 0.34 - refIdx * 0.045 : 0.22) : 1;

  return DEMO_CITIES.filter((c, idx) => {
    if (countryFilter && c.country !== countryFilter) return false;
    if (referrerFilter && refIdx >= 0 && (idx + refIdx) % 3 === 0) return false;
    return true;
  })
    .map((city, idx) => {
      const jitter = 0.85 + seededWave(idx + 3 + Math.max(0, refIdx), tick) * 0.35;
      const sessions = Math.max(1, Math.round(city.weight * volume * envScale * refScale * jitter));
      const errorPulse =
        city.errorBias > 0 && seededWave(idx + 17, tick) > 0.35
          ? Math.max(1, Math.round(city.errorBias * errors))
          : 0;
      return {
        id: `${city.country}:${city.city}:${city.lat.toFixed(2)}:${city.lon.toFixed(2)}`,
        country: city.country,
        city: city.city,
        latitude: city.lat,
        longitude: city.lon,
        sessions,
        recentErrors: errorPulse,
        approximate: false,
        locations: [
          {
            country: city.country,
            city: city.city,
            latitude: city.lat,
            longitude: city.lon,
            approximate: false,
          },
        ],
      };
    })
    .sort((a, b) => b.sessions - a.sessions);
}

let cachedSessionKey = "";
let cachedSessionIds: string[] = [];

function getValidDemoSessionIds(projectId: string, q: URLSearchParams, nowMs: number): string[] {
  const minuteBucket = Math.floor(nowMs / 60_000);
  const env = q.get("environment") || "";
  const key = `${projectId}|${env}|${minuteBucket}`;
  if (key === cachedSessionKey && cachedSessionIds.length > 0) {
    return cachedSessionIds;
  }
  const params = new URLSearchParams({
    from: new Date(nowMs - 24 * 3_600_000).toISOString(),
    to: new Date(nowMs).toISOString(),
  });
  if (env) params.set("environment", env);
  const list = demoSessions(params, projectId).sessions.map((item) => item.sessionId);
  cachedSessionKey = key;
  cachedSessionIds = list;
  return list;
}

function buildDemoFeedItems(
  projectId: string,
  q: URLSearchParams,
  count: number,
  nowMs: number,
  forcedCountry?: string,
  forcedCity?: string,
): RealtimeFeedItem[] {
  const allowedTypes = (q.get("eventTypes") || "page_view,error,custom")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const env = q.get("environment") || "production";
  const countryFilter = forcedCountry || q.get("country")?.toUpperCase() || "";
  const referrerFilter = q.get("referrer")?.trim() || "";
  const cities = DEMO_CITIES.filter(
    (c) =>
      (!countryFilter || c.country === countryFilter) && (!forcedCity || c.city === forcedCity),
  );
  const pool = cities.length > 0 ? cities : DEMO_CITIES;
  const validSessionIds = getValidDemoSessionIds(projectId, q, nowMs);

  const kind = demoPlatformKind(projectId);
  const mobileSpec = kind === "web" ? null : MOBILE_DEMO_SPECS[kind];
  const activeRoutes = mobileSpec ? mobileSpec.routes : DEMO_ROUTES;
  const activeErrors =
    kind === "flutter"
      ? flutterFailures
      : kind === "harmonyos"
        ? harmonyFailures
        : kind === "ios"
          ? DEMO_IOS_ERRORS
          : kind === "android"
            ? DEMO_ANDROID_ERRORS
            : kind === "react-native"
              ? DEMO_RN_ERRORS
              : kind === "wechat-miniprogram"
                ? DEMO_WXMP_ERRORS
                : DEMO_ERRORS;

  const items: RealtimeFeedItem[] = [];
  // Advance one new event every ~1.8s so the pop-in feed streams continuously in demo mode.
  const latestSeq = Math.floor(nowMs / 1800);
  for (let i = 0; i < count; i++) {
    const seq = latestSeq - i;
    const w = seededWave(seq, 13);
    const city = pool[Math.floor(w * pool.length) % pool.length];
    const typePick =
      w > 0.84 && allowedTypes.includes("error")
        ? "error"
        : w > 0.62 && allowedTypes.includes("custom")
          ? "custom"
          : allowedTypes[Math.floor(w * allowedTypes.length) % allowedTypes.length] || "page_view";
    const route = activeRoutes[Math.abs(seq) % activeRoutes.length];
    const ref = mobileSpec
      ? ""
      : referrerFilter || DEMO_REFERRERS[Math.abs(seq + 2) % DEMO_REFERRERS.length];
    const errObj = activeErrors[Math.abs(seq) % activeErrors.length];
    const ts = new Date(seq * 1800).toISOString();

    const customName =
      typePick === "custom"
        ? DEMO_CUSTOM_NAMES[Math.abs(seq) % DEMO_CUSTOM_NAMES.length]
        : undefined;
    const purchaseAmount =
      customName === "purchase"
        ? DEMO_PURCHASE_AMOUNTS[Math.abs(seq) % DEMO_PURCHASE_AMOUNTS.length]
        : undefined;
    const sessionId =
      validSessionIds.length > 0
        ? validSessionIds[Math.abs(seq) % validSessionIds.length]
        : "00000000-0000-4000-8000-000000000101";

    items.push({
      id: `demo-rt-${seq}`,
      timestamp: ts,
      eventType: typePick,
      environment: env,
      sessionId,
      country: city.country,
      city: city.city,
      route,
      pageUrl: mobileSpec
        ? route.startsWith("/")
          ? `app://${kind === "wechat-miniprogram" ? "wx8f3a19c204b7e610" : "com.acme.shop"}${route}`
          : `app://${route}`
        : `https://shop.openrum.dev${route}`,
      referrer: ref,
      browser: mobileSpec ? "" : DEMO_BROWSERS[Math.abs(seq) % DEMO_BROWSERS.length],
      os:
        kind === "flutter"
          ? ["iOS", "Android", "HarmonyOS"][Math.abs(seq) % 3]
          : kind === "react-native"
            ? Math.abs(seq) % 2 === 0
              ? "iOS"
              : "Android"
            : kind === "wechat-miniprogram"
              ? (["iOS", "Android", "HarmonyOS", "macOS"] as const)[Math.abs(seq) % 4]
              : mobileSpec
                ? mobileSpec.os
                : DEMO_OS[Math.abs(seq + 1) % DEMO_OS.length],
      deviceType: mobileSpec
        ? Math.abs(seq) % 5 === 0
          ? "tablet"
          : "mobile"
        : Math.abs(seq) % 3 === 0
          ? "mobile"
          : "desktop",
      errorType: typePick === "error" ? errObj.type : undefined,
      errorMessage: typePick === "error" ? errObj.message : undefined,
      customName,
      amount: purchaseAmount,
      apiMethod: typePick === "api" ? "POST" : undefined,
      apiStatus: typePick === "api" ? (w > 0.7 ? 502 : 200) : undefined,
      logLevel: typePick === "log" ? (w > 0.7 ? "warn" : "info") : undefined,
      logMessage: typePick === "log" ? `Rendered ${route} in 118ms` : undefined,
    });
  }
  return items;
}

export function realtimeDemo(
  detail: string | undefined,
  q: URLSearchParams,
  projectId: string,
): unknown {
  const nowMs = Date.now();
  const to = new Date(nowMs).toISOString();
  const from = new Date(nowMs - 30 * 60_000).toISOString();
  const tick = Math.floor(nowMs / 10_000);

  if (detail === "feed") {
    const limit = Math.min(60, Math.max(10, Number(q.get("limit")) || 40));
    const feed: RealtimeFeed = {
      from,
      to,
      items: buildDemoFeedItems(projectId, q, limit, nowMs),
    };
    return feed;
  }

  if (detail === "location") {
    const targetCountry = (q.get("targetCountry") || "CN").toUpperCase();
    const targetCity = q.get("targetCity") || undefined;
    const approximate = q.get("approximate") === "true";
    const points = buildDemoPoints(projectId, q, tick);
    const matched = points.find(
      (p) => p.country === targetCountry && (!targetCity || p.city === targetCity),
    );
    const active = matched?.sessions ?? 18;
    const kind = demoPlatformKind(projectId);
    const activeRoutes = kind === "web" ? DEMO_ROUTES : MOBILE_DEMO_SPECS[kind].routes;
    const location: RealtimeLocationDetail = {
      from,
      to,
      country: targetCountry,
      city: approximate ? undefined : (targetCity ?? matched?.city),
      approximate,
      activeSessions: active,
      onlineSessions: Math.max(1, Math.round(active * 0.42)),
      recentErrors: matched?.recentErrors ?? 0,
      topPages: activeRoutes.slice(0, 4).map((label, idx) => ({
        label,
        sessions: Math.max(1, Math.round(active * (0.42 - idx * 0.09))),
        count: Math.max(2, Math.round(active * (0.68 - idx * 0.12))),
      })),
      topSources: DEMO_REFERRERS.slice(0, 4).map((label, idx) => ({
        label,
        sessions: Math.max(1, Math.round(active * (0.35 - idx * 0.07))),
        count: Math.max(1, Math.round(active * (0.45 - idx * 0.08))),
      })),
      recentEvents: buildDemoFeedItems(
        projectId,
        q,
        8,
        nowMs,
        targetCountry,
        approximate ? undefined : targetCity,
      ),
    };
    return location;
  }

  const points = buildDemoPoints(projectId, q, tick);
  const activeSessions = points.reduce((sum, p) => sum + p.sessions, 0);
  const onlineSessions = Math.max(
    1,
    Math.round(activeSessions * (0.34 + seededWave(7, tick) * 0.08)),
  );
  const recentErrors = points.reduce((sum, p) => sum + p.recentErrors, 0);
  const revenue = Math.round(activeSessions * 3.85 + seededWave(19, tick) * 180);

  const endMinute = Math.floor(nowMs / 60_000) * 60_000;
  const histogram = Array.from({ length: 30 }, (_, idx) => {
    const minuteMs = endMinute - (29 - idx) * 60_000;
    const factor = 0.65 + seededWave(idx + 11, Math.floor(minuteMs / 60_000)) * 0.7;
    const sessions = Math.max(1, Math.round((activeSessions / 14) * factor));
    const pageViews = Math.round(sessions * 2.4);
    const errors =
      idx >= 26 && recentErrors > 0 && idx % 2 === 0
        ? Math.max(1, Math.round(recentErrors / 2))
        : 0;
    return {
      bucket: new Date(minuteMs).toISOString(),
      sessions,
      pageViews,
      errors,
    };
  });

  const kind = demoPlatformKind(projectId);
  const activeRoutes = kind === "web" ? DEMO_ROUTES : MOBILE_DEMO_SPECS[kind].routes;
  const activeReferrer = q.get("referrer")?.trim() || "";
  const summary: RealtimeSummary = {
    from,
    to,
    intervalSeconds: 60,
    onlineSessions,
    activeSessions,
    recentErrors,
    revenue,
    revenueCurrency: "USD",
    exactCityMode: true,
    histogram,
    points,
    topPages: activeRoutes.map((label, idx) => ({
      label,
      sessions: Math.max(1, Math.round(activeSessions * (0.34 - idx * 0.042))),
      count: Math.max(2, Math.round(activeSessions * (0.62 - idx * 0.07))),
    })),
    topSources: (activeReferrer
      ? [activeReferrer, ...DEMO_REFERRERS.filter((r) => r !== activeReferrer)]
      : DEMO_REFERRERS
    ).map((label, idx) => ({
      label,
      sessions:
        activeReferrer && label === activeReferrer
          ? activeSessions
          : Math.max(1, Math.round(activeSessions * (0.28 - idx * 0.045))),
      count:
        activeReferrer && label === activeReferrer
          ? Math.round(activeSessions * 1.4)
          : Math.max(1, Math.round(activeSessions * (0.4 - idx * 0.06))),
    })),
    filterOptions: {
      environments: ["production", "staging"],
      countries: [...new Set(DEMO_CITIES.map((c) => c.country))],
      referrers: DEMO_REFERRERS,
    },
  };
  return summary;
}
