import type { MobileDemoPlatform } from "./storefront";
import { performanceRating } from "@/features/performance/score";
import { tr } from "@/i18n";
import { decodeIdentity, identity, sessionSample } from "./samples";
import { demoReplaySummary, demoTimelineHasReplay } from "./replay";
import type { LogEntry, LogPage } from "@/lib/api/logs";
import type {
  SessionsResponse,
  SessionSummary,
  SessionTimeline,
  SessionTimelineEvent,
} from "@/lib/api/sessions";
import { mockIssueEvents, ISSUE_SEEDS, mockSessionTimeline } from "@/features/issues/mockIssues";
import {
  defaultIssueFilters,
  type IssueDetailResponse,
  type IssueFilters,
  type IssueOverviewResponse,
  type IssuesResponse,
  type EventDetail,
} from "@/lib/api/issues";
import { queryTerms } from "@/lib/search/query";
import { parseTerm } from "@/lib/search/terms";
import {
  examples,
  profile,
  project,
  ago,
  matches,
  range,
  routes,
  visitor,
  demoPlatformKind,
  MOBILE_DEMO_SPECS,
  mapNativeRoute,
  clientRow,
  clientAttributeOptions,
} from "./storefront";

const messages = [
  ["error", "checkout", "Promotion rejected · discountAmount missing"],
  ["info", "payments", "Payment intent confirmed"],
  ["warn", "inventory", "Reservation delayed, retrying in 500 ms"],
  ["info", "catalog", "Runner Pro 2 added to cart"],
  ["debug", "search", "Facet cache hit"],
  ["info", "checkout", "Shipping estimate calculated"],
  ["warn", "cdn", "Product gallery loaded from fallback origin"],
  ["info", "orders", "Order receipt queued"],
  ["info", "cart", "Cart restored from local storage"],
  ["error", "payments", "Payment confirmation timed out"],
  ["info", "catalog", "Recommendations refreshed"],
] as const;

function log(i: number, end: number, environment?: string): LogEntry {
  const [level, logger, message] = messages[i % messages.length];
  const client = identity(6, 0, i, environment, ago(0, end)),
    route = routes[i % routes.length];
  return {
    ...client,
    anonymousUserId: client.visitorId,
    level,
    logger,
    message,
    route,
    pageUrl: "https://shop.openrum.dev" + route,
    traceId: (0xbaa411c + i).toString(16).padStart(32, "0"),
    spanId: (0xaa129 + i).toString(16).padStart(16, "0"),
    sampleRate: 1,
    attributes: {
      sku: i % 2 ? "SHELL-04" : "RUN-PRO-2",
      cart_id: "cart_" + (90345 + i),
      currency: "USD",
      region: i % 3 ? "us-east-1" : "ap-east-1",
      duration_ms: String(75 + i * 9),
    },
  };
}

// The issue endpoint has a time window, but the event endpoint only receives an ID.
// Preserve the seed, sample index and original window end so both rebuild the same row.
export function issueEvents(filters: IssueFilters, fingerprint: string) {
  const variant = ISSUE_SEEDS.findIndex((seed) => seed.fingerprint === fingerprint);
  if (variant < 0) return [];
  const kind = demoPlatformKind(filters.projectId);
  const hasReplay = kind === "web";
  return mockIssueEvents(filters, fingerprint).events.map((event, i) => {
    const { sessionId, eventId } = identity(
      5,
      variant,
      i,
      filters.environment,
      filters.to.toISOString(),
      profile(filters.projectId).slot,
    );
    const base: EventDetail = {
      ...event,
      sessionId,
      eventId,
      ...(hasReplay ? { hasReplay: true } : {}),
    };
    if (kind === "web") return base;
    return adaptMobileIssueEvent(base, kind, variant + i);
  });
}

const CROSS_PLATFORM_DEVICES = [
  {
    os: "iOS",
    osVersion: "18.3",
    manufacturer: "Apple",
    model: "iPhone 16 Pro",
    screen: "1206x2622",
    dist: "ios-240",
  },
  {
    os: "Android",
    osVersion: "15",
    manufacturer: "Google",
    model: "Pixel 9 Pro",
    screen: "1280x2856",
    apiLevel: "35",
    dist: "android-240",
  },
  {
    os: "iOS",
    osVersion: "17.6",
    manufacturer: "Apple",
    model: "iPhone 15 Pro Max",
    screen: "1290x2796",
    dist: "ios-240",
  },
  {
    os: "Android",
    osVersion: "14",
    manufacturer: "Samsung",
    model: "Galaxy S24 Ultra",
    screen: "1440x3120",
    apiLevel: "34",
    dist: "android-240",
  },
  {
    os: "Android",
    osVersion: "14",
    manufacturer: "Xiaomi",
    model: "Xiaomi 14",
    screen: "1200x2670",
    apiLevel: "34",
    dist: "android-240",
  },
] as const;

const NETWORK_TYPES = ["wifi", "5g", "4g", "wifi"] as const;

function adaptMobileIssueEvent(
  event: EventDetail,
  kind: MobileDemoPlatform,
  seed: number,
): EventDetail {
  const spec = MOBILE_DEMO_SPECS[kind];
  const release = spec.releases[seed % spec.releases.length] ?? spec.releases[0];
  const route = mapNativeRoute(event.route, kind) ?? spec.routes[seed % spec.routes.length];
  const appHost = kind === "wechat-miniprogram" ? "wx8f3a19c204b7e610" : "com.acme.shop";
  const pageUrl = route.startsWith("/") ? `app://${appHost}${route}` : `app://${appHost}/${route}`;
  const network = NETWORK_TYPES[seed % NETWORK_TYPES.length];

  if (kind === "wechat-miniprogram") {
    const wxDevices = [
      {
        manufacturer: "Apple",
        model: "iPhone 16 Pro",
        os: "iOS",
        osVersion: "18.3",
        screen: "393x852",
        deviceType: "mobile",
      },
      {
        manufacturer: "HUAWEI",
        model: "ALN-AL00",
        os: "HarmonyOS",
        osVersion: "4.2",
        screen: "412x915",
        deviceType: "mobile",
      },
      {
        manufacturer: "Xiaomi",
        model: "24031PN0DC",
        os: "Android",
        osVersion: "14",
        screen: "400x890",
        deviceType: "mobile",
      },
      {
        manufacturer: "Apple",
        model: "MacBook Pro",
        os: "macOS",
        osVersion: "15.2",
        screen: "1440x900",
        deviceType: "desktop",
      },
    ] as const;
    const picked = wxDevices[seed % wxDevices.length];
    const bundleUrl = route.startsWith("/subpkg/")
      ? "https://usr/subpkg/checkout/app-service.js"
      : "https://usr/app-service.js";
    return {
      ...event,
      browser: undefined,
      browserVersion: undefined,
      os: picked.os,
      osVersion: picked.osVersion,
      deviceType: picked.deviceType,
      release,
      dist: undefined,
      route,
      pageUrl,
      originalStack: event.originalStack
        ? event.originalStack.replace(/https?:\/\/[^\s)]+\.js/g, bundleUrl)
        : event.originalStack,
      mappedStack: event.mappedStack
        ? {
            ...event.mappedStack,
            raw: event.mappedStack.raw.replace(/https?:\/\/[^\s)]+\.js/g, bundleUrl),
            frames: event.mappedStack.frames.map((frame) => ({
              ...frame,
              url: frame.url.replace(/https?:\/\/[^\s)]+\.js/g, bundleUrl),
            })),
          }
        : event.mappedStack,
      device: {
        manufacturer: picked.manufacturer,
        model: picked.model,
        screen: picked.screen,
        network_type: network,
        locale: "zh-CN",
      },
      app: {
        package_name: "wx8f3a19c204b7e610",
        version_name: release.replace(/^wxmp@/, ""),
        build_type: "release",
        in_foreground: "true",
      },
    };
  }

  if (kind === "react-native" || kind === "flutter") {
    const native = event.errorMechanism?.match(/^rn\.(android|ios)\./)?.[1];
    const devices = native
      ? CROSS_PLATFORM_DEVICES.filter((d) => d.os.toLowerCase() === native)
      : CROSS_PLATFORM_DEVICES;
    const picked =
      kind === "flutter" && seed % 6 === 5
        ? ({
            os: "HarmonyOS",
            osVersion: "5.1",
            manufacturer: "HUAWEI",
            model: "HUAWEI Mate 70",
            screen: "1216x2688",
            dist: "flutter-380",
          } as const)
        : devices[seed % devices.length];
    const bundle = picked.os === "iOS" ? "main.jsbundle" : "index.android.bundle";
    const device: Record<string, string> = {
      manufacturer: picked.manufacturer,
      model: picked.model,
      screen: picked.screen,
      network_type: network,
      locale: seed % 3 === 0 ? "zh-CN" : "en-US",
    };
    if ("apiLevel" in picked) device.api_level = picked.apiLevel;
    if (kind === "flutter") {
      return {
        ...event,
        browser: undefined,
        browserVersion: undefined,
        os: picked.os,
        osVersion: picked.osVersion,
        deviceType: "mobile",
        release,
        dist: "flutter-380",
        route,
        pageUrl,
        device,
        app: { package_name: "com.acme.shop" },
        mappedStack: undefined,
      };
    }
    return {
      ...event,
      browser: undefined,
      browserVersion: undefined,
      os: picked.os,
      osVersion: picked.osVersion,
      deviceType: "mobile",
      release: native ? spec.releases[0] : release,
      dist: picked.dist,
      route,
      pageUrl,
      originalStack: event.originalStack
        ? event.originalStack.replace(/https?:\/\/[^\s)]+\.js/g, `app:///${bundle}`)
        : event.originalStack,
      mappedStack: event.mappedStack
        ? {
            ...event.mappedStack,
            raw: event.mappedStack.raw.replace(/https?:\/\/[^\s)]+\.js/g, `app:///${bundle}`),
            frames: event.mappedStack.frames.map((frame) => ({
              ...frame,
              url: frame.url.replace(/https?:\/\/[^\s)]+\.js/g, `app:///${bundle}`),
            })),
          }
        : event.mappedStack,
      device,
      app: {
        package_name: "com.acme.shop",
        version_name: (native ? spec.releases[0] : release).replace(/^rn@/, ""),
        version_code: "240",
        build_type: "release",
        in_foreground: "true",
      },
    };
  }

  const model = spec.deviceModels[seed % spec.deviceModels.length];
  const isTablet = model.includes("iPad");
  const osVersion = spec.osVersions[seed % spec.osVersions.length];
  const device: Record<string, string> = {
    manufacturer:
      kind === "harmonyos"
        ? "HUAWEI"
        : kind === "ios"
          ? "Apple"
          : model.startsWith("Pixel")
            ? "Google"
            : "Samsung",
    model,
    screen: isTablet ? "2048x2732" : "1179x2556",
    network_type: network,
    locale: seed % 3 === 0 ? "zh-CN" : "en-US",
  };
  if (kind === "android") device.api_level = String(Number(osVersion) + 20);
  return {
    ...event,
    browser: undefined,
    browserVersion: undefined,
    os: spec.os,
    osVersion,
    deviceType: isTablet ? "tablet" : "mobile",
    release,
    ...(kind === "harmonyos" ? { mappedStack: undefined } : {}),
    dist: `${kind}-380`,
    route,
    pageUrl,
    device,
    app: {
      package_name: "com.acme.shop",
      version_name: release.replace(/^(ios|android)@/, ""),
      version_code: "380",
      build_type: "release",
      in_foreground: "true",
    },
  };
}

function adaptMobileFacets(
  facets: IssuesResponse["facets"],
  kind: MobileDemoPlatform,
): IssuesResponse["facets"] {
  const spec = MOBILE_DEMO_SPECS[kind];
  const releaseByIdx = new Map<string, string>();
  const releases = facets.releases.map((item, i) => {
    const mapped = spec.releases[i % spec.releases.length] ?? item.value;
    releaseByIdx.set(item.value, mapped);
    return { ...item, value: mapped };
  });
  const mergedReleases = new Map<string, { value: string; events: number; users: number }>();
  for (const item of releases) {
    const prev = mergedReleases.get(item.value);
    if (prev) {
      prev.events += item.events;
      prev.users += item.users;
    } else {
      mergedReleases.set(item.value, { ...item });
    }
  }
  const deviceTypes = facets.deviceTypes.filter((item) => item.value !== "desktop");
  return {
    ...facets,
    browsers: [],
    releases: [...mergedReleases.values()],
    deviceTypes: deviceTypes.length ? deviceTypes : [{ value: "mobile", events: 120, users: 42 }],
  };
}

function adaptMobileCulprit(
  culprit: { file: string; function?: string } | undefined,
  kind: MobileDemoPlatform,
): { file: string; function?: string } | undefined {
  if (!culprit) return culprit;
  const file =
    kind === "react-native"
      ? culprit.file.replace(/\.js\b/g, ".tsx")
      : kind === "wechat-miniprogram"
        ? culprit.file.replace(/\.(?:tsx|ts)\b/g, ".js")
        : kind === "ios"
          ? culprit.file.replace(/\.(?:tsx|ts|js)\b/g, ".swift")
          : culprit.file.replace(/\.(?:tsx|ts|js)\b/g, ".kt");
  return { ...culprit, file };
}

export function adaptMobileIssuesResponse(
  response: IssuesResponse,
  projectId: string,
): IssuesResponse {
  const kind = demoPlatformKind(projectId);
  if (kind === "web") return response;
  return {
    ...response,
    issues: response.issues.map((item) => ({
      ...item,
      culprit: adaptMobileCulprit(item.culprit, kind),
    })),
    facets: adaptMobileFacets(response.facets, kind),
  };
}

export function adaptMobileIssueOverview(
  overview: IssueOverviewResponse,
  projectId: string,
): IssueOverviewResponse {
  const kind = demoPlatformKind(projectId);
  if (kind === "web") return overview;
  const mergedPages = new Map<string, number>();
  for (const page of overview.pages) {
    const mapped = mapNativeRoute(page.value, kind) ?? page.value;
    mergedPages.set(mapped, (mergedPages.get(mapped) ?? 0) + page.events);
  }
  return {
    ...overview,
    pages: Array.from(mergedPages, ([value, events]) => ({ value, events })).sort(
      (a, b) => b.events - a.events,
    ),
  };
}

export function adaptMobileIssueDetail(
  detail: IssueDetailResponse,
  projectId: string,
): IssueDetailResponse {
  const kind = demoPlatformKind(projectId);
  if (kind === "web") return detail;
  return {
    ...detail,
    issue: {
      ...detail.issue,
      culprit: adaptMobileCulprit(detail.issue.culprit, kind),
    },
    facets: adaptMobileFacets(detail.facets, kind),
  };
}

export function issueDimensions(event: EventDetail) {
  const dimensions = new Map<string, string | undefined>([
    ["route", event.route],
    ["os", event.os],
    ["dist", event.dist],
    ["browser.version", event.browserVersion],
    ["attributes.device.model", event.device?.model],
    ["attributes.device.network_type", event.device?.network_type],
  ]);
  for (const [key, value] of Object.entries(event.tags ?? {})) {
    dimensions.set(`attributes.${key}`, value);
  }
  return dimensions;
}

export function issueEvent(id: string) {
  const key = decodeIdentity(id);
  if (key?.family !== 5 || !ISSUE_SEEDS[key.variant]) return;
  const filters = {
    ...defaultIssueFilters(
      examples.find((e) => e.slot === key.slot)?.item.id ?? project.id,
      new Date(key.timestamp),
    ),
    to: new Date(key.timestamp),
    environment: key.environment,
  };
  return issueEvents(filters, ISSUE_SEEDS[key.variant].fingerprint)[key.i];
}

// Supporting timeline entries belong to a particular session, including its window.
function timelineEventId(sessionId: string, index: number) {
  return sessionId.replace("-b118-", "-c" + String(index).padStart(3, "0") + "-");
}

function adaptNativeTimeline(result: SessionTimeline, projectId: string): SessionTimeline {
  const kind = demoPlatformKind(projectId);
  if (kind === "web") {
    if (!demoTimelineHasReplay(result, projectId)) return result;
    return {
      ...result,
      session: { ...result.session, hasReplay: true },
      availability: { ...result.availability, replay: true },
      replay: demoReplaySummary(result),
    };
  }
  const spec = MOBILE_DEMO_SPECS[kind];
  const releaseIdx = result.session.release?.endsWith(".2")
    ? 1
    : result.session.release?.endsWith(".1")
      ? 2
      : 0;
  const release = result.session.release?.startsWith("rn@")
    ? result.session.release
    : (spec.releases[releaseIdx] ?? spec.releases[0]);
  const entryRoute = mapNativeRoute(result.session.entryRoute, kind);
  const exitRoute = mapNativeRoute(result.session.exitRoute, kind);
  const events = result.events.map((event) => {
    const mappedRoute = mapNativeRoute(event.route, kind);
    return {
      ...event,
      route: mappedRoute,
      release,
      pageUrl: mappedRoute
        ? mappedRoute.startsWith("/")
          ? `app://com.acme.shop${mappedRoute}`
          : `app://${mappedRoute}`
        : event.pageUrl,
      title: event.kind === "page_view" && mappedRoute ? mappedRoute : event.title,
    };
  });
  const sessionOS =
    kind === "react-native" || kind === "flutter"
      ? result.session.os === "Android" ||
        result.session.os === "iOS" ||
        (kind === "flutter" && result.session.os === "HarmonyOS")
        ? result.session.os
        : result.session.sessionId.charCodeAt(result.session.sessionId.length - 1) % 2 === 0
          ? "iOS"
          : "Android"
      : kind === "wechat-miniprogram"
        ? (["iOS", "Android", "HarmonyOS", "macOS"] as const)[
            result.session.sessionId.charCodeAt(result.session.sessionId.length - 1) % 4
          ]
        : spec.os;
  return {
    ...result,
    session: {
      ...result.session,
      os: sessionOS,
      browser: "",
      deviceType:
        sessionOS === "macOS"
          ? "desktop"
          : result.session.deviceType === "tablet"
            ? "tablet"
            : "mobile",
      release,
      entryRoute,
      exitRoute,
      lcp: undefined,
      inp: undefined,
      cls: undefined,
      poorVitals: 0,
    },
    events,
  };
}

function issueTimeline(event: EventDetail) {
  const result = mockSessionTimeline(event);
  const { events, session } = result;
  // Vary browsing time while keeping the issue, linked log and retry timestamps intact.
  const anchor = Date.parse(event.timestamp);
  if (event.errorMechanism === "rn.android.oom") {
    const index = events.findIndex((e) => e.eventId === event.eventId);
    if (index >= 0)
      events.splice(index, 0, {
        eventId: timelineEventId(event.sessionId, index),
        timestamp: new Date(anchor - 250).toISOString(),
        kind: "custom",
        title: "rn.android.memory_warning",
        route: event.route,
        attributes: {},
        measurements: { warnings: 1 },
      });
  }
  if (
    event.errorMechanism?.match(/^rn\.(android|ios)\./) &&
    event.errorMechanism !== "rn.android.anr"
  ) {
    const index = events.findIndex((e) => e.eventId === event.eventId);
    if (index >= 0) events.splice(index + 1);
    result.to = session.endedAt = event.timestamp;
  }
  session.events = events.length;
  const factor = 0.45 + (((decodeIdentity(event.sessionId)?.variant ?? 0) * 31) % 113) / 100;
  for (const step of events) {
    const delta = anchor - Date.parse(step.timestamp);
    if (delta > 14000)
      step.timestamp = new Date(
        anchor - 14000 - Math.round(((delta - 14000) * factor) / 1000) * 1000,
      ).toISOString();
  }
  session.slowestApiMs = Math.max(
    0,
    ...events.filter((e) => e.kind === "api").map((e) => e.durationMs ?? 0),
  );
  session.apiFailures = events.filter(
    (e) => e.kind === "api" && (e.apiFailure || e.apiStatus === 0 || (e.apiStatus ?? 0) >= 400),
  ).length;
  result.from = session.startedAt = events[0].timestamp;
  session.durationSeconds = (Date.parse(session.endedAt) - Date.parse(session.startedAt)) / 1000;
  session.entryRoute = events[0].route;
  session.customEvents = events.filter((e) => e.kind === "custom").length;
  session.pageViews = events.filter((e) => e.kind === "page_view").length;
  for (const [index, e] of events.entries()) {
    e.environment = event.environment;
    e.release = event.release;
    if (e.kind !== "error") e.eventId = timelineEventId(event.sessionId, index);
    if (e.kind === "log") e.eventId = event.sessionId.replace("-b118-", "-b122-");
  }
  return result;
}

// Store the checkout end in the shared session ID and the step in the
// event slot, so a copied log link can reconstruct the same transaction.
function checkoutLogs(i: number, end: number, environment?: string): LogEntry[] {
  const at = ago(0, end);
  const client = identity(6, 1, i, environment, at);
  const order = "ord_" + end.toString(36);
  const cart = "cart_" + (end - 48321).toString(36);
  const sku = ["RUN-PRO-2", "SHELL-04", "TRAIL-08"][i % 3];
  const total = ["129.00", "84.50", "79.90"][i % 3];
  const payment = i % 2 ? "apple_pay" : "card";
  const trace = client.sessionId.replaceAll("-", "");
  const rows: LogEntry[] = [];
  function add(
    ms: number,
    level: LogEntry["level"],
    logger: string,
    route: string,
    message: string,
    attributes: Record<string, string>,
  ) {
    const slot = rows.length;
    rows.push({
      ...client,
      anonymousUserId: client.visitorId,
      eventId: identity(6, 1, i, environment, at, slot).eventId,
      timestamp: ago(ms / 60000, end),
      level,
      logger,
      route,
      message,
      attributes,
      pageUrl: "https://shop.openrum.dev" + route.replace(":slug", sku.toLowerCase()),
      traceId: slot < 2 ? "a" + trace.slice(1) : trace,
      spanId: (end + slot).toString(16).padStart(16, "0"),
      sampleRate: 1,
    });
  }
  add(40652, "debug", "catalog", "/products/:slug", "Product details loaded from cache", {
    sku,
    cache_age_s: String(12 + i),
    source: "collection",
  });
  add(21530, "info", "cart", "/cart", "Cart updated · " + sku + " × 1", {
    cart_id: cart,
    sku,
    quantity: "1",
  });
  add(7231, "info", "checkout", "/checkout", "Checkout submitted · USD " + total, {
    order_id: order,
    cart_id: cart,
    currency: "USD",
    amount: total,
    payment_method: payment,
  });
  if (i % 7 === 0) {
    add(6012, "warn", "inventory", "/checkout", "Stock reservation delayed · retrying in 500 ms", {
      sku,
      warehouse: "us-west-2",
      retry_after_ms: "500",
    });
    add(0, "error", "inventory", "/checkout", "Reservation failed · size 42 sold out", {
      sku,
      size: "42",
      order_id: order,
      code: "OUT_OF_STOCK",
    });
  } else {
    if (i % 5 === 1) {
      add(2190, "error", "payments", "/checkout", "Payment confirmation timed out after 5 s", {
        order_id: order,
        provider: "stripe",
        status: "504",
        duration_ms: "5000",
        attempt: "1",
      });
      add(1653, "warn", "payments", "/checkout", "Checking payment status before retry", {
        order_id: order,
        retry_after_ms: "500",
        payment_method: payment,
      });
    }
    add(436, "info", "payments", "/checkout", "Payment confirmed · " + payment, {
      order_id: order,
      amount: total,
      currency: "USD",
      duration_ms: String(197 + i),
    });
    add(0, "info", "orders", "/thanks", "Order confirmed · receipt queued", {
      order_id: order,
      delivery: "standard",
      items: "1",
    });
  }
  return rows;
}

// Fixed time slots keep bucket drill-down, pagination and refresh consistent.
function checkoutHistory(from: Date, to: Date, environment?: string) {
  const rows: LogEntry[] = [];
  const step = 15 * 60000;
  for (
    let slot = Math.floor(to.getTime() / step);
    slot >= Math.floor(from.getTime() / step);
    slot--
  ) {
    // Morning and evening traffic peaks, with a quieter overnight period.
    const hour = (Math.floor(slot / 4) + 8) % 24;
    const traffic = [2, 1, 1, 1, 1, 1, 1, 2, 2, 3, 4, 3, 4, 3, 2, 3, 2, 2, 3, 4, 4, 3, 3, 2][hour];
    const i = (slot * 37) % 83;
    if (slot % 4 >= traffic || (slot % 4 && i % 6 === 0)) continue;
    const end = slot * step + 60000 + ((i * 193013) % 800000);
    if (end - 40652 >= to.getTime() || end < from.getTime()) continue;
    rows.push(...checkoutLogs(i, end, environment).reverse());
  }
  return rows;
}

function resolveLog(id: string): LogEntry | undefined {
  const key = decodeIdentity(id);
  if (key?.family === 6 && key.variant === 1)
    return checkoutLogs(key.i, Date.parse(key.timestamp), key.environment)[key.slot];
  if (key?.family === 6 && key.i < 88)
    return log(key.i, Date.parse(key.timestamp), key.environment);
  const issue = issueEvent(id.replace("-b122-", "-b118-"));
  if (!issue) return;
  const entry = issueTimeline(issue).events.find((e) => e.eventId === id && e.kind === "log");
  if (!entry) return;
  return {
    ...log(0, Date.parse(entry.timestamp), issue.environment),
    eventId: id,
    sessionId: issue.sessionId,
    anonymousUserId: issue.visitorId ?? "",
    userId: "",
    release: issue.release ?? "",
    browser: issue.browser ?? "",
    deviceType: issue.deviceType ?? "",
    country: issue.country ?? "",
    route: issue.route ?? "",
    pageUrl: issue.pageUrl,
    level: "warn",
    message: entry.logMessage ?? entry.title,
    logger: entry.logger ?? "",
    attributes: entry.attributes,
  };
}

function requestedId(q: URLSearchParams, field: string) {
  return queryTerms(q.get("q") ?? "")
    .map(parseTerm)
    .find((t) => t?.field === field && !t.negated && t.operator === "eq")?.values[0];
}

function rowEnd(from: Date, to: Date, i: number) {
  return Math.floor(to.getTime() - (to.getTime() - from.getTime()) * Math.pow((i + 1) / 89, 2));
}

export function logs(q: URLSearchParams, projectId = project.id): LogPage {
  const { filters, window, buckets, intervalSeconds } = range(q);
  const id = requestedId(q, "event_id");
  const selected = id ? resolveLog(id) : undefined;
  const rows = id
    ? selected
      ? [selected]
      : []
    : checkoutHistory(filters.from, filters.to, filters.environment);
  const anchor = q.get("anchor");
  if (!id && anchor && !rows.some((row) => row.eventId === anchor)) {
    const linked = resolveLog(anchor);
    if (linked) rows.push(linked);
  }
  const search = new URLSearchParams(q);
  search.set(
    "q",
    queryTerms(q.get("q") ?? "")
      .map((raw) => raw.replace(/^(!?)severity:/, "$1level:"))
      .join(" "),
  );
  const kind = demoPlatformKind(projectId);
  const entries =
    kind === "web"
      ? rows
      : rows.map((row) => {
          const index = decodeIdentity(row.eventId)?.i ?? 0;
          const client = clientRow(kind, index, row.route);
          return {
            ...row,
            ...client,
            pageUrl: "",
            browser: "",
            attributes: { ...row.attributes, ...client.attributes },
          };
        });
  const items = entries.filter(
    (row) =>
      (!filters.environment || row.environment === filters.environment) &&
      Date.parse(row.timestamp) >= filters.from.getTime() &&
      Date.parse(row.timestamp) < filters.to.getTime() &&
      (!search.get("q") ||
        matches(search, {
          ...row,
          attributes: undefined,
          "user.id": row.userId,
          anonymous_user_id: row.anonymousUserId,
          device: row.deviceType,
          event_id: row.eventId,
          trace_id: row.traceId,
          session_id: row.sessionId,
          ...Object.fromEntries(
            Object.entries(row.attributes).map(([k, v]) => ["attributes." + k, v]),
          ),
        })),
  );
  const trend = buckets.map((bucket) => ({
    bucket,
    trace: 0,
    debug: 0,
    info: 0,
    warn: 0,
    error: 0,
    fatal: 0,
  }));
  const start = Date.parse(buckets[0]);
  for (const row of items) {
    const point = trend[Math.floor((Date.parse(row.timestamp) - start) / (intervalSeconds * 1000))];
    if (point) point[row.level]++;
  }
  const limit = q.get("limit") === "100" ? 100 : 50;
  if (anchor) items.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const cursor = Number(q.get("cursor"));
  const first = anchor
    ? Math.max(0, items.findIndex((row) => row.eventId === anchor) - limit / 2)
    : 0;
  const offset = q.has("cursor") && Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : first;
  return {
    ...window,
    items: items.slice(offset, offset + limit),
    trend,
    total: items.length,
    nextCursor: offset + limit < items.length ? String(offset + limit) : "",
    previousCursor: anchor && offset > 0 ? String(Math.max(0, offset - limit)) : undefined,
    intervalSeconds,
  };
}

function summary(i: number, end: number, environment?: string): SessionSummary {
  const durationSeconds = 48 + ((i * 23) % 374);
  const customEvents = customSteps(i).length;
  const { sessionId, browser, country, deviceType, os, release, userId, visitorId } = identity(
    6,
    0,
    i,
    environment,
    ago(0, end),
  );
  return {
    sessionId,
    browser,
    country,
    deviceType,
    os,
    release,
    userId,
    visitorId,
    environment: environment ?? "production",
    startedAt: ago(durationSeconds / 60, end),
    endedAt: ago(0, end),
    durationSeconds,
    events: 8 + customEvents,
    pageViews: 2,
    customEvents,
    errors: 0,
    apiFailures: i % 7 === 0 ? 1 : 0,
    slowestApiMs: i % 7 === 0 ? 15320 : 170 + i * 43,
    entryRoute: routes[(i + 2) % routes.length],
    exitRoute: routes[i % routes.length],
    lcp: i % 8 === 0 ? 4210 : 1382 + i * 29,
    inp: 90 + i * 4,
    cls: 0.035 + i * 0.001,
  };
}
// Keep the Playground's session search suggestions and matching values in sync.
function sessionAttributes(session: SessionSummary, options: Record<string, readonly string[]>) {
  const attributes: Record<string, string> = {};
  let seed = 0;
  for (const char of session.sessionId) seed = (seed * 31 + char.charCodeAt(0)) >>> 0;
  for (const [key, values] of Object.entries(options)) {
    const candidates =
      key === "attributes.device.model"
        ? values.filter((model) => {
            if (session.os === "iOS") return model.startsWith("iPhone") || model.startsWith("iPad");
            if (session.os === "macOS") return model.startsWith("Mac");
            if (session.os === "HarmonyOS") return model.startsWith("HUAWEI");
            return !/^(iPhone|iPad|Mac|HUAWEI)/.test(model);
          })
        : values;
    if (candidates.length) attributes[key] = candidates[seed % candidates.length]!;
    seed = seed >>> 3;
  }
  return attributes;
}

export function sessions(q: URLSearchParams, projectId = project.id): SessionsResponse {
  const context = range(q);
  const { from, to, environment } = context.filters;
  const build = (id: string) => sessionActivity(q, id, projectId, context);
  const all = Array.from({ length: 64 }, (_, i) => {
    const id = identity(6, 2, i, environment, ago(0, rowEnd(from, to, i))).sessionId;
    return build(id);
  });
  // Include the most recent checkouts that can also be opened from Logs.
  const recent = new Set<string>();
  for (const row of checkoutHistory(
    new Date(Math.max(+from, +to - 8 * 3600000)),
    to,
    environment,
  )) {
    if (recent.has(row.sessionId) || Date.parse(row.timestamp) >= +to) continue;
    recent.add(row.sessionId);
    all.push(build(row.sessionId));
    if (recent.size === 8) break;
  }
  for (const seed of ISSUE_SEEDS.slice(0, 8)) {
    const event = issueEvents(
      { ...defaultIssueFilters(projectId), from, to, environment },
      seed.fingerprint,
    )[0];
    if (Date.parse(event.timestamp) >= from.getTime())
      all.push(adaptNativeTimeline(issueTimeline(event), projectId));
  }
  const id = requestedId(q, "session_id");
  if (id && !all.some((s) => s.sessionId === id) && decodeIdentity(id)) all.push(build(id));
  const summaries = all.map((row) => row.session);
  all.sort((a, b) => b.session.endedAt.localeCompare(a.session.endedAt));
  const replayOnly = q.get("signal") === "replay";
  const attributes = clientAttributeOptions(demoPlatformKind(projectId));
  const sessions = all
    .filter(
      ({ session: s, events }) =>
        (!replayOnly || Boolean(s.hasReplay)) &&
        matches(q, {
          ...sessionAttributes(s, attributes),
          "user.id": s.userId,
          session_id: s.sessionId,
          anonymous_user_id: s.visitorId,
          route: events.map((e) => e.route).join(","),
          browser: s.browser,
          country: s.country,
          device: s.deviceType,
          release: s.release,
          duration: s.durationSeconds,
          events: s.events,
          errors: s.errors,
          api_failures: s.apiFailures,
          slowest_api: s.slowestApiMs / 1000,
          poor_vitals: s.poorVitals ?? 0,
          page_views: s.pageViews,
          os: s.os,
          event: events
            .filter((e) => e.kind === "custom")
            .map((e) => e.title)
            .join(","),
          error: events
            .filter((e) => e.kind === "error")
            .flatMap((e) => [e.errorType, e.errorMessage])
            .join(","),
        }),
    )
    .map((row) => row.session);
  const sort = q.get("sort");
  const key =
    sort === "duration"
      ? "durationSeconds"
      : sort === "events" || sort === "errors"
        ? sort
        : undefined;
  if (key) sessions.sort((a, b) => b[key] - a[key]);
  const facet = (key: keyof SessionSummary) =>
    Array.from(new Set(summaries.map((s) => String(s[key] ?? "")).filter(Boolean)), (value) => ({
      value,
      sessions: summaries.filter((s) => s[key] === value).length,
    }));
  const page = Math.max(1, Math.floor(Number(q.get("page"))) || 1);
  const limit = 50;
  return {
    sessions: sessions.slice((page - 1) * limit, page * limit),
    page,
    limit,
    hasMore: page * limit < sessions.length,
    facets: {
      environments: facet("environment"),
      releases: facet("release"),
      browsers: facet("browser"),
      deviceTypes: facet("deviceType"),
      countries: facet("country"),
    },
  };
}

export function timeline(
  q: URLSearchParams,
  sessionId: string,
  projectId = project.id,
): SessionTimeline {
  return sessionActivity(q, sessionId, projectId, range(q));
}

function sessionActivity(
  q: URLSearchParams,
  sessionId: string,
  projectId: string,
  { filters, window }: ReturnType<typeof range>,
): SessionTimeline {
  const sample = issueEvent(sessionId);
  if (sample) {
    const result = adaptNativeTimeline(issueTimeline(sample), projectId);
    const kinds = q.get("type")?.split(",");
    if (kinds) result.events = result.events.filter((e) => kinds.includes(e.kind));
    return result;
  }
  const linked = sessionSample(sessionId, projectId);
  const key = decodeIdentity(sessionId);
  const i = key?.i ?? 0;
  const end = key ? Date.parse(key.timestamp) : filters.to.getTime() - 1;
  const environment = key?.environment ?? filters.environment;
  const session = { ...summary(i, end, environment), sessionId };
  const steps: Partial<SessionTimelineEvent>[] = [];
  if (key?.family === 6 && key.variant === 2) {
    const client = visitor(i % 32, environment);
    const short = i % 9 === 3;
    const failed = !short && i % 11 === 0;
    const duration = short ? 6 + (i % 12) : 62 + ((i * 137) % 621);
    const entry = short
      ? "/help"
      : i % 3 === 0
        ? "/collections/running"
        : i % 3 === 1
          ? "/search"
          : "/products/:slug";
    const exit = short
      ? entry
      : i % 4 === 0
        ? "/products/:slug"
        : i % 4 === 1
          ? "/cart"
          : "/checkout";
    const lcp = i % 8 === 2 ? 4180 + i * 27 : 985 + ((i * 419) % 2070);
    const inp = i % 13 === 4 ? 580 + i : 66 + ((i * 31) % 175);
    const cls = Number((0.014 + (i % 12) * 0.009).toFixed(3));
    Object.assign(session, {
      ...client,
      sessionId,
      entryRoute: entry,
      exitRoute: exit,
      durationSeconds: duration,
      startedAt: ago(duration / 60, end),
      lcp,
      inp,
      cls,
    });
    steps.push({ kind: "page_view", title: entry, route: entry });
    for (const [metricName, metricValue] of [
      ["LCP", lcp],
      ["INP", inp],
      ["CLS", cls],
    ] as const) {
      steps.push({
        kind: "web_vital",
        title: metricName,
        metricName,
        metricValue,
        metricRating: performanceRating(metricValue, metricName),
        route: entry,
      });
    }
    if (!short) {
      if (entry !== "/products/:slug")
        steps.push({ kind: "navigation", title: "Runner Pro 2", route: "/products/:slug" });
      for (const title of customSteps(i)) {
        if (title === "purchase") continue;
        steps.push({
          kind: "custom",
          title,
          route:
            title === "view_item"
              ? "/products/:slug"
              : title === "add_to_cart"
                ? "/cart"
                : "/checkout",
        });
      }
      steps.push({ kind: "page_view", title: exit, route: exit });
      const url =
        exit === "/checkout"
          ? "/api/v2/orders/confirm"
          : exit === "/cart"
            ? "/api/v2/cart"
            : "/api/v2/products/runner-pro-2";
      const method = exit === "/checkout" ? "POST" : "GET";
      steps.push({
        kind: "api",
        apiMethod: method,
        apiUrl: url,
        title: method + " " + url,
        route: exit,
        apiStatus: failed ? 504 : 200,
        durationMs: failed ? 10000 + i : i % 6 === 1 ? 1240 + i * 27 : 85 + ((i * 61) % 540),
      });
      if (customSteps(i).includes("purchase") && !failed)
        steps.push({ kind: "custom", title: "purchase", route: exit });
    }
  } else if (key?.family === 6 && key.variant === 1) {
    const chain = checkoutLogs(i, end, environment);
    Object.assign(session, {
      startedAt: ago((50 + (i % 42)) / 60, end),
      durationSeconds: 50 + (i % 42),
      lcp: undefined,
      inp: undefined,
      cls: undefined,
      entryRoute: chain[0].route,
      exitRoute: chain.at(-1)!.route,
      customEvents: 0,
      pageViews: 1,
      apiFailures: 0,
      slowestApiMs: 0,
    });
    steps.push({ kind: "page_view", title: "Acme Shop", route: chain[0].route });
    for (const row of chain) {
      if (row.attributes.status === "504")
        steps.push({
          kind: "api",
          title: "POST /api/v2/payments/confirm",
          apiMethod: "POST",
          apiUrl: "/api/v2/payments/confirm",
          apiStatus: 504,
          durationMs: 5000,
          timestamp: ago(0, Date.parse(row.timestamp) - 10),
          route: row.route,
        });
      steps.push({
        kind: "log",
        title: row.message,
        eventId: row.eventId,
        timestamp: row.timestamp,
        pageUrl: row.pageUrl,
        route: row.route,
        traceId: row.traceId,
        spanId: row.spanId,
        sampleRate: row.sampleRate,
        logLevel: row.level,
        logMessage: row.message,
        logger: row.logger,
        attributes: row.attributes,
      });
    }
  } else if (linked) {
    const { client, step } = linked;
    Object.assign(session, {
      userId: client.userId,
      visitorId: client.visitorId,
      browser: client.browser,
      deviceType: client.deviceType,
      country: client.country,
      os: client.os,
      release: client.release,
      exitRoute: step.route,
      errors: 0,
      apiFailures: 0,
      slowestApiMs: 0,
    });
    // Keep the lead-in short and end on the exact event that opened this session.
    steps.push(
      { kind: "page_view", title: "Runner Pro 2 · Acme Shop" },
      { kind: "navigation", title: tr("浏览商品"), route: step.route },
      step,
    );
    session.pageViews = step.kind === "page_view" ? 2 : 1;
    session.customEvents = step.kind === "custom" ? 1 : 0;
    if (step.kind === "api") {
      session.apiFailures = step.apiFailure || (step.apiStatus ?? 0) >= 400 ? 1 : 0;
      session.slowestApiMs = step.durationMs ?? 0;
    }
    if (step.metricName === "LCP") session.lcp = step.metricValue;
    if (step.metricName === "INP") session.inp = step.metricValue;
    if (step.metricName === "CLS") session.cls = step.metricValue;
  } else {
    steps.push(...storefrontSteps(i, end, session));
  }
  if (key?.family === 6 && (key.variant === 1 || key.variant === 2)) {
    session.pageViews = steps.filter((e) => e.kind === "page_view").length;
    session.customEvents = steps.filter((e) => e.kind === "custom").length;
    session.apiFailures = steps.filter((e) => e.kind === "api" && (e.apiStatus ?? 0) >= 400).length;
    session.slowestApiMs = Math.max(
      0,
      ...steps.filter((e) => e.kind === "api").map((e) => e.durationMs ?? 0),
    );
    session.poorVitals = steps.filter((e) => e.metricRating === "poor").length;
  }
  session.events = steps.length;
  const types = q.get("type")?.split(",");
  const events = steps
    .map((step, j): SessionTimelineEvent => ({
      eventId: timelineEventId(sessionId, j),
      timestamp: ago((session.durationSeconds / 60) * (1 - j / (steps.length - 1)), end),
      title: "",
      kind: "custom",
      attributes: { sku: "RUN-PRO-2" },
      route: j < 5 ? session.entryRoute : session.exitRoute,
      environment: session.environment,
      release: session.release,
      ...step,
    }))
    .filter((e) => !types || types.includes(e.kind));
  return adaptNativeTimeline(
    {
      ...window,
      projectId,
      sessionId,
      session,
      events,
      truncated: false,
      availability: { sampled: false, expiredLogs: false, timelineExact: true, replay: false },
    },
    projectId,
  );
}

function customSteps(i: number) {
  if (i % 9 === 3) return [];
  const names = ["view_item"];
  if (i % 4 !== 0) names.push("add_to_cart");
  if (i % 4 >= 2) names.push("begin_checkout");
  if (i % 4 === 3) names.push("apply_coupon");
  if (i % 4 === 2 && i % 11 !== 0) names.push("purchase");
  return names;
}

function storefrontSteps(i: number, end: number, session: SessionSummary) {
  const environment = session.environment;
  const entry = log(i, end, environment);
  const steps: Partial<SessionTimelineEvent>[] = [
    { kind: "page_view", title: "Runner Pro 2 · Acme Shop" },
    {
      kind: "web_vital",
      title: "Largest Contentful Paint",
      metricName: "LCP",
      metricValue: session.lcp,
      metricRating: session.lcp! > 4000 ? "poor" : "good",
    },
    { kind: "custom", title: "view_item" },
    { kind: "click", title: tr("选择尺码 · 42") },
    { kind: "navigation", title: tr("前往购物车") },
    { kind: "page_view", title: tr("结算 · Acme Shop") },
    {
      kind: "api",
      title: "POST /api/v2/orders/confirm",
      apiMethod: "POST",
      apiUrl: "/api/v2/orders/confirm",
      apiStatus: session.apiFailures ? 504 : 201,
      durationMs: session.slowestApiMs,
    },
    {
      kind: "log",
      title: entry.message,
      eventId: entry.eventId,
      pageUrl: entry.pageUrl,
      route: entry.route,
      traceId: entry.traceId,
      spanId: entry.spanId,
      sampleRate: entry.sampleRate,
      logLevel: entry.level,
      logMessage: entry.message,
      logger: entry.logger,
      attributes: entry.attributes,
    },
  ];
  steps.splice(2, 0, {
    kind: "resource",
    title: "ProductGallery-8f2a9c.js",
    resourceType: "script",
    resourceUrl: "https://cdn.openrum.dev/assets/ProductGallery-8f2a9c.js",
    resourceStatus: 200,
    resourceSuccess: true,
    durationMs: 163,
  });
  for (const title of customSteps(i).slice(1)) {
    // Purchase follows confirmation. Other steps precede the request.
    const before = title === "purchase" ? "log" : title === "add_to_cart" ? "navigation" : "api";
    const index = steps.findIndex((e) => e.kind === before);
    steps.splice(index, 0, { kind: "custom", title });
  }
  return steps;
}
