// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getOverview } from "@/lib/api/client";
import { getEvent, getIssueEvents, getIssues } from "@/lib/api/issues";
import { getSessions, getSessionTimeline, sessionRange } from "@/lib/api/sessions";
import { getLog, getLogs } from "@/lib/api/logs";
import { queryFunnel } from "@/lib/api/analytics";
import {
  getInboundFilters,
  getFilterStats,
  updateInboundFilters,
  builtinLabels,
} from "@/lib/api/filters";
import {
  createProject,
  getProject,
  getProjectListSummaries,
  listProjects,
  listOrganizations,
} from "@/lib/api/projects";
import { project } from "./storefront";

const projectId = project.id;
const from = new Date("2025-01-10T03:00:00.123Z");
const to = new Date("2025-01-11T03:00:00.123Z");
const historical = { projectId, from, to, environment: "staging" };
const issueFilters = { ...historical, sort: "events" as const };
const list = { ...historical, signal: "all" as const, sort: "latest" as const, page: 1 };

describe("Playground client round trips", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_DEMO_MODE", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("returns 24 complete UTC hours and totals exactly those displayed error buckets", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T12:34:20Z"));
    try {
      const summary = await getProjectListSummaries(
        project.organizationId,
        new AbortController().signal,
      );
      const { series, errorEvents } = summary.summaries[project.id];
      const start = Date.parse("2026-12-11T12:00:00Z");
      expect(Date.parse(summary.from)).toBe(start);
      expect(Date.parse(summary.to)).toBe(start + 24 * 3_600_000);
      expect(summary.intervalSeconds).toBe(3600);
      expect(series.map((point) => Date.parse(point.bucket))).toEqual(
        Array.from({ length: 24 }, (_, hour) => start + hour * 3_600_000),
      );
      expect(errorEvents).toBe(series.reduce((sum, point) => sum + point.errorEvents, 0));
    } finally {
      vi.useRealTimers();
    }
  });

  it("scopes fixtures by organization and reuses each project’s overview for its summary", async () => {
    const { organizations } = await listOrganizations();
    expect(organizations).toHaveLength(3);
    const totals = new Set<number>();
    let count = 0;
    for (const org of organizations) {
      const { projects } = await listProjects(org.id);
      const { from, to, summaries } = await getProjectListSummaries(
        org.id,
        new AbortController().signal,
      );
      expect(Object.keys(summaries).sort()).toEqual(projects.map((p) => p.id).sort());
      for (const item of projects) {
        expect(item.organizationId).toBe(org.id);
        const filters = { projectId: item.id, from: new Date(from), to: new Date(to) };
        const overview = await getOverview(filters);
        expect((await getOverview(filters)).series).toEqual(overview.series);
        const { pageViews, uniqueUsers, errorRate } = overview.kpis;
        count++;
        totals.add(pageViews.value);
        expect(summaries[item.id]).toMatchObject({
          pageViews: pageViews.value,
          uniqueUsers: uniqueUsers.value,
          errorEvents: errorRate.numeratorSamples,
        });
      }
    }
    expect(totals.size).toBe(count);
  });

  it("keeps a cross-organization error sample linked to its project", async () => {
    const org = (await listOrganizations()).organizations[1];
    const other = (await listProjects(org.id)).projects[0];
    const filters = { ...issueFilters, projectId: other.id };
    const issue = (await getIssues(filters)).issues[0];
    const event = (await getIssueEvents(filters, issue.fingerprint)).events[0];
    expect((await getEvent(event.eventId)).projectId).toBe(other.id);
  });

  it("keeps a newly created project's sampling separate from the storefront", async () => {
    const created = await createProject(project.organizationId, {
      name: "Mobile",
      sdkPlatform: "vue",
      allowedOrigins: ["https://mobile.example.org"],
      eventSampleRate: 0.5,
      apiSampleRate: 0.2,
      errorSampleRate: 1,
      resourceSampleRate: 0,
    });
    expect(created.id).not.toBe(project.id);
    const saved = await getProject(created.id);
    expect(saved).toMatchObject({ name: "Mobile", resourceSampleRate: 0, retentionDays: 30 });
    expect((await listProjects(project.organizationId)).projects).toContainEqual(saved);
    expect((await getProject(project.id)).resourceSampleRate).toBe(0.1);
  });

  it("keeps filter fixtures, both time windows and temporary changes on the demo transport", async () => {
    const original = await getInboundFilters(projectId);
    expect(Object.keys(original.builtin).sort()).toEqual(Object.keys(builtinLabels).sort());
    expect(original.rules.length).toBeGreaterThan(0);
    const day = await getFilterStats(projectId, "24h");
    const week = await getFilterStats(projectId, "7d");
    for (const key of Object.keys(original.builtin)) expect(day.builtin[key]).toBeDefined();
    for (const rule of original.rules) expect(day.rules[rule.id]).toBeDefined();
    expect(week.totals.enforced).toBeGreaterThan(day.totals.enforced);
    expect(week.totals.dry_run).toBeGreaterThan(day.totals.dry_run);
    try {
      const updated = await updateInboundFilters(projectId, {
        ...original,
        builtin: { ...original.builtin, bot: "off" },
      });
      expect(updated.builtin.bot).toBe("off");
      expect(await getInboundFilters(projectId)).toEqual(updated);
      const other = (await listProjects(project.organizationId)).projects[1];
      expect(await getInboundFilters(other.id)).toEqual(original);
      expect(await getFilterStats(projectId, "24h")).toEqual(day);
    } finally {
      await updateInboundFilters(projectId, original);
    }
  });

  it("paginates visits, filters combined signals, and keeps detail totals exact", async () => {
    const first = await getSessions(list);
    const second = await getSessions({ ...list, page: 2 });
    expect(first.hasMore).toBe(true);
    expect(first.sessions).toHaveLength(50);
    expect(second.hasMore).toBe(false);
    expect(second.sessions.length).toBeGreaterThan(0);
    const all = [...first.sessions, ...second.sessions];
    expect(new Set(all.map((s) => s.sessionId)).size).toBe(all.length);
    expect(all.some((s) => s.durationSeconds < 20)).toBe(true);
    const users = all.map((s) => s.userId).filter(Boolean);
    expect(new Set(users).size).toBeLessThan(users.length);
    const combined = await getSessions({ ...list, q: "errors:>0 AND api_failures:>0" });
    expect(combined.sessions.length).toBeGreaterThan(0);
    expect(combined.sessions).toEqual(all.filter((s) => s.errors && s.apiFailures));
    for (const s of all) {
      const range = sessionRange(s);
      const { session, events } = await getSessionTimeline(
        projectId,
        s.sessionId,
        range.from,
        range.to,
      );
      expect(session).toEqual(s);
      expect(events).toHaveLength(s.events);
      expect(
        events.filter((e) => e.kind === "web_vital" && e.metricRating === "poor"),
      ).toHaveLength(s.poorVitals ?? 0);
      expect(events.filter((e) => e.kind === "page_view")).toHaveLength(s.pageViews);
      expect(
        events.filter(
          (e) =>
            e.kind === "api" && (e.apiFailure || e.apiStatus === 0 || (e.apiStatus ?? 0) >= 400),
        ),
      ).toHaveLength(s.apiFailures);
      expect(events.every((e) => e.timestamp >= s.startedAt && e.timestamp <= s.endedAt)).toBe(
        true,
      );
    }
  });
  it("links every error session back to its own issue sample", async () => {
    const { sessions } = await getSessions(list);
    const errors = sessions.filter((s) => s.errors);
    expect(errors).toHaveLength(8);
    const seen = new Set<string>();
    for (const session of errors) {
      const range = sessionRange(session);
      const result = await getSessionTimeline(projectId, session.sessionId, range.from, range.to);
      expect(result.session).toEqual(session);
      const error = result.events.find((e) => e.kind === "error")!;
      const event = await getEvent(error.eventId);
      expect(event).toMatchObject({
        eventId: error.eventId,
        sessionId: session.sessionId,
        timestamp: error.timestamp,
        environment: "staging",
        fingerprint: error.fingerprint,
        errorType: error.errorType,
        errorMessage: error.errorMessage,
      });
      expect((await getIssueEvents(issueFilters, event.fingerprint)).events).toContainEqual(event);
      const log = result.events.find((e) => e.kind === "log")!;
      expect(await getLog(projectId, log.eventId, log.timestamp)).toMatchObject({
        sessionId: session.sessionId,
        environment: "staging",
        timestamp: log.timestamp,
        message: log.logMessage,
      });
      seen.add(error.eventId);
    }
    expect(seen.size).toBe(errors.length);
  });

  it("reconstructs a historical staging event by ID after reading another window", async () => {
    const { issues } = await getIssues(issueFilters);
    const fingerprint = issues[0].fingerprint;
    const sample = (await getIssueEvents(issueFilters, fingerprint)).events[2];
    const current = (
      await getIssueEvents(
        {
          ...issueFilters,
          from: new Date(+to),
          to: new Date(+to + 86400000),
          environment: "production",
        },
        fingerprint,
      )
    ).events[2];
    expect(current.eventId).not.toBe(sample.eventId);
    expect(await getEvent(sample.eventId)).toEqual(sample);
    const at = Date.parse(sample.timestamp);
    const result = await getSessionTimeline(
      projectId,
      sample.sessionId,
      new Date(at - 43200000),
      new Date(at + 43200000),
    );
    expect(result.session.environment).toBe("staging");
    expect(result.events.find((e) => e.kind === "error")).toMatchObject({
      eventId: sample.eventId,
      fingerprint,
      timestamp: sample.timestamp,
      environment: "staging",
    });
  });

  it("counts only ordered steps actually observed in each funnel session", async () => {
    const names = ["view_item", "add_to_cart", "begin_checkout", "purchase"];
    const { samples } = await queryFunnel({
      ...historical,
      dimension: "country",
      windowSeconds: 3600,
      steps: names.map((name) => ({ kind: "custom", name })),
    });
    expect(samples.filter((s) => s.reachedStep === 4)).toHaveLength(2);
    for (const sample of samples) {
      const { sessions } = await getSessions({
        ...list,
        q: 'session_id:"' + sample.sessionId + '"',
      });
      expect(sessions).toHaveLength(1);
      const range = sessionRange(sessions[0]);
      const { events } = await getSessionTimeline(
        projectId,
        sample.sessionId,
        range.from,
        range.to,
      );
      const matched = events.filter((e) => e.kind === "custom" && names.includes(e.title));
      expect(matched.map((e) => e.title)).toEqual(names.slice(0, sample.reachedStep));
      expect(matched.at(-1)?.timestamp).toEqual(sample.lastSeenAt);
    }
  });

  it("paginates stable logs and resolves a payment investigation in chronological order", async () => {
    const scope = { ...historical, from: from.toISOString(), to: to.toISOString(), limit: 50 };
    const a = await getLogs(scope);
    const b = await getLogs({ ...scope, cursor: a.nextCursor });
    expect(a.items).toHaveLength(50);
    expect(a.trend).toEqual(b.trend);
    expect(a.total).toBe(b.total);
    expect([...a.items, ...b.items]).toEqual((await getLogs({ ...scope, limit: 100 })).items);
    const payment = (await getLogs({ ...scope, q: "logger:payments AND level:error" })).items[0];
    const trace = await getLogs({
      ...scope,
      q: "trace_id:" + payment.traceId,
      anchor: payment.eventId,
      anchorAt: payment.timestamp,
    });
    expect(trace.items.map((row) => row.logger)).toEqual([
      "checkout",
      "payments",
      "payments",
      "payments",
      "orders",
    ]);
    expect(trace.items.every((row) => row.sessionId === payment.sessionId)).toBe(true);
    expect(trace.items.map((row) => row.timestamp)).toEqual(
      trace.items.map((row) => row.timestamp).sort(),
    );
    const bucket = a.trend.find((point) => point.error > 0)!;
    const subset = await getLogs({
      ...scope,
      from: bucket.bucket,
      to: new Date(Date.parse(bucket.bucket) + a.intervalSeconds * 1000).toISOString(),
      q: "level:error",
    });
    expect(subset.total).toBe(bucket.error);
  });
  it("keeps historical log identity through both the event link and the session timeline", async () => {
    const { items } = await getLogs({
      limit: 100,
      ...historical,
      from: from.toISOString(),
      to: to.toISOString(),
    });
    expect(items.length).toBeGreaterThan(50);
    for (const row of [items[0], items[50], items.at(-1)!]) {
      expect(await getLog(projectId, row.eventId, row.timestamp)).toEqual(row);
      const at = Date.parse(row.timestamp);
      const { events, session } = await getSessionTimeline(
        projectId,
        row.sessionId,
        new Date(at - 43200000),
        new Date(at + 43200000),
      );
      expect(session.environment).toBe(row.environment);
      const event = events.find((e) => e.kind === "log" && e.eventId === row.eventId)!;
      expect(event).toMatchObject({
        eventId: row.eventId,
        timestamp: row.timestamp,
        environment: row.environment,
        logMessage: row.message,
      });
      expect(await getLog(projectId, event.eventId, event.timestamp)).toEqual(row);
    }
  });
});
