import { experienceSchema } from "@/lib/api/wechatExperience";
import { describe, it, expect, vi } from "vitest";
import { alertsSchema } from "@/lib/api/alerts";
import { logPageSchema } from "@/lib/api/logs";
import { sessionTimelineSchema, sessionsResponseSchema, sessionRange } from "@/lib/api/sessions";
import { sessionReplaySchema } from "@/lib/api/replays";
import {
  issueEventsResponseSchema,
  issuesResponseSchema,
  eventDetailSchema,
} from "@/lib/api/issues";
import { metricsResultSchema } from "@/lib/api/metricsQuery";
import { resourceListSchema, resourceSamplesSchema } from "@/lib/api/resources";
import {
  behaviorAnalyticsSchema,
  behaviorSamplesSchema,
  funnelResultSchema,
  pathResultSchema,
  retentionResultSchema,
} from "@/lib/api/analytics";
import { artifactSchema } from "@/lib/api/releases";
import { apisResponseSchema, apiSamplesSchema } from "@/lib/api/apis";
import { performanceResponseSchema } from "@/lib/api/performance";
import { nativeDiagnosis, priorMemoryWarnings } from "@/features/issues/nativeDiagnosis";
import { nativeOverviewSchema, mobilePerformanceResponseSchema } from "@/lib/api/mobilePerformance";
import { probeMCPEndpoint } from "@/lib/api/mcp";
import { claudeCodeMCPCommand, cursorMCPConfig } from "@/features/integrations/integrations";
import { quickStartSnippet, cliQuickStartSnippet } from "@/features/releases/releaseLinks";
import { demoIssueParams, respond } from "./api";
import { examples, project, organization, ago } from "./storefront";

const base = "/api/v1/projects/" + project.id + "/";
const read = async (path: string) => respond(base + path).json();
describe("Playground API", () => {
  it("shows distinct and repeatable performance comparisons for the dashboard and route detail", async () => {
    const current = "performance?from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z&view=console";
    const previous =
      "performance?from=2026-11-09T00:00:00Z&to=2026-11-10T00:00:00Z&view=comparison";
    const get = async (url: string) => performanceResponseSchema.parse(await read(url));
    const a = await get(current),
      b = await get(previous);
    expect(b).toEqual(await get(previous));
    expect(b.to).toBe(a.from);
    expect(b.trend.length).toEqual(a.trend.length);
    expect(b.routes).toEqual([]);
    for (const key of ["lcp", "inp", "cls", "fcp", "ttfb"] as const) {
      expect(a.summary?.[key]?.p75).not.toEqual(b.summary?.[key]?.p75);
      expect(a.trend.map((row) => row[key]?.p75)).not.toEqual(b.trend.map((row) => row[key]?.p75));
    }
    const route = "&route=/checkout&metric=INP";
    const x = await get(current + route),
      y = await get(previous + route);
    expect(y.detail?.samples).toEqual([]);
    expect(y.detail?.trend.length).toEqual(x.detail?.trend.length);
    expect(y.summary?.inp.p75).not.toEqual(x.summary?.inp.p75);
  });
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
  it("keeps checkout tag filters consistent with individual samples", async () => {
    const { issues } = issuesResponseSchema.parse(await read("issues?sort=events"));
    const path = "issues/" + issues[0].fingerprint;
    const groups = await read(path + "/tags");
    expect(groups).toContainEqual(
      expect.objectContaining({ field: "attributes.tag.checkout_variant" }),
    );
    const { events } = issueEventsResponseSchema.parse(
      await read(path + "/events?q=attributes.tag.checkout_variant:one_page"),
    );
    expect(events).toHaveLength(2);
    for (const event of events) {
      const sample = eventDetailSchema.parse(
        await respond("/api/v1/events/" + event.eventId).json(),
      );
      expect(sample.tags?.["tag.checkout_variant"]).toBe("one_page");
      expect(sample.tags?.["tag.payment_method"]).toBeTruthy();
    }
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
  it("returns just the prior resource summary with the same type and search scope", async () => {
    const base = "resources/overview?resourceType=image&search=runner";
    const current = await read(base);
    const prior = await read(base + "&view=comparison");
    expect(Object.keys(prior)).toEqual(["summary"]);
    expect(current.summary.resources).toBe(1);
    expect(prior.summary.loads).toBe(Math.round(current.summary.loads * 0.91));
    expect(prior.summary.estimated).toBeLessThan(current.summary.estimated);
    expect(prior.summary.cacheHitRate).not.toEqual(current.summary.cacheHitRate);
    const empty = await read("resources/overview?search=missing-resource");
    expect(empty.summary).toMatchObject({
      loads: 0,
      cacheHitRate: null,
      p95: null,
      failureRate: null,
      avgTransferBytes: null,
    });
  });
  it("returns successive resource batches without changing the total", async () => {
    const first = resourceListSchema.parse(await read("resources?limit=5&offset=0"));
    const next = resourceListSchema.parse(await read("resources?limit=5&offset=5"));
    expect(first.resources).toHaveLength(5);
    expect(next.resources).toHaveLength(first.total - 5);
    expect(next.total).toBe(first.total);
    expect(new Set([...first.resources, ...next.resources].map((row) => row.url)).size).toBe(
      first.total,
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
  it("matches API samples to status totals across filters and session links", async () => {
    const query =
      "?method=POST&url=/api/payments/intent&from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z";
    const detail = apisResponseSchema.parse(await read("apis" + query)).detail!;
    const get = async (extra: string) =>
      apiSamplesSchema.parse(await read("apis/samples" + query + extra));
    for (const rows of [
      detail.statuses,
      detail.latency,
      detail.routes,
      ...Object.values(detail.dimensions),
    ])
      expect(rows.reduce((n, r) => n + r.requests, 0)).toBe(detail.endpoint.requests);
    const recent = await get("");
    expect(recent.samples).toHaveLength(100);
    expect(recent.truncated).toBe(true);
    const failed = await get("&sample=failed");
    expect(failed.samples.length).toBe(Math.min(100, detail.endpoint.failures));
    expect(failed.samples.every((s) => s.status >= 500 || s.failure)).toBe(true);
    const client = await get("&sample=4xx");
    expect(client.samples).toHaveLength(detail.endpoint.clientErrors);
    expect(client.samples.every((s) => s.status >= 400 && s.status < 500)).toBe(true);
    const threshold = detail.endpoint.p95!;
    const slow = await get("&sample=slow&slowAboveMs=" + threshold);
    expect(slow.samples.length).toBeGreaterThan(0);
    expect(slow.samples.every((s) => s.durationMs > threshold)).toBe(true);
    const selected = failed.samples.at(-1)!;
    const filtered = await get("&sample=failed&user=" + selected.anonymousUserId);
    expect(filtered.samples).toContainEqual(selected);
    expect(await linkedEvent(selected)).toMatchObject({
      apiStatus: selected.status,
      durationMs: selected.durationMs,
      pageUrl: selected.pageUrl,
    });
  });
  it("keeps rare failures in global buckets and filters only pages and samples by region", async () => {
    const range = "&from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z";
    const get = async (file: string, query: string) =>
      resourceSamplesSchema.parse(
        await read("resources/samples?url=https://cdn.openrum.dev/assets/" + file + range + query),
      );
    const all = await get("storefront.css", "&sample=failed");
    expect(all.summary?.failures).toBe(7);
    for (const group of [all.countries, all.trend, all.routes]) {
      expect(group.reduce((n, r) => n + r.failures, 0)).toBe(7);
      expect(group.reduce((n, r) => n + r.loads, 0)).toBe(all.summary?.loads);
    }
    expect(all.routes).toHaveLength(5);
    expect(all.samples).toHaveLength(7);
    const cn = await get("storefront.css", "&sample=failed&country=CN");
    expect(cn.summary).toEqual(all.summary);
    expect(cn.trend).toEqual(all.trend);
    expect(cn.countries).toEqual(all.countries);
    expect(cn.samples).toHaveLength(cn.countries.find((r) => r.country === "CN")!.failures);
    expect(cn.samples.every((s) => s.country === "CN")).toBe(true);
    for (const page of cn.routes)
      expect(cn.samples.filter((s) => s.route === page.route)).toHaveLength(page.failures);
    const last = cn.samples.at(-1)!;
    expect(await linkedEvent(last)).toMatchObject({
      pageUrl: last.pageUrl,
      durationMs: last.durationMs,
    });
    expect((await get("site.webmanifest", "&sample=failed")).samples).toEqual([]);
    const slow = await get("storefront.css", "&sample=slow&country=JP");
    expect(slow.truncated).toBe(true);
    expect(slow.samples).toHaveLength(50);
    expect(
      slow.samples.every(
        (s, i) =>
          s.success && s.country === "JP" && (!i || slow.samples[i - 1].durationMs >= s.durationMs),
      ),
    ).toBe(true);
  });
  it("counts distinct checkout users and sessions across event types in the directory", async () => {
    const query =
      "behavior/events?from=2026-12-07T00:20:00Z&to=2026-12-14T00:20:00Z&projection=directory";
    for (const env of ["", "&environment=staging"]) {
      const data = behaviorAnalyticsSchema.parse(await read(query + env));
      const checkouts = data.catalog.find((c) => c.name === "begin_checkout")!.metric;
      expect(data.totals).toMatchObject({
        events: data.catalog.reduce((n, row) => n + row.metric.events, 0),
        uniqueUsers: checkouts.uniqueUsers,
        uniqueSessions: checkouts.uniqueSessions,
        approximate: false,
      });
      expect(checkouts.uniqueUsers).toBeLessThan(checkouts.uniqueSessions);
    }
  });

  it("reconciles payment failure reasons, filtered details and raw samples", async () => {
    const query =
      "?eventKind=custom&eventName=payment_failed&from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z&dimension=property:reason";
    const data = behaviorAnalyticsSchema.parse(await read("behavior/events" + query));
    const reasons = data.properties.find((p) => p.name === "reason")!.topValues!;
    expect(reasons.length).toBe(6);
    expect(reasons.reduce((sum, row) => sum + row.events, 0)).toBe(data.totals.events);
    expect(data.trend.reduce((sum, row) => sum + row.metric.events, 0)).toBe(data.totals.events);
    const filtered = query + "&q=attributes.reason:Timeout";
    const detail = behaviorAnalyticsSchema.parse(await read("behavior/events" + filtered));
    expect(detail.totals.events).toBe(reasons.find((r) => r.value === "Timeout")!.events);
    const { samples } = behaviorSamplesSchema.parse(
      await read("behavior/events/samples" + filtered),
    );
    expect(samples.length).toBeGreaterThan(0);
    for (const sample of samples) {
      expect(sample.attributes.reason).toBe("Timeout");
      expect(sample.attributes.psp).toBeTruthy();
      expect(sample.attributes.payment_method).toBeTruthy();
      expect(["Web", "H5"]).toContain(sample.attributes.platform);
    }
    const success = behaviorAnalyticsSchema.parse(
      await read(
        "behavior/events" +
          query.replace("payment_failed", "purchase").replace("property:reason", "country"),
      ),
    );
    expect(success.properties.some((p) => p.name === "reason")).toBe(false);
  });

  it("applies category filters to totals, raw samples and session drill-downs", async () => {
    const query = "?eventKind=custom&eventName=purchase&q=attributes.category:outdoor";
    const data = behaviorAnalyticsSchema.parse(await read("behavior/events" + query));
    expect(data.properties.find((p) => p.name === "category")?.topValues).toEqual([
      { value: "outdoor", events: data.totals.events },
    ]);
    const { samples } = behaviorSamplesSchema.parse(await read("behavior/events/samples" + query));
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.every((s) => s.attributes.category === "outdoor")).toBe(true);
    const timeline = sessionTimelineSchema.parse(
      await read("behavior/sessions/" + samples[0].sessionId),
    );
    expect(timeline.events.find((e) => e.eventId === samples[0].eventId)?.attributes).toEqual(
      samples[0].attributes,
    );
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

describe("Playground links and settings", () => {
  it("resolves a short issue link to an existing issue and preserves known fingerprints", async () => {
    const { issues } = issuesResponseSchema.parse(await read("issues"));
    expect(issues.map((i) => i.fingerprint)).toContain(demoIssueParams("123").fingerprint);
    expect(demoIssueParams(issues[1].fingerprint)).toEqual({
      projectId: project.id,
      fingerprint: issues[1].fingerprint,
    });
  });
  it("serves authentication, cleanup, and parseable source map metadata", async () => {
    expect(await respond("/api/v1/auth/methods").json()).toEqual({ local: true, providers: [] });
    expect(await respond("/api/v1/admin/emergency-cleanup/jobs/latest").json()).toEqual({
      job: null,
    });
    const { releases } = await read("releases");
    const { artifacts } = await read("releases/" + releases[0].id + "/artifacts");
    expect(artifactSchema.array().parse(artifacts).length).toBeGreaterThan(0);
  });
  it.each([
    ["ios", "attributes.device.model"],
    ["android", "attributes.device.model"],
    ["react-native", "attributes.device.model"],
    ["wechat-miniprogram", "attributes.tag.wx.scene"],
    ["wechat-miniprogram", "attributes.tag.wx.version"],
    ["wechat-miniprogram", "attributes.tag.wx.library"],
  ])("matches a suggested %s session value for %s", async (platform, field) => {
    const id = examples.find(({ item }) => item.sdkPlatform === platform)!.item.id;
    const root = "/api/v1/projects/" + id;
    const { values } = await respond(
      root + "/search/values?dataset=sessions&field=" + field,
    ).json();
    expect(values.length).toBeGreaterThan(0);
    const query = encodeURIComponent(field + ":" + JSON.stringify(values[0].value));
    const { sessions } = sessionsResponseSchema.parse(
      await respond(root + "/behavior/sessions?q=" + query).json(),
    );
    expect(sessions.length).toBeGreaterThan(0);
    const missing = sessionsResponseSchema.parse(
      await respond(root + "/behavior/sessions?q=" + field + ":not-a-real-value").json(),
    );
    expect(missing.sessions).toHaveLength(0);
  });
  it.each([
    ["logs", "items", "attributes.tag.wx.version"],
    ["issues", "issues", "attributes.tag.wx.scene"],
    ["apis", "endpoints", "route"],
  ])("uses platform values for %s filters", async (dataset, key, field) => {
    const id = examples.find(({ item }) => item.sdkPlatform === "wechat-miniprogram")!.item.id;
    const root = "/api/v1/projects/" + id + "/";
    const { values } = await respond(
      root + "search/values?dataset=" + dataset + "&field=" + field,
    ).json();
    const query = async (value?: string) => {
      const q = value ? encodeURIComponent(field + ":" + value) : "";
      const page = await respond(root + dataset + "?q=" + q).json();
      return dataset === "logs" ? page.total : page[key].length;
    };
    const result = await query(values[0].value);
    expect(result).toBeGreaterThan(0);
    expect(result).toBeLessThan(await query());
    expect(await query("not-a-real-value")).toBe(0);
  });
  it("returns nonnegative counts even for the last route suggestion", async () => {
    const { values } = await read("search/values?dataset=sessions&field=route");
    expect(values.length).toBeGreaterThan(9);
    for (const row of values) expect(row.count).toBeGreaterThanOrEqual(0);
  });
  it("never probes or directs credentials to the public playground", async () => {
    vi.stubEnv("VITE_DEMO_MODE", "true");
    const fetch = vi.spyOn(globalThis, "fetch");
    try {
      expect(await probeMCPEndpoint()).toBe("preview");
      expect(fetch).not.toHaveBeenCalled();
      const host = "https://openrum.dev";
      for (const command of [
        claudeCodeMCPCommand(host),
        cursorMCPConfig(host),
        quickStartSnippet(host, project.id),
        cliQuickStartSnippet(host, project.id),
      ]) {
        expect(command).toContain("https://openrum.example.com");
        expect(command).not.toContain(host);
      }
    } finally {
      fetch.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});

async function linkedEvent(row: { sessionId?: string; eventId: string; timestamp: string }) {
  const result = sessionTimelineSchema.parse(await read("behavior/sessions/" + row.sessionId));
  expect(result.session.sessionId).toBe(row.sessionId);
  const event = result.events.find((e) => e.eventId === row.eventId);
  expect(event?.timestamp).toEqual(row.timestamp);
  return event;
}
describe("Playground sample identity", () => {
  it("keeps the same payment identity after filtering, and replays it in a fresh session timeline", async () => {
    const path =
      "behavior/events/samples?from=2026-12-07T00:20:00Z&to=2026-12-14T00:20:00Z&eventName=payment_failed";
    const all = behaviorSamplesSchema.parse(await read(path)).samples;
    const original = all.find((s) => s.timestamp === "2026-12-13T23:56:40.000Z")!;
    const filtered = behaviorSamplesSchema.parse(
      await read(path + "&q=attributes.psp:PayPal&environment=staging"),
    ).samples;
    expect(all.indexOf(original)).toBeGreaterThan(0);
    expect(filtered[0]).toEqual(original);
    const session = sessionTimelineSchema.parse(
      await read("behavior/sessions/" + original.sessionId),
    );
    expect(session.session.visitorId).toEqual(original.visitorId);
    expect(session.events.find((e) => e.eventId === original.eventId)).toMatchObject({
      title: "payment_failed",
      timestamp: original.timestamp,
      attributes: original.attributes,
      environment: "staging",
    });
  });

  it("keeps endpoint, status and duration across simultaneous API and resource investigations", async () => {
    const api = apiSamplesSchema
      .parse(await read("apis/samples?method=GET&url=/api/products&environment=staging"))
      .samples.find((s) => s.status === 200)!;
    const other = apiSamplesSchema.parse(await read("apis/samples?method=POST&url=/api/checkout"))
      .samples[0];
    const { resources } = resourceListSchema.parse(await read("resources?search=runner"));
    const path = "resources/samples?url=" + encodeURIComponent(resources[0].url);
    const image = resourceSamplesSchema.parse(await read(path + "&sample=failed")).samples[0];
    const slow = resourceSamplesSchema.parse(await read(path + "&sample=slow")).samples[0];
    expect(new Set([api, other, image, slow].map((s) => s.sessionId)).size).toBe(4);
    expect(await linkedEvent(api)).toMatchObject({
      kind: "api",
      environment: "staging",
      apiMethod: "GET",
      apiUrl: api.url,
      apiStatus: 200,
      durationMs: api.durationMs,
      pageUrl: api.pageUrl,
    });
    expect(await linkedEvent(other)).toMatchObject({ apiMethod: "POST", apiUrl: other.url });
    expect(await linkedEvent(image)).toMatchObject({
      kind: "resource",
      resourceType: "image",
      resourceUrl: image.url,
      resourceSuccess: false,
      resourceStatus: 503,
      durationMs: image.durationMs,
    });
    expect(await linkedEvent(slow)).toMatchObject({
      resourceSuccess: true,
      resourceCacheHit: false,
    });
  });
  it("reconstructs the selected behavior and vital rather than a default event", async () => {
    const purchase = behaviorSamplesSchema.parse(
      await read("behavior/events/samples?eventKind=custom&eventName=purchase"),
    ).samples[3];
    const inp = performanceResponseSchema.parse(
      await read("performance?route=/checkout&metric=INP"),
    ).detail!.samples[3];
    expect(await linkedEvent(purchase)).toMatchObject({
      kind: "custom",
      title: "purchase",
      attributes: purchase.attributes,
    });
    expect(await linkedEvent(inp)).toMatchObject({
      kind: "web_vital",
      metricName: "INP",
      metricValue: inp.value,
      pageUrl: inp.pageUrl,
    });
  });

  it("includes web and mobile projects in Acme Commerce with valid mobile performance data", async () => {
    const { projects } = await respond(`/api/v1/organizations/${organization.id}/projects`).json();
    const platforms = projects.map((p: { sdkPlatform: string }) => p.sdkPlatform);
    expect(platforms).toEqual(
      expect.arrayContaining([
        "react",
        "ios",
        "android",
        "react-native",
        "harmonyos",
        "flutter",
        "wechat-miniprogram",
      ]),
    );

    for (const platform of [
      "ios",
      "android",
      "react-native",
      "harmonyos",
      "flutter",
      "wechat-miniprogram",
    ] as const) {
      const mobileProject = projects.find(
        (p: { sdkPlatform: string }) => p.sdkPlatform === platform,
      );
      expect(mobileProject).toBeDefined();
      expect(mobileProject.allowedOrigins).toEqual([]);

      const currentUrl = `/api/v1/projects/${mobileProject.id}/mobile-performance?from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z`;
      const prevUrl = `/api/v1/projects/${mobileProject.id}/mobile-performance?from=2026-11-09T00:00:00Z&to=2026-11-10T00:00:00Z&view=comparison`;
      const current = mobilePerformanceResponseSchema.parse(await respond(currentUrl).json());
      const previous = mobilePerformanceResponseSchema.parse(await respond(prevUrl).json());

      expect(current.routes.length).toBeGreaterThan(0);
      expect(previous.routes).toEqual([]);
      expect(previous.releases).toBeUndefined();
      expect(current.releases?.length).toBeGreaterThan(0);
      if (
        platform === "flutter" ||
        platform === "react-native" ||
        platform === "wechat-miniprogram"
      ) {
        const android = mobilePerformanceResponseSchema.parse(
          await respond(currentUrl + "&os=Android").json(),
        );
        expect(android.summary.appStartWarm.samples).toBe(0);
        expect(android.releases?.[0].sessions).toBeGreaterThan(0);
        expect(android.releases?.[0].sessions).toBeLessThan(current.releases![0].sessions!);
        expect(android.releases?.[0].metrics.ttid.p75).not.toEqual(
          current.releases?.[0].metrics.ttid.p75,
        );
      }
      expect(current.summary.appStartCold.p75).not.toEqual(previous.summary.appStartCold.p75);

      const routeName = current.routes[1].route;
      const detailRes = mobilePerformanceResponseSchema.parse(
        await respond(`${currentUrl}&route=${encodeURIComponent(routeName)}&metric=TTID`).json(),
      );
      expect(detailRes.releases).toBeUndefined();
      expect(detailRes.detail).toBeDefined();
      expect(detailRes.detail!.distribution.length).toBeGreaterThan(0);
      expect(detailRes.detail!.deviceModels.length).toBeGreaterThan(0);
      expect(detailRes.detail!.releases[0].firstSeen).toBeTruthy();
      expect(detailRes.detail!.samples.length).toBeGreaterThan(0);

      const sampleSessionId = detailRes.detail!.samples[0].sessionId!;
      const timeline = sessionTimelineSchema.parse(
        await respond(
          `/api/v1/projects/${mobileProject.id}/behavior/sessions/${sampleSessionId}`,
        ).json(),
      );
      if (platform === "wechat-miniprogram") {
        const all = experienceSchema.parse(
          await respond(currentUrl + "&view=wechat").json(),
        ).wechat;
        const scan = experienceSchema.parse(
          await respond(currentUrl + "&view=wechat&scene=1011&wechatVersion=8.0.55").json(),
        ).wechat;
        expect(scan.find((row) => row.dimension === "total")!.visitors).toBeLessThan(
          all.find((row) => row.dimension === "total")!.visitors,
        );
        expect(scan.filter((row) => row.dimension === "scene").map((row) => row.value)).toEqual([
          "1011",
        ]);
        expect(["iOS", "Android", "HarmonyOS", "macOS"]).toContain(timeline.session.os);
        const issueList = await respond(
          `/api/v1/projects/${mobileProject.id}/issues?from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z`,
        ).json();
        expect(issueList.facets.browsers).toEqual([]);
        expect(issueList.facets.releases[0].value).toMatch(/^wxmp@/);
      } else if (platform === "flutter" || platform === "harmonyos") {
        if (platform === "harmonyos") expect(timeline.session.os).toBe("HarmonyOS");
        else {
          expect(["Android", "iOS", "HarmonyOS"]).toContain(timeline.session.os);
          const harmony = mobilePerformanceResponseSchema.parse(
            await respond(
              currentUrl + "&route=" + encodeURIComponent(routeName) + "&metric=TTID&os=HarmonyOS",
            ).json(),
          );
          expect(harmony.detail!.samples[0]).toMatchObject({
            os: "HarmonyOS",
            deviceModel: "HUAWEI Mate 70",
          });
        }
        const base = `/api/v1/projects/${mobileProject.id}`;
        const range = "?from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z";
        const list = await respond(base + "/issues" + range).json();
        const { events } = issueEventsResponseSchema.parse(
          await respond(`${base}/issues/${list.issues[0].fingerprint}/events${range}`).json(),
        );
        const event = await respond(`${base}/events/${events[0].eventId}`).json();
        expect(event.projectId).toBe(mobileProject.id);
        if (platform === "harmonyos") {
          expect(event.originalStack).toContain(".ets:");
          expect(event.errorMechanism).toBe("arkts.manual");
          expect(event.os).toBe("HarmonyOS");
        } else {
          expect(event.originalStack).toMatch(/^#0 .*package:shop\/.*\.dart:/);
          expect(event.errorMechanism).toMatch(/^flutter\./);
        }
        expect(event.mappedStack).toBeUndefined();
        expect(event.pageUrl).toMatch(/^app:\/\/com.acme.shop\//);
      } else if (platform === "react-native") {
        expect(["iOS", "Android"]).toContain(timeline.session.os);

        const issueList = await respond(
          `/api/v1/projects/${mobileProject.id}/issues?from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z`,
        ).json();
        expect(issueList.facets.browsers).toEqual([]);
        expect(issueList.facets.releases[0].value).toMatch(/^rn@/);

        const fp = issueList.issues[0].fingerprint;
        const { events: rnEvents } = issueEventsResponseSchema.parse(
          await respond(
            `/api/v1/projects/${mobileProject.id}/issues/${encodeURIComponent(fp)}/events?from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z`,
          ).json(),
        );
        expect(rnEvents[0].device?.model).toBeTruthy();
        expect(rnEvents[0].app?.package_name).toBe("com.acme.shop");
        expect(rnEvents[0].browser).toBeUndefined();

        const rnEventDetail = await respond(
          `/api/v1/projects/${mobileProject.id}/events/${encodeURIComponent(rnEvents[0].eventId)}`,
        ).json();
        expect(rnEventDetail.eventId).toBe(rnEvents[0].eventId);
        expect(rnEventDetail.projectId).toBe(mobileProject.id);
        expect(rnEventDetail.app?.package_name).toBe("com.acme.shop");

        const rnIssueTimeline = sessionTimelineSchema.parse(
          await respond(
            `/api/v1/projects/${mobileProject.id}/behavior/sessions/${encodeURIComponent(rnEvents[0].sessionId)}`,
          ).json(),
        );
        expect(rnIssueTimeline.session.sessionId).toBe(rnEvents[0].sessionId);

        const tags = await respond(
          `/api/v1/projects/${mobileProject.id}/issues/${encodeURIComponent(fp)}/tags?from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z`,
        ).json();
        const tagFields = tags.map((t: { field: string }) => t.field);
        expect(tagFields).toEqual(
          expect.arrayContaining(["os", "dist", "attributes.device.model"]),
        );
      } else {
        expect(timeline.session.os).toBe(platform === "ios" ? "iOS" : "Android");
      }
      expect(timeline.session.browser).toBe("");
    }
  });

  it("serves interactive error-driven Session Replay fixtures for Web sessions only", async () => {
    const replayPage = sessionsResponseSchema.parse(await read("behavior/sessions?signal=replay"));
    expect(replayPage.sessions.length).toBeGreaterThan(0);
    expect(replayPage.sessions.every((s) => s.hasReplay && s.errors > 0)).toBe(true);

    const target = replayPage.sessions[0]!;
    const timeline = sessionTimelineSchema.parse(
      await read("behavior/sessions/" + target.sessionId),
    );
    expect(timeline.availability.replay).toBe(true);
    expect(timeline.replay?.segmentCount).toBe(2);

    const replay = sessionReplaySchema.parse(await read(`sessions/${target.sessionId}/replay`));
    expect(replay.storageState).toBe("ready");
    expect(replay.segments).toHaveLength(2);
    expect(replay.segments[0]!.hasFullSnapshot).toBe(true);

    const seg0 = (await read(`sessions/${target.sessionId}/replay/segments/0`)) as Array<{
      type: number;
    }>;
    const seg1 = (await read(`sessions/${target.sessionId}/replay/segments/1`)) as Array<{
      type: number;
    }>;
    expect(seg0.some((e) => e.type === 2)).toBe(true);
    expect(seg1.some((e) => e.type === 3)).toBe(true);

    const { projects } = await respond(`/api/v1/organizations/${organization.id}/projects`).json();
    const mobileProject = projects.find((p: { sdkPlatform: string }) => p.sdkPlatform === "ios");
    const mobileReplays = sessionsResponseSchema.parse(
      await respond(`/api/v1/projects/${mobileProject.id}/behavior/sessions?signal=replay`).json(),
    );
    expect(mobileReplays.sessions).toHaveLength(0);
  });
});

it("keeps React Native cohorts, issue samples and pre-crash warnings linked in Playground", async () => {
  const rn =
    "/api/v1/projects/" +
    examples.find((x) => x.item.sdkPlatform === "react-native")!.item.id +
    "/";
  const window = "from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z";
  const fetchDemo = async (path: string) => respond(rn + path).json();
  const endpoint = "mobile-performance?" + window;
  const { native } = nativeOverviewSchema.parse(await fetchDemo(endpoint + "&view=native"));
  expect(native.androidSessions).toBeLessThan(native.sessions);
  expect(native.trend.reduce((n, row) => n + row.crashedSessions, 0)).toBe(native.crashedSessions);
  expect((await fetchDemo(endpoint + "&view=native-marker")).nativeMarker).toBeTruthy();
  const builds = mobilePerformanceResponseSchema.parse(await fetchDemo(endpoint)).nativeBuilds!;
  expect(builds.reduce((sum, row) => sum + row.sessions, 0)).toBe(native.sessions);
  for (const [category, expected] of Object.entries({
    js: undefined,
    anr: "ANR",
    oom: "OOM",
    crash: "crash",
  })) {
    const query = window + "&q=error.kind:" + category;
    const { issues } = issuesResponseSchema.parse(await fetchDemo("issues?" + query));
    expect(issues.length).toBeGreaterThan(0);
    for (const issue of issues) {
      const { events } = issueEventsResponseSchema.parse(
        await fetchDemo("issues/" + issue.fingerprint + "/events?" + query),
      );
      const event = eventDetailSchema.parse(await fetchDemo("events/" + events[0].eventId));
      expect(event.errorType).toBe(issue.errorType);
      expect(nativeDiagnosis(event.errorMechanism)).toBe(expected);
      if (!expected) continue;
      const timeline = sessionTimelineSchema.parse(
        await fetchDemo("behavior/sessions/" + event.sessionId),
      );
      expect(timeline.session.os).toBe(event.os);
      expect(timeline.events.find((e) => e.eventId === event.eventId)?.errorMechanism).toBe(
        event.errorMechanism,
      );
      expect(priorMemoryWarnings(timeline.events, event.timestamp)).toBe(
        expected === "OOM" ? 1 : 0,
      );
    }
  }
});
