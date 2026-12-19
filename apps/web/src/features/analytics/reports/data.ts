import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { requestJSON } from "@/lib/api/client";
import { csrfHeaders } from "@/lib/auth/session";
import { devMockMode } from "@/demo/mode";
import { newReport, isMetric, type Report, type Row } from "./eventReport";
import { zh } from "./reportLabels";
import { defaultBehaviorFilters } from "@/lib/api/analytics";
import { equalsTerm } from "@/lib/search/legacy";
import { joinTerms } from "@/lib/search/query";

const fixtures = () =>
  import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode)
    ? import("@/demo/eventReport")
    : undefined;
export type Choice = { kind: string; name: string; title: string; create: () => Report };
const base = (project: string) => "/api/v1/projects/" + encodeURIComponent(project) + "/behavior/";
function params(end: number, days: number, report?: Report) {
  const q = new URLSearchParams({
    from: new Date(end - days * 86400000).toISOString(),
    to: new Date(end).toISOString(),
  });
  if (report) {
    q.set("eventKind", report.kind);
    q.set("eventName", report.event);
    if (report.environment) q.set("environment", report.environment);
  }
  return q;
}
const titles: Record<string, string> = {
  page_view: zh ? "页面浏览" : "Page view",
  navigation: zh ? "路由切换" : "Navigation",
  click: zh ? "点击" : "Click",
};
export async function choices(
  project: string,
  end: number,
  signal: AbortSignal,
  kind?: string | null,
  name?: string | null,
): Promise<Choice[]> {
  if (name && kind) return [reportChoice(kind, name)];
  const mock = await fixtures();
  const items = mock
    ? (Object.keys(mock.eventNames) as (keyof typeof mock.eventNames)[]).map((name) => ({
        name,
        kind: mock.kindOf(name),
      }))
    : await requestJSON(
        z.array(z.object({ kind: z.string(), name: z.string() })),
        base(project) + "report-fields?" + params(end, 30),
        { signal },
      );
  return items.map((item) => reportChoice(item.kind, item.name));
}

export function reportChoice(kind: string, name: string): Choice {
  return {
    kind,
    name,
    title: kind === "custom" ? name : (titles[kind] ?? name),
    create: () => newReport(kind, name),
  };
}
const optionsSchema = z.object({
  values: z.record(z.string(), z.array(z.string())),
  numbers: z.array(z.string()),
});
export function useOptions(project: string, end: number, r: Report) {
  const url = base(project) + "report-fields?" + params(end, r.days, r);
  return useQuery({
    queryKey: ["report-options", url],
    queryFn: async ({ signal }) => {
      const mock = await fixtures();
      if (mock)
        return mock.catalog(
          mock.samples(r.event as keyof typeof mock.eventNames, end, r.environment),
        );
      const opts = await requestJSON(optionsSchema, url, { signal });
      return {
        values: new Map(Object.entries(opts.values).map(([k, v]) => [k, new Set(v)])),
        numbers: opts.numbers,
      };
    },
    staleTime: 300000,
    retry: false,
  });
}
const response = z.object({
  points: z.array(z.object({ key: z.array(z.string()), values: z.record(z.string(), z.number()) })),
  seconds: z.number().positive(),
  raw: z.boolean(),
});
export function reportOptions(r: Report) {
  const ids = r.fields.map((f) => f.id);
  const excludes = Object.fromEntries(
    Object.entries(r.excludes ?? {})
      .map(([k, vs]) => [k, vs.filter((v) => v !== "")])
      .filter(([, vs]) => vs.length > 0),
  );
  return {
    groups: ids.filter((k) => !isMetric(k)),
    rank: r.rank,
    filters: Object.fromEntries(Object.entries(r.filters).filter(([, v]) => v !== "")),
    ...(Object.keys(excludes).length ? { excludes } : {}),
    measures: [
      ...new Set(
        ids.filter((k) => isMetric(k) && k.includes(".")).map((k) => k.slice(k.indexOf(".") + 1)),
      ),
    ],
  };
}
// Matches the raw-event window enforced by BehaviorRepository.Report.
export function exceedsReportWindow(r: Report, days = r.days) {
  if (days <= 7) return false;
  const { groups, filters, excludes } = reportOptions(r);
  return (
    groups.length > 1 || Object.keys(filters).length > 0 || Object.keys(excludes ?? {}).length > 0
  );
}
export function useReport(project: string, end: number, r: Report, enabled = true) {
  const url = base(project) + "report?" + params(end, r.days, r);
  const body = reportOptions(r);
  return useQuery({
    queryKey: ["event-report", url, body],
    enabled: enabled && !exceedsReportWindow(r),
    queryFn: async ({ signal }) => {
      const mock = await fixtures();
      if (mock)
        return {
          ...mock.analyze(
            mock.samples(r.event as keyof typeof mock.eventNames, end, r.environment),
            end,
            r.days,
            r.filters,
            r.fields,
            r.rank,
          ),
          raw: false,
        };
      const { points, seconds, raw } = await requestJSON(response, url, {
        signal,
        method: "POST",
        headers: { "Content-Type": "application/json", ...csrfHeaders() },
        body: JSON.stringify(body),
      });
      const total: Row = points.find((p) => p.key[0] === "total")?.values ?? { count: 0 };
      const rows: Row[] = [],
        ranking: Row[] = [],
        times = new Map<number, Row>();
      for (const {
        key: [scope, ...keys],
        values,
      } of points) {
        const row: Row = { ...values, share: (100 * values.count) / Number(total.count) };
        if (scope === "time") times.set(Number(keys[0]) * 1000, row);
        if (scope === "rank") ranking.push({ ...row, [body.rank]: keys[0] });
        if (scope === "row")
          rows.push({ ...row, ...Object.fromEntries(body.groups.map((id, i) => [id, keys[i]])) });
      }
      const from = new Date(end - r.days * 86400000),
        to = new Date(end),
        step = seconds * 1000;
      const trend = [];
      for (let time = Math.floor(+from / step) * step; time < end; time += step)
        trend.push({ time, values: times.get(time) ?? {} });
      return { from, to, seconds, rows, ranking, total, trend, raw };
    },
    staleTime: 300000,
    retry: false,
  });
}
export function sampleRequest(project: string, end: number, r: Report, row: Row) {
  const query = params(end, r.days, r);
  if (typeof row.latest === "number") {
    const to = Math.min(end, row.latest * 1000 + 60000);
    query.set("to", new Date(to).toISOString());
    query.set("from", new Date(Math.max(end - r.days * 86400000, to - 86400000)).toISOString());
  }
  if (typeof row.latest !== "number" && r.days > 7) {
    query.set("from", new Date(end - 7 * 86400000).toISOString());
  }
  const { filters, groups } = reportOptions(r);
  for (const key of groups) filters[key] = String(row[key]);
  const terms = Object.entries(filters).map(([key, value]) =>
    equalsTerm(
      key.startsWith("property:")
        ? "attributes." + key.slice(9)
        : ["country", "device", "browser", "source"].includes(key)
          ? key
          : "attributes." + key,
      value,
    ),
  );
  const q = joinTerms(terms);
  if (q.length > 1024 || Object.values(filters).some((v) => !v)) return undefined;
  if (q) query.set("q", q);
  return { filters: defaultBehaviorFilters(project, query), predicates: filters };
}

export type ReportTrendPoint = { time: number; values: Row };

/**
 * Aligns previous-period trend buckets onto the current period's bucket grid by
 * shifting each timestamp forward by the range duration and snapping to the
 * nearest interval boundary. Exact multiples of `seconds` map 1-to-1.
 */
export function alignComparisonTrend(
  current: ReadonlyArray<ReportTrendPoint>,
  previous: ReadonlyArray<ReportTrendPoint> | undefined,
  rangeMs: number,
  seconds: number,
): Map<number, Row> {
  const aligned = new Map<number, Row>();
  if (!previous?.length || !current.length || !(seconds > 0) || !(rangeMs > 0)) return aligned;
  const step = seconds * 1000;
  const currentTimes = new Set(current.map((p) => p.time));
  for (const point of previous) {
    const shifted = Math.round((point.time + rangeMs) / step) * step;
    if (currentTimes.has(shifted)) {
      aligned.set(shifted, point.values);
    }
  }
  return aligned;
}

export function useReportComparison(project: string, end: number, r: Report, enabled: boolean) {
  const rangeMs = r.days * 86400000;
  const prevEnd = end - rangeMs;
  // Previous-period comparison only needs totals, overall trend, and the chart
  // ranking dimension — omit multi-group breakdown so unfiltered reports stay on
  // the fast rollup table even when the main table groups by multiple columns.
  const comparisonReport: Report = {
    ...r,
    fields: r.fields.filter((f) => isMetric(f.id)),
    rank: r.rank || "country",
  };
  return useReport(project, prevEnd, comparisonReport, enabled && rangeMs > 0);
}

export function useGroupedTrend(
  project: string,
  end: number,
  r: Report,
  groups: string[],
  enabled: boolean,
) {
  const url = base(project) + "report?" + params(end, r.days, r);
  const options = reportOptions(r);
  const body = {
    rank: r.rank,
    filters: options.filters,
    ...(options.excludes ? { excludes: options.excludes } : {}),
    trendValues: groups.slice(0, 5),
    measures: r.metric.includes(".") ? [r.metric.slice(r.metric.indexOf(".") + 1)] : [],
  };
  return useQuery({
    queryKey: ["event-report-series", url, body, r.metric],
    enabled: enabled && body.trendValues.length > 0 && !exceedsReportWindow(r),
    staleTime: 300000,
    retry: false,
    queryFn: async ({ signal }) => {
      const mock = await fixtures();
      if (mock)
        return mock.groupedTrend(
          mock.samples(r.event as keyof typeof mock.eventNames, end, r.environment),
          end,
          r.days,
          r.filters,
          r.rank,
          body.trendValues,
          r.metric,
        );
      const { points } = await requestJSON(response, url, {
        signal,
        method: "POST",
        headers: { "Content-Type": "application/json", ...csrfHeaders() },
        body: JSON.stringify(body),
      });
      return points
        .filter((p) => p.key[0] === "series")
        .map((p) => ({ key: p.key[1], time: Number(p.key[2]) * 1000, values: p.values as Row }));
    },
  });
}
