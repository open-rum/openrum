import { z } from "zod";
import { csrfHeaders } from "@/lib/auth/session";
import { resolveSearchRange, rollingRange } from "@/lib/filters/timeRange";
import { requestJSON } from "./client";
import { getSessionTimeline, sessionTimelineSchema, type SessionTimeline } from "./sessions";

export { getSessionTimeline, sessionTimelineSchema };
export type { SessionTimeline };

const isoTime = z.iso.datetime({ offset: true });
const facet = z.object({
  value: z.string(),
  events: z.number().int().nonnegative(),
  users: z.number().int().nonnegative(),
});

// "regressed" is derived by the server (resolved, then failed again); it is shown and filtered
// on but never written.
export const issueStatusSchema = z.enum(["unresolved", "regressed", "resolved", "ignored"]);
export type IssueStatus = z.infer<typeof issueStatusSchema>;
export type StoredIssueStatus = Exclude<IssueStatus, "regressed">;

export const issuesResponseSchema = z.object({
  issues: z.array(
    z.object({
      fingerprint: z.string(),
      fingerprintVersion: z.number().int().positive(),
      title: z.string(),
      errorType: z.string(),
      errorSource: z.enum(["custom", "mixed"]).optional(),
      events: z.number().int().nonnegative(),
      users: z.number().int().nonnegative(),
      sessions: z.number().int().nonnegative(),
      firstSeenAt: isoTime,
      lastSeenAt: isoTime,
      status: issueStatusSchema,
      assigneeUserId: z.string().nullable(),
      resolvedInReleaseId: z.string().nullable(),
      resolvedAt: isoTime.optional(),
      // List-only extras; optional so an older server and the detail response still parse.
      trend: z.array(z.number().int().nonnegative()).optional(),
      culprit: z.object({ function: z.string().optional(), file: z.string() }).optional(),
    }),
  ),
  nextCursor: z.string().optional(),
  trendIntervalSeconds: z.number().int().positive().optional(),
  facets: z.object({
    environments: z.array(facet),
    releases: z.array(facet),
    browsers: z.array(facet),
    deviceTypes: z.array(facet),
    countries: z.array(facet),
  }),
});

export type IssuesResponse = z.infer<typeof issuesResponseSchema>;

const issueOverviewPointSchema = z.object({
  bucket: isoTime,
  events: z.number().int().nonnegative(),
  anonymousUsers: z.number().int().nonnegative(),
  identifiedUsers: z.number().int().nonnegative(),
  sessions: z.number().int().nonnegative(),
  pages: z.number().int().nonnegative(),
});

const issueDistributionItemSchema = z.object({
  value: z.string(),
  events: z.number().int().nonnegative(),
});

export const issueOverviewResponseSchema = z.object({
  // Optional for rolling upgrades; old servers must not receive invented labels.
  from: isoTime.optional(),
  to: isoTime.optional(),
  intervalSeconds: z.number().int().positive().optional(),
  trend: z.array(issueOverviewPointSchema),
  errorTypes: z.array(issueDistributionItemSchema),
  pages: z.array(issueDistributionItemSchema),
  countries: z.array(issueDistributionItemSchema),
});

export type IssueOverviewResponse = z.infer<typeof issueOverviewResponseSchema>;

const issueSchema = issuesResponseSchema.shape.issues.element;
const issueFacetsSchema = issuesResponseSchema.shape.facets;
const trendPointSchema = z.object({
  bucket: isoTime,
  events: z.number().int().nonnegative(),
  users: z.number().int().nonnegative(),
  sessions: z.number().int().nonnegative(),
});

export const issueDetailResponseSchema = z.object({
  from: isoTime.optional(),
  to: isoTime.optional(),
  intervalSeconds: z.number().int().positive().optional(),
  issue: issueSchema,
  trend: z.array(trendPointSchema),
  facets: issueFacetsSchema,
});

const originalPositionSchema = z.object({
  source: z.string(),
  function: z.string().optional(),
  line: z.number().int().nonnegative(),
  column: z.number().int().nonnegative(),
  sourceContent: z.string().optional(),
});

export const mappedStackSchema = z.object({
  raw: z.string(),
  status: z.enum(["mapped", "partial", "failed"]),
  failure: z.string().optional(),
  frames: z.array(
    z.object({
      function: z.string().optional(),
      url: z.string(),
      line: z.number().int().nonnegative(),
      column: z.number().int().nonnegative(),
      original: originalPositionSchema.optional(),
      failure: z.string().optional(),
    }),
  ),
});

export const eventDetailSchema = z.object({
  projectId: z.string(),
  eventId: z.string(),
  timestamp: isoTime,
  receivedAt: isoTime,
  environment: z.string(),
  release: z.string().optional(),
  dist: z.string().optional(),
  sessionId: z.string(),
  visitorId: z.string().optional(),
  pageId: z.string(),
  pageUrl: z.string(),
  route: z.string().optional(),
  browser: z.string().optional(),
  browserVersion: z.string().optional(),
  os: z.string().optional(),
  osVersion: z.string().optional(),
  deviceType: z.string().optional(),
  country: z.string().optional(),
  errorType: z.string(),
  errorMessage: z.string(),
  originalStack: z.string().optional(),
  errorMechanism: z.string().optional(),
  fingerprint: z.string(),
  fingerprintVersion: z.number().int().positive(),
  handled: z.boolean(),
  /** Occurrences the event stands for; absent from servers that predate the field. */
  repeatCount: z.number().int().positive().optional(),
  tags: z.record(z.string(), z.string()).optional(),
  device: z.record(z.string(), z.string()).optional(),
  app: z.record(z.string(), z.string()).optional(),
  breadcrumbs: z.array(z.string()),
  ingestFlags: z.array(z.string()),
  availability: z.object({
    stack: z.boolean(),
    breadcrumbs: z.boolean(),
    visitor: z.boolean(),
    release: z.boolean(),
  }),
  relatedApis: z.array(
    z.object({
      eventId: z.string(),
      timestamp: isoTime,
      method: z.string(),
      url: z.string(),
      status: z.number().int().nonnegative(),
      failure: z.string().optional(),
      durationMs: z.number().nonnegative(),
      route: z.string().optional(),
    }),
  ),
  mappedStack: mappedStackSchema.optional(),
  hasReplay: z.boolean().optional(),
});

export const issueEventsResponseSchema = z.object({
  events: z.array(eventDetailSchema),
  nextCursor: z.string().optional(),
  newerCursor: z.string().optional(),
});

export type IssueDetailResponse = z.infer<typeof issueDetailResponseSchema>;
export type EventDetail = z.infer<typeof eventDetailSchema>;

export type IssueFilters = {
  projectId: string;
  from: Date;
  to: Date;
  environment?: string;
  /** Server-side substring match against the Issue title (latest error message). */
  title?: string;
  errorType?: string;
  fingerprint?: string;
  userId?: string;
  release?: string;
  browser?: string;
  deviceType?: string;
  country?: string;
  route?: string;
  /**
   * The shared search (lib/search/terms.ts), for conditions beyond the fields above. An empty
   * string is a search someone cleared, which the list keeps apart from no search at all.
   */
  q?: string;
  status?: IssueStatus;
  /** "none" for unowned Issues, "me" for the signed-in member's, or a member's user ID. */
  assignee?: string;
  /** Only Issues first seen inside the range. */
  newOnly?: boolean;
  sort: "events" | "users" | "last_seen" | "first_seen" | "trend";
  cursor?: string;
};

export function getIssues(filters: IssueFilters, signal?: AbortSignal) {
  const parameters = serializeIssueFilters(filters);
  return requestJSON(
    issuesResponseSchema,
    `/api/v1/projects/${encodeURIComponent(filters.projectId)}/issues?${parameters.toString()}`,
    { signal },
  );
}

export function getIssueOverview(filters: IssueFilters, signal?: AbortSignal) {
  const parameters = serializeIssueFilters({
    ...filters,
    cursor: undefined,
    status: undefined,
    assignee: undefined,
    newOnly: undefined,
    sort: "events",
  });
  return requestJSON(
    issueOverviewResponseSchema,
    `/api/v1/projects/${encodeURIComponent(filters.projectId)}/issues/overview?${parameters.toString()}`,
    { signal },
  );
}

const issueTagsSchema = z.array(
  z.object({
    field: z.string(),
    values: z.array(facet.pick({ value: true, events: true })),
  }),
);

export function getIssueTags(filters: IssueFilters, fingerprint: string, signal?: AbortSignal) {
  const parameters = serializeIssueFilters({ ...filters, cursor: undefined });
  return requestJSON(
    issueTagsSchema,
    `/api/v1/projects/${encodeURIComponent(filters.projectId)}/issues/${encodeURIComponent(fingerprint)}/tags?${parameters.toString()}`,
    { signal },
  );
}

export function getIssueDetail(filters: IssueFilters, fingerprint: string, signal?: AbortSignal) {
  const parameters = serializeIssueFilters({ ...filters, cursor: undefined });
  return requestJSON(
    issueDetailResponseSchema,
    `/api/v1/projects/${encodeURIComponent(filters.projectId)}/issues/${encodeURIComponent(fingerprint)}?${parameters.toString()}`,
    { signal },
  );
}

/**
 * Which page of an Issue's events to read: older than `cursor` (the newest page without one),
 * newer than `cursor`, or the oldest page. Every page lists newest first.
 */
export type IssueEventPage = { cursor?: string; toward?: "newer" | "oldest" };

export function getIssueEvents(
  filters: IssueFilters,
  fingerprint: string,
  page: IssueEventPage = {},
  signal?: AbortSignal,
) {
  const parameters = serializeIssueFilters({ ...filters, cursor: page.cursor });
  if (page.toward) parameters.set("toward", page.toward);
  parameters.set("limit", "25");
  return requestJSON(
    issueEventsResponseSchema,
    `/api/v1/projects/${encodeURIComponent(filters.projectId)}/issues/${encodeURIComponent(fingerprint)}/events?${parameters.toString()}`,
    { signal },
  );
}

export function getEvent(eventId: string, signal?: AbortSignal) {
  return requestJSON(eventDetailSchema, `/api/v1/events/${encodeURIComponent(eventId)}`, {
    signal,
  });
}

const issueStateSchema = z.object({
  projectId: z.string(),
  fingerprint: z.string(),
  fingerprintVersion: z.number().int().positive(),
  status: issueStatusSchema,
  assigneeUserId: z.string().optional(),
  resolvedInReleaseId: z.string().optional(),
  createdAt: isoTime,
  updatedAt: isoTime,
});

export function updateIssue(
  filters: IssueFilters,
  fingerprint: string,
  patch: { status?: StoredIssueStatus; assigneeUserId?: string },
) {
  const parameters = serializeIssueFilters({ ...filters, cursor: undefined });
  return requestJSON(
    issueStateSchema,
    `/api/v1/projects/${encodeURIComponent(filters.projectId)}/issues/${encodeURIComponent(fingerprint)}?${parameters.toString()}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify(patch),
    },
  );
}

/**
 * One status and/or assignee change for a selection from the list. An empty `assigneeUserId`
 * clears the assignee; leaving it out keeps it.
 */
export function batchUpdateIssues(
  projectId: string,
  issues: Pick<IssuesResponse["issues"][number], "fingerprint" | "fingerprintVersion">[],
  patch: { status?: StoredIssueStatus; assigneeUserId?: string },
) {
  return requestJSON(
    z.object({ updated: z.number().int().nonnegative() }),
    `/api/v1/projects/${encodeURIComponent(projectId)}/issues/batch`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify({
        issues: issues.map(({ fingerprint, fingerprintVersion }) => ({
          fingerprint,
          fingerprintVersion,
        })),
        ...patch,
      }),
    },
  );
}

export function defaultIssueFilters(projectId: string, now = new Date()): IssueFilters {
  return { projectId, ...rollingRange(24 * 60 * 60 * 1000, now), sort: "events" };
}

export function parseIssueFilters(
  projectId: string,
  search: URLSearchParams,
  now = new Date(),
): IssueFilters {
  const { from, to } = resolveSearchRange(search, now, { requireOffset: true });
  const status = issueStatusSchema.safeParse(clean(search.get("status")));
  const assignee = clean(search.get("assignee"));
  const sortValue = search.get("sort");
  const sort =
    sortValue === "users" ||
    sortValue === "last_seen" ||
    sortValue === "first_seen" ||
    sortValue === "trend"
      ? sortValue
      : "events";
  const cursor = clean(search.get("cursor"));
  return {
    projectId,
    from,
    to,
    environment: clean(search.get("environment")),
    title: clean(search.get("title") ?? search.get("search"))?.slice(0, 200),
    errorType: clean(search.get("errorType")),
    fingerprint: clean(search.get("fingerprint")),
    userId: clean(search.get("userId") ?? search.get("user.id")),
    release: clean(search.get("release")),
    browser: clean(search.get("browser")),
    deviceType: clean(search.get("deviceType")),
    country: clean(search.get("country")),
    route: clean(search.get("route")),
    q: search.has("q") ? (clean(search.get("q"))?.slice(0, 1024) ?? "") : undefined,
    status: status.success ? status.data : undefined,
    assignee: /^(none|me|[0-9a-f-]{36})$/i.test(assignee ?? "") ? assignee : undefined,
    newOnly: search.get("new") === "1" || undefined,
    sort,
    cursor: cursor && /^[A-Za-z0-9_-]{1,512}$/.test(cursor) ? cursor : undefined,
  };
}

export function serializeIssueFilters(filters: IssueFilters) {
  const parameters = new URLSearchParams({
    from: filters.from.toISOString(),
    to: filters.to.toISOString(),
    sort: filters.sort,
  });
  for (const [key, value] of [
    ["environment", filters.environment],
    ["title", filters.title],
    ["errorType", filters.errorType],
    ["fingerprint", filters.fingerprint],
    ["userId", filters.userId],
    ["release", filters.release],
    ["browser", filters.browser],
    ["deviceType", filters.deviceType],
    ["country", filters.country],
    ["route", filters.route],
    ["status", filters.status],
    ["assignee", filters.assignee],
    ["new", filters.newOnly ? "1" : undefined],
    ["cursor", filters.cursor],
  ] as const) {
    if (value) parameters.set(key, value);
  }
  if (filters.q !== undefined) parameters.set("q", filters.q);
  return parameters;
}

function clean(value: string | null) {
  const trimmed = value?.trim();
  return trimmed && !/[\0\r\n]/.test(trimmed) ? trimmed : undefined;
}
