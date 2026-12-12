import { describe, it, expect, vi } from "vitest";
import { alertsSchema } from "@/lib/api/alerts";
import { logPageSchema } from "@/lib/api/logs";
import { sessionTimelineSchema, sessionsResponseSchema, sessionRange } from "@/lib/api/sessions";
import {
  issueEventsResponseSchema,
  issuesResponseSchema,
  eventDetailSchema,
} from "@/lib/api/issues";
import { metricsResultSchema } from "@/lib/api/metricsQuery";
import { resourceListSchema, resourceSamplesSchema } from "@/lib/api/resources";
import {
  behaviorAnalyticsSchema,
  funnelResultSchema,
  pathResultSchema,
  retentionResultSchema,
} from "@/lib/api/analytics";
import { respond } from "./api";
import { project, organization, ago } from "./storefront";

const base = "/api/v1/projects/" + project.id + "/";
const read = async (path: string) => respond(base + path).json();
describe("Playground API", () => {
  it("exercises the real contracts across issue, event and session drill-downs", async () => {
    const { issues } = issuesResponseSchema.parse(await read("issues?sort=events"));
    const { events } = issueEventsResponseSchema.parse(
      await read("issues/" + issues[0].fingerprint + "/events"),
    );
    const sample = eventDetailSchema.parse(
      await respond("/api/v1/events/" + events[0].eventId).json(),
    );
    expect(sample.mappedStack?.frames.some((frame) => frame.original?.sourceContent)).toBe(true);
    const timeline = sessionTimelineSchema.parse(
      await read("behavior/sessions/" + sample.sessionId),
    );
    expect(timeline.events.some((e) => e.eventId === sample.eventId)).toBe(true);
  });
  it("filters structured fields, negation and durations, then preserves the session time window", async () => {
    const logs = logPageSchema.parse(
      await read("logs?q=" + encodeURIComponent("level:error AND !logger:payments")),
    );
    expect(logs.items.length).toBeGreaterThan(0);
    expect(logs.items.every((e) => e.level === "error" && e.logger !== "payments")).toBe(true);
    const { sessions } = sessionsResponseSchema.parse(
      await read("behavior/sessions?sort=duration&q=duration:>2m&environment=staging"),
    );
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.every((s) => s.durationSeconds > 120 && s.environment === "staging")).toBe(
      true,
    );
    expect(sessions[0].durationSeconds).toBeGreaterThan(sessions.at(-1)!.durationSeconds);
    const { from, to } = sessionRange(sessions[0]);
    const timeline = sessionTimelineSchema.parse(
      await read(
        "behavior/sessions/" +
          sessions[0].sessionId +
          "?" +
          new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), type: "api" }),
      ),
    );
    expect(timeline.events.map((e) => e.kind)).toEqual(["api"]);
    expect(timeline.session.startedAt).toBe(sessions[0].startedAt);
    expect(timeline.session.environment).toBe("staging");
    const full = sessionTimelineSchema.parse(
      await read("behavior/sessions/" + sessions[0].sessionId),
    );
    expect(new Set(full.events.map((e) => e.eventId)).size).toBe(full.events.length);
  });
  it("uses the requested range and environment for dashboard data", async () => {
    const to = ago(1),
      from = ago(61);
    const path =
      "metrics/query?shape=series&metric=traffic.sessions&" + new URLSearchParams({ from, to });
    const live = metricsResultSchema.parse(await read(path));
    const staging = metricsResultSchema.parse(await read(path + "&environment=staging"));
    expect(live.from).toBe(from);
    expect(live.buckets!.length).toBeLessThanOrEqual(31);
    expect(staging.totals!["traffic.sessions"].value).toBeLessThan(
      live.totals!["traffic.sessions"].value!,
    );
  });
  it("supports resource search and failed samples", async () => {
    const { resources } = resourceListSchema.parse(await read("resources?search=runner"));
    expect(resources).toHaveLength(1);
    const detail = resourceSamplesSchema.parse(
      await read("resources/samples?sample=failed&url=" + encodeURIComponent(resources[0].url)),
    );
    expect(detail.samples.length).toBeGreaterThan(0);
    expect(detail.samples.every((s) => !s.success && s.url === resources[0].url)).toBe(true);
  });
  it("accepts the read-only funnel POST and provides real drill-down targets", async () => {
    const { catalog, from, to } = behaviorAnalyticsSchema.parse(await read("behavior/events"));
    const steps = catalog.slice(0, 2);
    const result = funnelResultSchema.parse(
      await respond(base + "behavior/funnels/query", {
        method: "POST",
        body: JSON.stringify({ steps, dimension: "country", windowSeconds: 1800, from, to }),
      }).json(),
    );
    expect(result.steps[1].sessions).toBeLessThan(result.steps[0].sessions);
    expect(
      pathResultSchema.parse(await read("behavior/paths?depth=3")).paths[0].events,
    ).toHaveLength(3);
    expect(
      retentionResultSchema.parse(await read("behavior/retention?weeks=8")).cohorts,
    ).toHaveLength(8);
  });
  it("keeps alert mutations in memory, including partial toggles and channel links", async () => {
    const list = async () => alertsSchema.parse(await read("alerts"));
    const { rules } = await list();
    expect(rules.every((r) => r.recentStatuses.length === 24)).toBe(true);
    const created = await respond(base + "alerts", {
      method: "POST",
      body: JSON.stringify({ ...rules[0], name: "Preview" }),
    }).json();
    const path = base + "alerts/" + created.id;
    expect(created.id).not.toBe(rules[0].id);
    respond(path, { method: "PATCH", body: JSON.stringify({ name: "Updated" }) });
    respond(path, { method: "PATCH", body: JSON.stringify({ enabled: false }) });
    expect((await list()).rules[0]).toMatchObject({
      enabled: false,
      name: "Updated",
      channelIds: rules[0].channelIds,
    });
    expect(respond(path, { method: "DELETE" }).ok).toBe(true);
    expect((await list()).rules).toEqual(rules);
  });
  it("refuses unknown and privileged requests without sending or retaining credentials", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    try {
      for (const path of [
        "/api/v1/auth/password",
        "/api/v1/admin/email/managed",
        "/api/v1/future",
      ]) {
        const response = respond(path, { method: "POST", body: "private" });
        expect(response.status).toBe(403);
        expect(await response.text()).not.toContain("private");
      }
      const path = "/api/v1/organizations/" + organization.id + "/channels";
      const result = respond(path, {
        method: "POST",
        body: JSON.stringify({ name: "Ops", kind: "webhook", settings: { secret: "private" } }),
      });
      expect(await result.text()).not.toContain("private");
      expect(await respond(path).text()).not.toContain("private");
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });
});
