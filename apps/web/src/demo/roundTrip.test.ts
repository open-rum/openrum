// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
      expect(await getFilterStats(projectId, "24h")).toEqual(day);
    } finally {
      await updateInboundFilters(projectId, original);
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

  it("keeps historical log identity through both the event link and the session timeline", async () => {
    const { items } = await getLogs({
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
      const event = events.find((e) => e.kind === "log")!;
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
