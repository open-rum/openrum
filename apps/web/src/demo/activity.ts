import { sessionSample } from "./samples";
import type { LogEntry, LogPage } from "@/lib/api/logs";
import type {
  SessionsResponse,
  SessionSummary,
  SessionTimeline,
  SessionTimelineEvent,
} from "@/lib/api/sessions";
import { mockIssueEvents, mockIssues, mockSessionTimeline } from "@/features/issues/mockIssues";
import { parseIssueFilters } from "@/lib/api/issues";
import { project, uuid, ago, visitor, matches, range, routes } from "./storefront";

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
  const client = visitor(i, environment),
    route = routes[i % routes.length];
  return {
    ...client,
    anonymousUserId: client.visitorId,
    eventId: uuid(300 + i),
    timestamp: ago(0, end),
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

export function logs(q: URLSearchParams): LogPage {
  const { filters, window, buckets, intervalSeconds } = range(q);
  const span = filters.to.getTime() - filters.from.getTime();
  const byId = q.get("q")?.includes("event_id:");
  const rows = Array.from({ length: 88 }, (_, i) =>
    log(
      i,
      filters.to.getTime() - (byId ? 60000 : span * Math.pow((i + 1) / 89, 2)),
      filters.environment,
    ),
  );
  const items = rows.filter((row) =>
    matches(q, {
      ...row,
      attributes: undefined,
      "user.id": row.userId,
      anonymous_user_id: row.anonymousUserId,
      device: row.deviceType,
      event_id: row.eventId,
      trace_id: row.traceId,
      session_id: row.sessionId,
      ...Object.fromEntries(Object.entries(row.attributes).map(([k, v]) => ["attributes." + k, v])),
    }),
  );
  const trend = buckets.map((bucket) => {
    const point = { bucket, trace: 0, debug: 0, info: 0, warn: 0, error: 0, fatal: 0 };
    for (const row of items) {
      const delta = Date.parse(row.timestamp) - Date.parse(bucket);
      if (delta >= 0 && delta < intervalSeconds * 1000) point[row.level]++;
    }
    return point;
  });
  return { ...window, items, trend, total: items.length, nextCursor: "", intervalSeconds };
}

function summary(i: number, end: number, environment?: string): SessionSummary {
  const durationSeconds = 48 + ((i * 23) % 374);
  return {
    ...visitor(i, environment),
    startedAt: ago(durationSeconds / 60, end),
    endedAt: ago(0, end),
    durationSeconds,
    events: 10 + (i % 4) + (i % 5 === 0 ? 1 : 0),
    pageViews: 2,
    customEvents: 2 + (i % 4),
    errors: i % 5 === 0 ? 1 : 0,
    apiFailures: i % 7 === 0 ? 1 : 0,
    slowestApiMs: i % 7 === 0 ? 15320 : 170 + i * 43,
    entryRoute: routes[(i + 2) % routes.length],
    exitRoute: routes[i % routes.length],
    lcp: i % 8 === 0 ? 4210 : 1382 + i * 29,
    inp: 90 + i * 4,
    cls: 0.035 + i * 0.001,
  };
}
export function sessions(q: URLSearchParams): SessionsResponse {
  const { filters } = range(q);
  const span = filters.to.getTime() - filters.from.getTime();
  const all = Array.from({ length: 36 }, (_, i) =>
    summary(i, filters.to.getTime() - span * Math.pow((i + 1) / 37, 2), filters.environment),
  );
  const sessions = all.filter((s) =>
    matches(q, {
      "user.id": s.userId,
      session_id: s.sessionId,
      anonymous_user_id: s.visitorId,
      route: [s.entryRoute, s.exitRoute].join(","),
      browser: s.browser,
      country: s.country,
      device: s.deviceType,
      release: s.release,
      duration: s.durationSeconds,
      events: s.events,
      errors: s.errors,
      api_failures: s.apiFailures,
      slowest_api: s.slowestApiMs / 1000,
      poor_vitals: (s.lcp ?? 0) > 4000 ? 1 : 0,
      event: "view_item,add_to_cart",
      error: s.errors ? "TypeError" : "",
    }),
  );
  const sort = q.get("sort");
  const key =
    sort === "duration"
      ? "durationSeconds"
      : sort === "events" || sort === "errors"
        ? sort
        : undefined;
  if (key) sessions.sort((a, b) => b[key] - a[key]);
  const facet = (key: keyof SessionSummary) =>
    Array.from(new Set(all.map((s) => String(s[key]))), (value) => ({
      value,
      sessions: all.filter((s) => s[key] === value).length,
    }));
  return {
    sessions,
    page: 1,
    limit: 50,
    hasMore: false,
    facets: {
      environments: facet("environment"),
      releases: facet("release"),
      browsers: facet("browser"),
      deviceTypes: facet("deviceType"),
      countries: facet("country"),
    },
  };
}

export function issueSamples(q: URLSearchParams) {
  const filters = parseIssueFilters(project.id, q);
  return mockIssues({ ...filters, q: undefined }).issues.flatMap(
    (issue) => mockIssueEvents(filters, issue.fingerprint).events,
  );
}

export function timeline(q: URLSearchParams, sessionId: string): SessionTimeline {
  const { filters, window } = range(q);
  const issueEvents = issueSamples(q);
  const sample = issueEvents.find((e) => e.sessionId === sessionId);
  if (sample) {
    const anchor = (filters.from.getTime() + filters.to.getTime()) / 2;
    const result = mockSessionTimeline({
      ...sample,
      timestamp: ago(0, Math.min(Date.now(), anchor)),
    });
    if (q.has("type"))
      result.events = result.events.filter((e) => q.get("type")!.split(",").includes(e.kind));
    return result;
  }
  const linked = sessionSample(sessionId);
  const serial = Number(sessionId.slice(-12));
  const i = linked?.i ?? Math.max(0, serial % 100 || 0);
  const end = linked
    ? Date.parse(linked.step.timestamp)
    : Math.min(Date.now(), filters.to.getTime() - 1);
  const environment =
    linked?.client.environment ??
    (sessionId === visitor(i, "staging").sessionId ? "staging" : filters.environment);
  const session = { ...summary(i, end, environment), sessionId };
  const steps: Partial<SessionTimelineEvent>[] = [];
  if (linked) {
    const { client, step } = linked;
    Object.assign(session, {
      userId: client.userId,
      visitorId: client.visitorId,
      exitRoute: step.route,
      errors: 0,
      apiFailures: 0,
      slowestApiMs: 0,
    });
    // Keep the lead-in short and end on the exact event that opened this session.
    steps.push(
      { kind: "page_view", title: "Runner Pro 2 · Acme Shop" },
      { kind: "navigation", title: "浏览商品", route: step.route },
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
    steps.push(...storefrontSteps(i, end, session, issueEvents[0]?.eventId));
  }
  session.events = steps.length;
  const types = q.get("type")?.split(",");
  const events = steps
    .map((step, j): SessionTimelineEvent => ({
      eventId: linked
        ? sessionId.replace("-b118-", j === 0 ? "-b120-" : "-b121-")
        : uuid(10000 + i * 20 + j),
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
  return {
    ...window,
    projectId: project.id,
    sessionId,
    session,
    events,
    truncated: false,
    availability: { sampled: false, expiredLogs: false, timelineExact: true, replay: false },
  };
}

function storefrontSteps(i: number, end: number, session: SessionSummary, errorEventId?: string) {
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
    { kind: "custom", title: "view_item", eventId: uuid(400 + i) },
    { kind: "click", title: "选择尺码 · 42" },
    { kind: "custom", title: "add_to_cart" },
    { kind: "navigation", title: "前往购物车" },
    { kind: "page_view", title: "结算 · Acme Shop" },
    {
      kind: "api",
      eventId: uuid(20000 + i),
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
      logLevel: entry.level,
      logMessage: entry.message,
      logger: entry.logger,
      attributes: entry.attributes,
    },
  ];
  steps.splice(2, 0, {
    kind: "resource",
    eventId: uuid(600 + i),
    title: "ProductGallery-8f2a9c.js",
    resourceType: "script",
    resourceUrl: "https://cdn.openrum.dev/assets/ProductGallery-8f2a9c.js",
    resourceStatus: 200,
    resourceSuccess: true,
    durationMs: 163,
  });
  if (session.errors)
    steps.push({
      eventId: errorEventId,
      kind: "error",
      title: "Cannot read properties of undefined (reading 'discountAmount')",
      errorType: "TypeError",
      fingerprint: "a4f91e0c72b8d3014e9a6b2f5c108e7d",
    });
  for (let j = 0; j < i % 4; j++)
    steps.splice(6 + j, 0, {
      kind: "custom",
      title: ["begin_checkout", "apply_coupon", "add_payment_info"][j],
    });
  return steps;
}
