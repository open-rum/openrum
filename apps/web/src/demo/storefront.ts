import { tr } from "@/i18n";
import type { Organization, OrganizationMember, Project } from "@/lib/api/projects";
import type { SessionUser } from "@/lib/auth/session";
import { parseOverviewFilters } from "@/lib/filters/schema";
import { buildBuckets, chooseIntervalSeconds } from "@/features/performance/mockPerformance";
import { queryTerms } from "@/lib/search/query";
import { parseTerm } from "@/lib/search/terms";

export const uuid = (n: number) => `ac0e2026-b118-4904-8021-${String(n).padStart(12, "0")}`;
export const ago = (minutes: number, end = Date.now()) =>
  new Date(end - minutes * 60000).toISOString();
const dates = { createdAt: ago(90 * 1440), updatedAt: ago(245) };
export const organization: Organization = {
  id: uuid(1),
  name: "Acme Commerce",
  slug: "acme",
  role: "owner",
  ...dates,
};
export const project: Project = {
  id: uuid(2),
  organizationId: organization.id,
  name: "Acme Shop",
  description: tr("Runner Pro · 全球运动装备商城"),
  slug: "acme-shop",
  role: "owner",
  sdkPlatform: "react",
  allowedOrigins: ["https://shop.openrum.dev"],
  environment: "production",
  environments: ["production", "staging"],
  retentionDays: 30,
  eventSampleRate: 1,
  apiSampleRate: 1,
  errorSampleRate: 1,
  resourceSampleRate: 0.1,
  ingestRateLimit: null,
  defaultIngestRateLimit: 5000,
  overLimitBehavior: "reject",
  revenueCurrency: "USD",
  status: "active",
  ...dates,
};
export const members: OrganizationMember[] = ["Alex Chen", "Mia Lin", "Evan Park", "Riley Tan"].map(
  (displayName, i) => ({
    displayName,
    userId: uuid(10 + i),
    email: displayName.split(" ")[0].toLowerCase() + "@acme.example",
    role: i === 0 ? "owner" : i === 1 ? "admin" : "member",
    ...dates,
  }),
);
export const user: SessionUser = {
  ...members[0],
  instanceRole: "instance_owner",
  accessStatus: "approved",
  hasPassword: true,
};

export function range(q: URLSearchParams) {
  const filters = parseOverviewFilters(project.id, q);
  const { from, to } = filters;
  const intervalSeconds = chooseIntervalSeconds(from, to);
  const buckets = buildBuckets(from, to, intervalSeconds);
  const scale =
    ((to.getTime() - from.getTime()) / 86400000) * (filters.environment === "staging" ? 0.08 : 1);
  return {
    filters,
    scale,
    intervalSeconds,
    buckets: buckets.map((t) => new Date(t).toISOString()),
    window: { from: from.toISOString(), to: to.toISOString() },
  };
}

export const countries = ["US", "CN", "JP", "GB", "DE", "CA"];
export const browsers = ["Chrome", "Safari", "Edge", "Firefox"];
export const routes = [
  "/checkout",
  "/cart",
  "/products/:slug",
  "/collections/running",
  "/",
  "/account/orders",
  "/search",
  "/thanks",
  "/account",
  "/help",
];
export function visitor(i: number, environment = "production") {
  const deviceType = ["mobile", "desktop", "desktop", "mobile", "tablet"][i % 5];
  return {
    sessionId: uuid((environment === "staging" ? 1100 : 100) + i),
    userId: i % 4 === 3 ? "" : "C-" + (84302 + i),
    visitorId: "visitor-" + (73045 + i),
    browser: browsers[i % 4],
    deviceType,
    os: deviceType === "desktop" ? "macOS" : i % 2 ? "iOS" : "Android",
    country: countries[i % 6],
    release: "web@2.14." + (3 - (i % 3)),
    environment,
  };
}

export function matches(q: URLSearchParams, fields: Record<string, string | number | undefined>) {
  return queryTerms(q.get("q") ?? "").every((raw) => {
    const term = parseTerm(raw);
    if (!term) return true;
    const { field, operator, negated, values } = term;
    const actual = String(
      field ? (fields[field] ?? "") : Object.values(fields).join(" "),
    ).toLowerCase();
    const hit =
      operator === "has"
        ? !!actual
        : values.some((value) => {
            const v = value.toLowerCase();
            if (!field || operator === "contains") return actual.includes(v);
            if (operator === "prefix") return actual.startsWith(v);
            if (operator === "suffix") return actual.endsWith(v);
            const n =
              parseFloat(v) *
              (v.endsWith("ms") ? 0.001 : v.endsWith("m") ? 60 : v.endsWith("h") ? 3600 : 1);
            switch (operator) {
              case "gt":
                return Number(actual) > n;
              case "gte":
                return Number(actual) >= n;
              case "lt":
                return Number(actual) < n;
              case "lte":
                return Number(actual) <= n;
              default:
                return actual.split(",").includes(v);
            }
          });
    return negated !== hit;
  });
}
