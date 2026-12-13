import { tr } from "@/i18n";
import "./links";
import { toast } from "sonner";
import catalog from "../../../../internal/catalog/testdata/catalog.golden.json";
import { buildCatalogMock, buildOverviewMock } from "@/features/dashboard/mockDashboard";
import { mockIssues, mockIssueDetail, mockIssueOverview } from "@/features/issues/mockIssues";
import { mockAPIs } from "@/features/apis/mockApis";
import { mockPerformance } from "@/features/performance/mockPerformance";
import { defaultAPIFilters } from "@/lib/api/apis";
import { defaultPerformanceFilters } from "@/lib/api/performance";
import { parseIssueFilters } from "@/lib/api/issues";
import type { MetricsShape } from "@/lib/api/metricsQuery";
import { TIME_SERIES_MAX_POINTS } from "@/lib/charts/timeSeries";
import { apiSamples, vitalSample, vitalRoutes } from "./samples";
import { alerts } from "./alerts";
import { events, funnel, paths, retention, samples } from "./analytics";
import { issueEvent, issueEvents, logs, sessions, timeline } from "./activity";
import { resources } from "./resources";
import { settings, saveDemoFilters, createDemoProject, listDemoProjects } from "./settings";
import {
  organization,
  project,
  members,
  range,
  browsers,
  countries,
  routes,
  matches,
} from "./storefront";

export function demoIssueParams(id: string) {
  const { issues } = mockIssues(parseIssueFilters(project.id, new URLSearchParams()), members);
  const issue = issues.find((row) => row.fingerprint === id) ?? issues[0];
  return { projectId: project.id, fingerprint: issue.fingerprint };
}

function read(path: string, q: URLSearchParams, projectId?: string): unknown {
  const id = project.id;
  const [area, detail, action] = path.split("/");
  const { filters, buckets, intervalSeconds, scale } = range(q);
  const series = {
    buckets,
    intervalSeconds,
    count: buckets.length,
    volume: (scale * 24) / buckets.length,
  };
  switch (area) {
    case "overview": {
      const overview = buildOverviewMock(filters, TIME_SERIES_MAX_POINTS, series);
      overview.topIssues = mockIssues(parseIssueFilters(id, q), members).issues.slice(0, 4);
      return overview;
    }
    case "projects": {
      if (detail !== "summary") return settings(path, q, projectId);
      const hour = 3_600_000;
      const cutoff = Math.floor(Date.now() / hour) * hour;
      const complete = range(
        new URLSearchParams({
          from: new Date(cutoff - 24 * hour).toISOString(),
          to: new Date(cutoff).toISOString(),
        }),
      );
      const overview = buildOverviewMock(complete.filters, TIME_SERIES_MAX_POINTS, {
        buckets: complete.buckets,
        intervalSeconds: complete.intervalSeconds,
        count: complete.buckets.length,
        volume: 1,
      });
      const errorHours = overview.series.map((point) => ({
        bucket: point.bucket,
        errorEvents: point.errorRate.numeratorSamples,
      }));
      const empty = {
        hasData: false,
        pageViews: 0,
        uniqueUsers: 0,
        errorEvents: 0,
        latestReceivedAt: null,
        series: [],
      };
      const storefront = {
        hasData: true,
        pageViews: overview.kpis.pageViews.value,
        uniqueUsers: overview.kpis.uniqueUsers.value,
        errorEvents: errorHours.reduce((sum, point) => sum + point.errorEvents, 0),
        latestReceivedAt: overview.freshness.latestReceivedAt,
        series: errorHours,
      };
      return {
        from: overview.from,
        to: overview.to,
        intervalSeconds: overview.intervalSeconds,
        receptionAvailable: true,
        summaries: Object.fromEntries(
          listDemoProjects().map((item) => [item.id, item.id === id ? storefront : empty]),
        ),
      };
    }
    case "metrics": {
      if (detail === "catalog") return catalog;
      return buildCatalogMock(
        {
          ...filters,
          metrics: q.getAll("metric"),
          shape: q.get("shape") as MetricsShape,
          dimension: q.get("dimension") ?? undefined,
          measurement: q.get("measurement") ?? undefined,
          filters: Object.fromEntries(q),
          groups: q.getAll("group"),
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
      const issue = parseIssueFilters(id, q);
      if (!detail) return mockIssues(issue, members);
      if (detail === "overview") return mockIssueOverview(issue, members);
      if (action === "events") return { events: issueEvents(issue, detail) };
      return mockIssueDetail(issue, detail, members);
    }
    case "events":
      return issueEvent(detail);
    case "performance": {
      const result = mockPerformance(defaultPerformanceFilters(id, q));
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
      if (!detail)
        return mockAPIs(api, (endpoint) =>
          matches(q, {
            endpoint: endpoint.url,
            method: endpoint.method,
            route: endpoint.routes.join(","),
            release: "web@2.14.3,web@2.14.2,web@2.14.1",
          }),
        );
      return apiSamples(api, q.get("user") ?? "");
    }
    case "resources":
      return resources(q, detail);
    case "logs":
      return logs(q);
    case "behavior":
      switch (detail) {
        case "events":
          return action === "samples" ? samples(q) : events(q);
        case "sessions":
          return action ? timeline(q, action) : sessions(q);
        case "paths":
          return paths(q);
        case "retention":
          return retention(q);
      }
      break;
    case "search": {
      const options: Record<string, string[]> = {
        country: countries,
        route: routes,
        browser: browsers,
        release: ["web@2.14.3", "web@2.14.2", "web@2.14.1"],
        device: ["mobile", "desktop", "tablet"],
        level: ["info", "warn", "error", "debug"],
        logger: ["checkout", "payments", "inventory", "catalog"],
        method: ["GET", "POST", "PUT"],
        attributes: ["sku", "currency", "region"],
        "user.id": ["C-84302", "C-84303", "C-84304"],
      };
      const values = options[q.get("field") ?? ""] ?? [];
      return {
        values: values
          .filter((v) => v.toLowerCase().includes(q.get("contains")?.toLowerCase() ?? ""))
          .map((value, i) => ({ value, count: Math.round(752 * 0.84 ** i) })),
      };
    }
    default:
      return settings(path, q, projectId);
  }
}

// Fail closed. No demo request, including a future write, can reach a backend.
export function respond(input: string, init: RequestInit = {}): Response {
  const { pathname, searchParams } = new URL(input, "https://demo.invalid");
  const path = pathname
    .replace(/^\/api\/v1\//, "")
    .replace(/^(projects|organizations)\/[^/]+\/?/, "");
  const method = init.method ?? "GET";
  if (path === "console-monitoring") return new Response(null, { status: 204 });
  if (method === "POST" && path === "behavior/funnels/query")
    return Response.json(funnel(JSON.parse(String(init.body))));
  if (method === "POST" && pathname === `/api/v1/organizations/${organization.id}/projects`) {
    return Response.json(createDemoProject(JSON.parse(String(init.body))), { status: 201 });
  }
  if (method === "PUT" && pathname === `/api/v1/projects/${project.id}/filters`) {
    return Response.json(saveDemoFilters(JSON.parse(String(init.body))));
  }
  const result = alerts(path, method, init);
  if (result !== undefined) return Response.json(result);
  if (method !== "GET") {
    const message = tr("在线体验不会保存此操作。请在自托管实例中使用此功能。");
    toast.info(message, { id: "demo-read-only" });
    return Response.json({ error: { code: "DEMO_READ_ONLY", message } }, { status: 403 });
  }
  const projectId = /^\/api\/v1\/projects\/([^/]+)/.exec(pathname)?.[1];
  const data = read(path, searchParams, projectId);
  if (data === undefined)
    return Response.json(
      { error: { code: "DEMO_NOT_FOUND", message: tr("演示数据中没有此记录。") } },
      { status: 404 },
    );
  return Response.json(data);
}
