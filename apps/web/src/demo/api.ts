import { readOrganizationPreference } from "@/lib/projects/currentOrganization";
import { readRecentProjectId, selectProject } from "@/lib/projects/currentProject";
import { activeTags } from "@/features/issues/tagLabels";
import { tr } from "@/i18n";
import "./links";
import { toast } from "sonner";
import catalog from "../../../../internal/catalog/testdata/catalog.golden.json";
import { buildCatalogMock, buildOverviewMock } from "@/features/dashboard/mockDashboard";
import { mockIssues, mockIssueDetail, mockIssueOverview } from "@/features/issues/mockIssues";
import { mockAPIs, ENDPOINTS, RELEASES } from "@/features/apis/mockApis";
import { mockPerformance } from "@/features/performance/mockPerformance";
import { defaultAPIFilters } from "@/lib/api/apis";
import { defaultPerformanceFilters } from "@/lib/api/performance";
import { parseIssueFilters } from "@/lib/api/issues";
import type { MetricsShape } from "@/lib/api/metricsQuery";
import { TIME_SERIES_MAX_POINTS } from "@/lib/charts/timeSeries";
import { apiSamples, vitalSample, vitalRoutes } from "./samples";
import { alerts } from "./alerts";
import { events, funnel, paths, retention, samples } from "./analytics";
import {
  adaptMobileIssueDetail,
  adaptMobileIssueOverview,
  adaptMobileIssuesResponse,
  issueDimensions,
  issueEvent,
  issueEvents,
  logs,
  sessions,
  timeline,
} from "./activity";
import { demoSessionReplay, demoSessionReplaySegment } from "./replay";
import { resources } from "./resources";
import { realtimeDemo } from "./realtime";
import { mockWeChatExperience, mockMobilePerformance, mockNativeHealth } from "./mobilePerformance";
import { settings, saveDemoFilters, createDemoProject, listDemoProjects } from "./settings";
import {
  organizations,
  user,
  examples,
  profile,
  project,
  members,
  range,
  browsers,
  countries,
  routes,
  matches,
  demoPlatformKind,
  MOBILE_DEMO_SPECS,
  clientAttributeOptions,
  mapNativeRoute,
} from "./storefront";

function apiSource(kind: ReturnType<typeof demoPlatformKind>) {
  if (kind === "web") return { endpoints: ENDPOINTS, releases: RELEASES };
  return {
    endpoints: ENDPOINTS.map((e) => ({
      ...e,
      routes: e.routes.map((route) => mapNativeRoute(route, kind) ?? route),
    })),
    releases: [...MOBILE_DEMO_SPECS[kind].releases],
  };
}

export function playgroundProjectId(sdk?: string | null) {
  const requested = sdk && examples.find(({ item }) => item.sdkPlatform === sdk);
  if (requested) return requested.item.id;
  const preferred = readOrganizationPreference(user.userId);
  const org =
    organizations.find(({ id }) => id === preferred) ??
    organizations.find(({ id }) => readRecentProjectId(id)) ??
    organizations[0];
  return selectProject(listDemoProjects(org.id), org.id)?.id ?? project.id;
}

export function demoIssueParams(id: string) {
  const { issues } = mockIssues(parseIssueFilters(project.id, new URLSearchParams()), members);
  const issue = issues.find((row) => row.fingerprint === id) ?? issues[0];
  return { projectId: project.id, fingerprint: issue.fingerprint };
}

function seriesFor(q: URLSearchParams, id: string) {
  const { filters, buckets, intervalSeconds, scale } = range(q, id);
  const { phase, errors, latency } = profile(id);
  return {
    filters,
    series: {
      buckets,
      intervalSeconds,
      count: buckets.length,
      volume: (scale * 24) / buckets.length,
      phase,
      errors,
      latency,
    },
  };
}

function projectSummaries(orgId?: string) {
  const hour = 3_600_000;
  const now = Date.now();
  const cutoff = Math.floor(now / hour) * hour;
  const from = new Date(cutoff - 24 * hour).toISOString();
  const to = new Date(cutoff).toISOString();
  const query = new URLSearchParams({ from, to });
  const summaries = Object.fromEntries(
    listDemoProjects(orgId).map(({ id }) => {
      if (!examples.some((e) => e.item.id === id))
        return [
          id,
          {
            hasData: false,
            pageViews: 0,
            uniqueUsers: 0,
            errorEvents: 0,
            latestReceivedAt: null,
            series: [],
          },
        ];
      const { filters, series } = seriesFor(query, id);
      const overview = buildOverviewMock(filters, TIME_SERIES_MAX_POINTS, series);
      return [
        id,
        {
          hasData: true,
          pageViews: overview.kpis.pageViews.value,
          uniqueUsers: overview.kpis.uniqueUsers.value,
          errorEvents: overview.kpis.errorRate.numeratorSamples,
          // Reporting freshness is independent of the last complete chart bucket.
          latestReceivedAt: new Date(now - Math.round(24000 / profile(id).volume)).toISOString(),
          series: overview.series.map((point) => ({
            bucket: point.bucket,
            errorEvents: point.errorRate.numeratorSamples,
          })),
        },
      ];
    }),
  );
  return { from, to, intervalSeconds: hour / 1000, receptionAvailable: true, summaries };
}

function read(path: string, q: URLSearchParams, id = project.id, orgId?: string): unknown {
  const [area, detail, action] = path.split("/");
  if (area === "projects")
    return detail === "summary" ? projectSummaries(orgId) : settings(path, q, id, orgId);
  const { filters, series } = seriesFor(q, id);
  const config = profile(id);
  const issueFilters = () => ({
    ...parseIssueFilters(id, q),
    eventScale: config.volume * config.errors,
  });
  switch (area) {
    case "overview": {
      const overview = buildOverviewMock(filters, TIME_SERIES_MAX_POINTS, series);
      overview.topIssues = mockIssues(issueFilters(), members).issues.slice(0, 4);
      return overview;
    }
    case "metrics": {
      if (detail === "catalog") return catalog;
      const groups = q.getAll("group");
      const dimension = q.get("dimension");
      const kind = demoPlatformKind(id);
      if (
        !groups.length &&
        (kind === "wechat-miniprogram" || kind === "flutter" || kind === "harmonyos")
      ) {
        const spec = MOBILE_DEMO_SPECS[kind];
        if ((kind === "flutter" || kind === "harmonyos") && dimension === "device")
          groups.push("Mobile", "Tablet");
        if (dimension === "route") groups.push(...spec.routes);
        if (dimension === "release") groups.push(...spec.releases);
      }
      return buildCatalogMock(
        {
          ...filters,
          metrics: q.getAll("metric"),
          shape: q.get("shape") as MetricsShape,
          dimension: q.get("dimension") ?? undefined,
          measurement: q.get("measurement") ?? undefined,
          filters: Object.fromEntries(q),
          groups,
          maxPoints: TIME_SERIES_MAX_POINTS,
          topN: Number(q.get("topN")),
          compare: q.has("compare"),
          sparkline: q.has("sparkline"),
          sort: q.get("sort") ?? undefined,
          order: q.get("order") === "asc" ? "asc" : "desc",
          stack: q.get("stack") === "dimension" ? "dimension" : undefined,
        },
        undefined,
        series,
      );
    }
    case "issues": {
      const issue = issueFilters();
      if (!detail) return adaptMobileIssuesResponse(mockIssues(issue, members), id);
      if (detail === "overview")
        return adaptMobileIssueOverview(mockIssueOverview(issue, members), id);
      const selected = [...activeTags(issue)];
      if (!action && !selected.length)
        return adaptMobileIssueDetail(mockIssueDetail(issue, detail, members), id);
      const all = issueEvents(issue, detail);
      const events = all.filter((event) => {
        const dimensions = issueDimensions(event);
        return selected.every(
          ([key, value]) => !dimensions.has(key) || dimensions.get(key) === value,
        );
      });
      if (action === "events") return { events };
      const result = adaptMobileIssueDetail(
        mockIssueDetail(
          { ...issue, eventScale: (issue.eventScale * events.length) / Math.max(all.length, 1) },
          detail,
          members,
        ),
        id,
      );
      if (action === "tags") {
        const groups = new Map<string, Map<string, number>>();
        events.forEach((event) => {
          for (const [key, value] of issueDimensions(event)) {
            if (!value) continue;
            const counts = groups.get(key) ?? new Map<string, number>();
            counts.set(value, (counts.get(value) ?? 0) + 1);
            groups.set(key, counts);
          }
        });
        return Array.from(groups, ([field, counts]) => ({
          field,
          values: Array.from(counts, ([value, n]) => ({
            value,
            events: Math.round((result.issue.events * n) / events.length),
          })).sort((a, b) => b.events - a.events),
        }));
      }
      return result;
    }
    case "events":
      return issueEvent(detail);
    case "mobile-performance":
      if (q.get("view") === "wechat") return mockWeChatExperience(q, id);
      if (
        demoPlatformKind(id) === "react-native" &&
        ["native", "native-marker"].includes(q.get("view") ?? "")
      )
        return mockNativeHealth(q, id);
      return mockMobilePerformance(q, id);
    case "performance": {
      const result = mockPerformance(
        defaultPerformanceFilters(id, q),
        config,
        q.get("view") === "comparison" ? "previous" : "current",
      );
      const { detail: page } = result;
      if (page)
        page.samples = vitalRoutes.some((r) => r.route === page.route)
          ? page.samples.map((s, i) =>
              vitalSample(page.route, page.metric, i, filters.environment, s.timestamp),
            )
          : [];
      return result;
    }
    case "apis": {
      const api = defaultAPIFilters(id, q);
      if (!detail) {
        const source = apiSource(demoPlatformKind(id));
        return mockAPIs(
          api,
          (endpoint) =>
            matches(q, {
              endpoint: endpoint.url,
              method: endpoint.method,
              route: endpoint.routes.join(","),
              release: source.releases.join(","),
            }),
          config.volume,
          source,
        );
      }
      return apiSamples(
        api,
        q.get("user") ?? "",
        q.get("sample") ?? "recent",
        Number(q.get("slowAboveMs")),
        config.volume,
      );
    }
    case "resources":
      return resources(q, detail, id);
    case "realtime":
      return realtimeDemo(detail, q, id);
    case "logs":
      return logs(q, id);
    case "sessions": {
      const parts = path.split("/");
      // GET /api/v1/projects/{id}/sessions/{sessionId}/replay
      if (detail && action === "replay" && parts.length === 3) {
        return demoSessionReplay(id, timeline(q, detail, id));
      }
      // GET /api/v1/projects/{id}/sessions/{sessionId}/replay/segments/{seq}
      if (detail && action === "replay" && parts[3] === "segments" && parts[4] !== undefined) {
        const seq = Number(parts[4]);
        if (!Number.isInteger(seq) || seq < 0) return undefined;
        return demoSessionReplaySegment(id, timeline(q, detail, id), seq);
      }
      break;
    }
    case "behavior":
      switch (detail) {
        case "events":
          return action === "samples" ? samples(q) : events(q, id);
        case "sessions":
          return action ? timeline(q, action, id) : sessions(q, id);
        case "paths":
          return paths(q, id);
        case "retention":
          return retention(q);
      }
      break;
    case "search": {
      const kind = demoPlatformKind(id);
      const mobileSpec = kind === "web" ? null : MOBILE_DEMO_SPECS[kind];
      const options: Record<string, string[]> = {
        country: countries,
        route: mobileSpec ? [...mobileSpec.routes] : routes,
        browser: mobileSpec ? [] : browsers,
        os:
          kind === "flutter"
            ? ["iOS", "Android", "HarmonyOS"]
            : kind === "react-native"
              ? ["iOS", "Android"]
              : kind === "wechat-miniprogram"
                ? ["iOS", "Android", "HarmonyOS", "macOS", "Windows"]
                : kind === "harmonyos"
                  ? ["HarmonyOS"]
                  : kind === "ios"
                    ? ["iOS"]
                    : kind === "android"
                      ? ["Android"]
                      : ["macOS", "Windows", "iOS", "Android"],
        dist:
          kind === "react-native"
            ? ["ios-240", "android-240"]
            : kind === "wechat-miniprogram"
              ? []
              : mobileSpec
                ? [`${kind}-380`]
                : [],
        release: mobileSpec ? [...mobileSpec.releases] : ["web@2.14.3", "web@2.14.2", "web@2.14.1"],
        device: mobileSpec ? ["mobile", "tablet"] : ["mobile", "desktop", "tablet"],
        level: ["info", "warn", "error", "debug"],
        logger: ["checkout", "payments", "inventory", "catalog"],
        method: ["GET", "POST", "PUT"],
        attributes: ["sku", "currency", "region"],
        "user.id": ["C-84302", "C-84303", "C-84304"],
      };
      const field = q.get("field") ?? "";
      if (q.get("dataset") === "apis") {
        const { endpoints, releases } = apiSource(kind);
        options.route = [...new Set(endpoints.flatMap((e) => e.routes))];
        options.endpoint = [...new Set(endpoints.map((e) => e.url))];
        options.release = releases;
      }
      const values = clientAttributeOptions(kind)[field] ?? options[field] ?? [];
      return {
        values: values
          .filter((v) => v.toLowerCase().includes(q.get("contains")?.toLowerCase() ?? ""))
          .map((value, i) => ({ value, count: Math.round(752 * 0.84 ** i) })),
      };
    }
    default:
      return settings(path, q, id, orgId);
  }
}

// Fail closed. No demo request, including a future write, can reach a backend.
export function respond(input: string, init: RequestInit = {}): Response {
  const { pathname, searchParams } = new URL(input, "https://demo.invalid");
  const projectId = /^\/api\/v1\/projects\/([^/]+)/.exec(pathname)?.[1];
  const current = listDemoProjects().find((item) => item.id === projectId);
  const orgId = /^\/api\/v1\/organizations\/([^/]+)/.exec(pathname)?.[1] ?? current?.organizationId;
  if ((projectId && !current) || (orgId && !organizations.some((org) => org.id === orgId))) {
    return missing();
  }
  const path = pathname
    .replace(/^\/api\/v1\//, "")
    .replace(/^(projects|organizations)\/[^/]+\/?/, "");
  const method = init.method ?? "GET";
  if (path === "console-monitoring") return new Response(null, { status: 204 });
  if (method === "POST" && path === "behavior/funnels/query")
    return Response.json(funnel(JSON.parse(String(init.body)), projectId));
  if (method === "POST" && orgId && path === "projects") {
    return Response.json(createDemoProject(orgId, JSON.parse(String(init.body))), { status: 201 });
  }
  if (method === "PUT" && projectId && path === "filters") {
    return Response.json(saveDemoFilters(projectId, JSON.parse(String(init.body))));
  }
  const result = alerts(path, method, init, orgId, projectId);
  if (result !== undefined) return Response.json(result);
  if (method !== "GET") {
    const message = tr("在线体验不会保存此操作。请在自托管实例中使用此功能。");
    toast.info(message, { id: "demo-read-only" });
    return Response.json({ error: { code: "DEMO_READ_ONLY", message } }, { status: 403 });
  }
  const data = read(path, searchParams, projectId, orgId);
  return data === undefined ? missing() : Response.json(data);
}
function missing() {
  return Response.json(
    { error: { code: "DEMO_NOT_FOUND", message: tr("演示数据中没有此记录。") } },
    { status: 404 },
  );
}
