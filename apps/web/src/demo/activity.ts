import { tr } from "@/i18n";
import { decodeIdentity, identity, sessionSample } from "./samples";
import type { LogEntry, LogPage } from "@/lib/api/logs";
import type {
  SessionsResponse,
  SessionSummary,
  SessionTimeline,
  SessionTimelineEvent,
} from "@/lib/api/sessions";
import { mockIssueEvents, ISSUE_SEEDS, mockSessionTimeline } from "@/features/issues/mockIssues";
import { defaultIssueFilters, type IssueFilters, type EventDetail } from "@/lib/api/issues";
import { queryTerms } from "@/lib/search/query";
import { parseTerm } from "@/lib/search/terms";
import { project, ago, matches, range, routes } from "./storefront";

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
  return mockIssueEvents(filters, fingerprint).events.map((event, i) => {
    const { sessionId, eventId } = identity(
      5,
      variant,
      i,
      filters.environment,
      filters.to.toISOString(),
    );
    return { ...event, sessionId, eventId };
  });
}

export function issueEvent(id: string) {
  const key = decodeIdentity(id);
  if (key?.family !== 5 || !ISSUE_SEEDS[key.variant]) return;
  const filters = {
    ...defaultIssueFilters(project.id, new Date(key.timestamp)),
    to: new Date(key.timestamp),
    environment: key.environment,
  };
  return issueEvents(filters, ISSUE_SEEDS[key.variant].fingerprint)[key.i];
}

// Supporting timeline entries belong to a particular session, including its window.
function timelineEventId(sessionId: string, index: number) {
  return sessionId.replace("-b118-", "-c" + String(index).padStart(3, "0") + "-");
}

function issueTimeline(event: EventDetail) {
  const result = mockSessionTimeline(event);
  const { events, session } = result;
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

function resolveLog(id: string): LogEntry | undefined {
  const key = decodeIdentity(id);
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

export function logs(q: URLSearchParams): LogPage {
  const { filters, window, buckets, intervalSeconds } = range(q);
  const id = requestedId(q, "event_id");
  const selected = id ? resolveLog(id) : undefined;
  const rows = id
    ? selected
      ? [selected]
      : []
    : Array.from({ length: 88 }, (_, i) =>
        log(i, rowEnd(filters.from, filters.to, i), filters.environment),
      );
  const items = rows.filter(
    (row) =>
      (!filters.environment || row.environment === filters.environment) &&
      Date.parse(row.timestamp) >= filters.from.getTime() &&
      Date.parse(row.timestamp) < filters.to.getTime() &&
      matches(q, {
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
export function sessions(q: URLSearchParams): SessionsResponse {
  const { filters } = range(q);
  const { from, to, environment } = filters;
  const all = Array.from({ length: 28 }, (_, i) => summary(i, rowEnd(from, to, i), environment));
  for (const seed of ISSUE_SEEDS.slice(0, 8)) {
    const event = issueEvents(
      { ...defaultIssueFilters(project.id), from, to, environment },
      seed.fingerprint,
    )[0];
    if (Date.parse(event.timestamp) >= from.getTime()) all.push(issueTimeline(event).session);
  }
  const id = requestedId(q, "session_id");
  if (id && !all.some((s) => s.sessionId === id) && decodeIdentity(id))
    all.push(timeline(q, id).session);
  all.sort((a, b) => b.endedAt.localeCompare(a.endedAt));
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
      event: s.errors ? "" : customSteps(decodeIdentity(s.sessionId)?.i ?? 0).join(","),
      error: s.errors ? ISSUE_SEEDS[decodeIdentity(s.sessionId)!.variant].errorType : "",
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

export function timeline(q: URLSearchParams, sessionId: string): SessionTimeline {
  const { filters, window } = range(q);
  const sample = issueEvent(sessionId);
  if (sample) {
    const result = issueTimeline(sample);
    const kinds = q.get("type")?.split(",");
    if (kinds) result.events = result.events.filter((e) => kinds.includes(e.kind));
    return result;
  }
  const linked = sessionSample(sessionId);
  const key = decodeIdentity(sessionId);
  const i = key?.i ?? 0;
  const end = key ? Date.parse(key.timestamp) : filters.to.getTime() - 1;
  const environment = key?.environment ?? filters.environment;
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

function customSteps(i: number) {
  const names = ["view_item"];
  if (i % 4 !== 0) names.push("add_to_cart");
  if (i % 4 >= 2) names.push("begin_checkout");
  if (i % 4 === 3) names.push("apply_coupon");
  if (i % 4 === 2 && i % 7 !== 0) names.push("purchase");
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
