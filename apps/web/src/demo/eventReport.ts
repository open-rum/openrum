import {
  isMetric,
  type Report,
  type Column,
  type Row,
} from "@/features/analytics/reports/eventReport";
import { buildBuckets, chooseIntervalSeconds } from "@/features/performance/mockPerformance";
import { generatePayments } from "./paymentEvents";
export const eventNames = {
  purchase: true,
  payment_failed: true,
  begin_checkout: true,
  signup_completed: true,
  subscription_started: true,
  ad_clicked: true,
  page_view: true,
  navigation: true,
  click: true,
  view_item: true,
  add_to_cart: true,
  apply_coupon: true,
  search: true,
};
export type EventKey = keyof typeof eventNames;
export type Sample = {
  timestamp: number;
  user: number;
  session: number;
  attributes: Record<string, string>;
  measurements: Record<string, number>;
};
export function kindOf(event: EventKey): "page_view" | "navigation" | "click" | "custom" {
  return event === "page_view" || event === "navigation" || event === "click" ? event : "custom";
}
const generic = [
  "page_view",
  "navigation",
  "click",
  "view_item",
  "add_to_cart",
  "apply_coupon",
  "search",
];
const hour = 3600000;
type Attempt = ReturnType<typeof generatePayments>[number];
let batch: { end: number; items: Attempt[] } | undefined;
function attempts(end: number) {
  if (batch?.end !== end) batch = { end, items: generatePayments(end) };
  return batch.items;
}
function included(event: EventKey, p: Attempt, registered: Set<number>) {
  const i = p.slot;
  switch (event) {
    case "signup_completed":
      if (i % 3 || registered.has(p.user)) return false;
      registered.add(p.user);
      return true;
    case "ad_clicked":
      // Acquisition and coupon campaigns run on different days. Use stable
      // cohorts so the directory, details and samples see the same events.
      return p.user % 101 < (Math.floor(p.timestamp / (24 * hour)) % 2 ? 58 : 22);
    case "subscription_started":
      return p.status === "purchase" && p.plan !== "Credits";
    case "payment_failed":
    case "purchase":
      return p.status === event;
    case "navigation":
      return i % 7 !== 0;
    case "click":
      return i % 4 !== 0;
    case "view_item":
      return i % 5 !== 0;
    case "add_to_cart":
      return i % 3 !== 0;
    case "apply_coupon":
      return p.user % 97 < (Math.floor(p.timestamp / (24 * hour)) % 2 ? 8 : 33);
    case "search":
      return i % 4 === 0;
    default:
      return true;
  }
}
function inEnvironment(user: number, environment?: string) {
  return !environment || environment === (user % 10 === 0 ? "staging" : "production");
}

// Count the same population as drill-downs without constructing every event's full attribute map.
export function summary(
  from: number,
  to: number,
  environment?: string,
  anchor = to,
  keys = Object.keys(eventNames) as EventKey[],
) {
  const items = attempts(anchor);
  const users = new Set<number>();
  let events = 0,
    sessions = 0;
  const counts = new Map(
    keys.map((key) => [key, { events: 0, users: new Set<number>(), sessions: 0 }]),
  );
  const registered = new Set<number>();
  for (const p of items) {
    if (p.timestamp >= to) break;
    if (!inEnvironment(p.user, environment)) continue;
    if (p.timestamp < from) {
      included("signup_completed", p, registered);
      continue;
    }
    let matched = false;
    for (const key of keys) {
      if (!included(key, p, registered)) continue;
      const c = counts.get(key)!;
      c.events++;
      c.users.add(p.user);
      c.sessions++;
      events++;
      matched = true;
    }
    // All events from one checkout share one session. Count it only once.
    if (matched) {
      users.add(p.user);
      sessions++;
    }
  }
  const metrics = new Map(
    [...counts].map(([key, c]) => [
      key,
      {
        events: c.events,
        estimated: c.events,
        uniqueUsers: c.users.size,
        uniqueSessions: c.sessions,
        approximate: false,
      },
    ]),
  );
  return {
    metrics,
    totals: {
      events,
      estimated: events,
      uniqueUsers: users.size,
      uniqueSessions: sessions,
      approximate: false,
    },
  };
}
// The field picker, report, period comparison and sample timeline can reuse simulated windows.
const sampleCache = new Map<string, Sample[]>();
export function samples(event: EventKey, end: number, environment?: string) {
  const key = `${event}|${end}|${environment ?? ""}`;
  const hit = sampleCache.get(key);
  if (hit) return hit;
  const result = buildSamples(event, attempts(end), environment);
  if (sampleCache.size >= 6) {
    const oldest = sampleCache.keys().next().value;
    if (oldest !== undefined) sampleCache.delete(oldest);
  }
  sampleCache.set(key, result);
  return result;
}
// A session link carries the exact attempt time. Replay just that hour, even
// when the original report is no longer open.
export function sampleAt(event: EventKey, timestamp: number) {
  return buildSamples(event, generatePayments(timestamp + 1, timestamp))[0];
}
function buildSamples(event: EventKey, items: Attempt[], environment?: string) {
  const result: Sample[] = [];
  const registered = new Set<number>();
  for (const p of items) {
    const i = p.slot;
    const { user, timestamp, platform } = p;
    if (!inEnvironment(user, environment) || !included(event, p, registered)) continue;
    const h5 = platform === "H5";
    const apple = p.method === "Apple Pay" || (p.method !== "Google Pay" && user % 3 === 0);
    const attributes: Record<string, string> = {
      platform,
      source: ["google", "direct", "instagram", "newsletter"][user % 4],
      country: ["US", "GB", "CA", "DE", "US", "JP", "AU", "SG"][user % 8],
      os: h5 ? (apple ? "iOS" : "Android") : apple ? "macOS" : "Windows",
      device: h5 ? "Mobile" : "Desktop",
      browser: apple ? "Safari" : user % 5 === 0 ? "Edge" : "Chrome",
      release: user % 4 ? "3.9.0" : "3.8.1",
    };
    const measurements: Record<string, number> = {};
    if (generic.includes(event)) {
      attributes.route = ["/", "/products/:slug", "/cart", "/checkout"][user % 4];
      if (event === "click") {
        const [element, name, selector] = [
          ["button", "search", "button.search"],
          ["a", "product-details", "a.product-card"],
          ["button", "checkout", "button.checkout"],
          ["button", "confirm-payment", "button.pay"],
        ][user % 4];
        Object.assign(attributes, { element, name, selector });
      }
      if (["view_item", "add_to_cart"].includes(event))
        attributes.category = ["running", "outdoor", "training"][user % 3];
      if (event === "apply_coupon") attributes.coupon = ["WELCOME", "WINTER"][i % 2];
      if (event === "search") attributes.query = ["boots", "trail shoes", "jacket"][user % 3];
    } else if (event === "signup_completed") {
      attributes.source = ["Organic", "Google Ads", "TikTok", "Referral", "Meta"][i % 5];
      attributes.signup_method = ["Email", "Google", "Apple", "Google"][user % 4];
      measurements.duration_ms = 3500 + ((user * 137) % 41000);
    } else if (event === "ad_clicked") {
      attributes.campaign = ["Winter sale", "Premium trial", "Holiday gifts"][i % 3];
      attributes.placement = ["Home banner", "Product detail", "Checkout", "Search", "Feed"][
        user % 5
      ];
      measurements.cost = (5 + (i % 83)) / 100;
    } else {
      if (event === "subscription_started") {
        attributes.trial = user % 3 === 0 ? "Trial" : "Direct";
      }
      Object.assign(attributes, {
        psp: p.psp,
        payment_method: p.method,
        plan: p.plan,
        currency: "USD",
      });
      attributes.category = ["running", "outdoor", "training"][user % 3];
      if (event === "payment_failed") {
        // Use stable categories rather than gateway messages or customer details.
        const roll = (user + Math.floor(timestamp / 1000)) % 100;
        attributes.reason =
          roll < 34
            ? "Declined"
            : roll < 60
              ? "Insufficient funds"
              : roll < 80
                ? p.method === "Card"
                  ? "3DS failed"
                  : "Wallet authorization failed"
                : roll < 92
                  ? "Timeout"
                  : "Risk rejected";
      }
      measurements.amount = p.cents / 100;
      measurements.duration_ms =
        attributes.reason === "Timeout"
          ? 30000
          : 300 + ((user * 47) % 3700) + (p.status === "payment_failed" ? 1100 : 0);
    }
    result.push({
      timestamp,
      user,
      session: timestamp,
      attributes,
      measurements,
    });
  }
  return result;
}
export function catalog(events: Sample[]) {
  const values = new Map<string, Set<string>>(),
    numbers = new Set<string>();
  for (const e of events) {
    for (const [k, v] of Object.entries(e.attributes)) {
      if (!values.has(k)) values.set(k, new Set());
      values.get(k)!.add(v);
    }
    for (const key of Object.keys(e.measurements)) numbers.add(key);
  }
  return { values, numbers: [...numbers] };
}
function summarize(items: Sample[], keys: string[], total: number) {
  const row: Row = { count: items.length };
  if (!items.length) return row;
  const users = new Set(items.map((e) => e.user)).size;
  row.users = users;
  row.sessions = new Set(items.map((e) => e.session)).size;
  row.perUser = items.length / users;
  row.share = (100 * items.length) / total;
  for (const key of keys) {
    const [agg, field] = key.split(".");
    if (!field) continue;
    const values = items.map((e) => e.measurements[field]).filter(Number.isFinite);
    if (!values.length) continue;
    const sum = values.reduce((a, b) => a + b, 0);
    row[key] =
      agg === "avg"
        ? sum / values.length
        : agg === "min"
          ? Math.min(...values)
          : agg === "max"
            ? Math.max(...values)
            : agg === "p95"
              ? values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
              : sum;
  }
  return row;
}
export function analyze(
  events: Sample[],
  end: number,
  days: number,
  filters: Report["filters"],
  fields: Column[],
  rank: string,
) {
  const from = new Date(end - days * 24 * hour),
    to = new Date(end);
  const seconds = chooseIntervalSeconds(from, to);
  const times = buildBuckets(from, to, seconds);
  const buckets = times.map(() => [] as Sample[]);
  const rules = Object.entries(filters);
  const selected = events.filter(
    (e) =>
      e.timestamp >= +from &&
      e.timestamp < end &&
      rules.every(([k, v]) => !v || e.attributes[k] === v),
  );
  const keys = fields.map((f) => f.id),
    by = keys.filter((k) => !isMetric(k));
  const stats = (items: Sample[]) => summarize(items, keys, selected.length);
  for (const item of selected)
    buckets[Math.floor((item.timestamp - times[0]) / (seconds * 1000))].push(item);
  function groups(dims: string[]) {
    const grouped = new Map<string, Sample[]>();
    for (const item of selected) {
      const key = JSON.stringify(dims.map((k) => item.attributes[k]));
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push(item);
    }
    return Array.from(
      grouped.values(),
      (items) =>
        ({
          ...stats(items),
          ...Object.fromEntries(dims.map((k) => [k, items[0].attributes[k]])),
        }) as Row,
    );
  }
  return {
    total: stats(selected),
    rows: groups(by),
    ranking: groups([rank]),
    seconds,
    from,
    to,
    trend: buckets.map((items, i) => ({ time: times[i], values: stats(items) })),
  };
}

// Calculate each distinct count or percentile from the actual matching sample set.
export function groupedTrend(
  events: Sample[],
  end: number,
  days: number,
  filters: Record<string, string>,
  rank: string,
  groups: string[],
  metric: string,
) {
  const start = end - days * 86400000;
  const step = chooseIntervalSeconds(new Date(start), new Date(end)) * 1000;
  const observed = new Set<number>();
  const byGroup = new Map(groups.map((key) => [key, new Map<number, Sample[]>()]));
  const rules = Object.entries(filters);
  for (const e of events) {
    if (
      e.timestamp < start ||
      e.timestamp >= end ||
      !rules.every(([k, v]) => !v || e.attributes[k] === v)
    )
      continue;
    const buckets = byGroup.get(e.attributes[rank]);
    if (!buckets) continue;
    const at = Math.floor(e.timestamp / step) * step;
    observed.add(at);
    const items = buckets.get(at) ?? [];
    items.push(e);
    buckets.set(at, items);
  }
  return [...observed]
    .sort((a, b) => a - b)
    .flatMap((time) =>
      [...byGroup].map(([key, buckets]) => {
        const items = buckets.get(time) ?? [];
        return { key, time, values: summarize(items, [metric], items.length) };
      }),
    );
}
