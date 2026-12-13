import { tr } from "@/i18n";
import { z } from "zod";
import { resolveSearchRange } from "@/lib/filters/timeRange";
import { requestJSON } from "./client";

const isoTime = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative();

/** The values of resource_type. fetch and XHR requests are API Requests, never resources. */
export const resourceTypes = ["script", "stylesheet", "image", "font", "other"] as const;
export type ResourceType = (typeof resourceTypes)[number];
export const resourceTypeLabels: Record<ResourceType, string> = {
  script: "JS",
  stylesheet: "CSS",
  image: tr("图片"),
  font: tr("字体"),
  other: tr("其他"),
};

const stats = {
  loads: count,
  estimated: z.number().nonnegative(),
  failures: count,
  // Null while no successful load was sampled: the rate cannot be estimated.
  failureRate: z.number().nonnegative().nullable(),
  cacheHits: count,
  // Older responses of this branch left it out; only the averages read it.
  sizedLoads: count.default(0),
  cacheHitRate: z.number().nullable(),
  p50: z.number().nullable(),
  p75: z.number().nullable(),
  p95: z.number().nullable(),
  transferBytes: count,
  avgTransferBytes: z.number().nullable(),
  sufficient: z.boolean(),
};
const resourceRow = z.object({
  type: z.string(),
  host: z.string(),
  url: z.string(),
  ...stats,
});
const comparisonSchema = z.object({ summary: z.object(stats) });
export type ResourceComparison = z.infer<typeof comparisonSchema>["summary"];
const summary = z.object({ ...stats, resources: count });
const countryStats = z.object({ country: z.string(), ...stats });
const trendPoint = z.object({
  bucket: isoTime,
  loads: count,
  estimated: z.number().nonnegative(),
  failures: count,
  failureRate: z.number().nonnegative().nullable(),
  p75: z.number().nullable(),
  p95: z.number().nullable(),
});

export const resourceOverviewSchema = z.object({
  from: isoTime,
  to: isoTime,
  intervalSeconds: z.number().int().positive(),
  summary,
  trend: z.array(trendPoint),
  types: z.array(z.object({ type: z.string(), ...stats })),
  // Older responses of this branch had no country breakdown.
  countries: z.array(countryStats).default([]),
  topSlow: z.array(resourceRow),
  topFailing: z.array(resourceRow),
  country: z.string().optional(),
});
export const resourceListSchema = z.object({
  resources: z.array(resourceRow),
  total: count,
  limit: count,
  offset: count,
});
export const resourceSamplesSchema = z.object({
  samples: z.array(
    z.object({
      eventId: z.string(),
      timestamp: isoTime,
      type: z.string(),
      url: z.string(),
      host: z.string(),
      status: count,
      success: z.boolean(),
      cacheHit: z.boolean(),
      durationMs: z.number().nonnegative(),
      transferSize: count,
      encodedBodySize: count,
      pageUrl: z.string(),
      route: z.string().optional(),
      environment: z.string().optional(),
      release: z.string().optional(),
      browser: z.string().optional(),
      browserVersion: z.string().optional(),
      os: z.string().optional(),
      deviceType: z.string().optional(),
      country: z.string().optional(),
      sessionId: z.string(),
    }),
  ),
  truncated: z.boolean(),
  summary: resourceRow.nullable().default(null),
  countries: z.array(countryStats).default([]),
  // The pages that loaded the resource most, and its trend; absent from older responses.
  routes: z
    .array(
      z.object({
        route: z.string(),
        loads: count,
        failures: count,
        p95: z.number().nullable(),
      }),
    )
    .default([]),
  trend: z.array(trendPoint).default([]),
  intervalSeconds: z.number().int().nonnegative().default(0),
});

export type ResourceOverview = z.infer<typeof resourceOverviewSchema>;
export type ResourceList = z.infer<typeof resourceListSchema>;
export type ResourceRow = z.infer<typeof resourceRow>;
export type ResourceSummary = z.infer<typeof summary>;
export type ResourceTrendPoint = z.infer<typeof trendPoint>;
export type ResourceSamples = z.infer<typeof resourceSamplesSchema>;
export type ResourceSample = ResourceSamples["samples"][number];
export type ResourceCountry = z.infer<typeof countryStats>;
export type ResourceRoute = ResourceSamples["routes"][number];

export const resourceSorts = [
  "loads",
  "failures",
  "failureRate",
  "p75Duration",
  "p95Duration",
  "avgTransferSize",
] as const;
export type ResourceSort = (typeof resourceSorts)[number];
export const resourceSortLabels: Record<ResourceSort, string> = {
  loads: tr("加载次数"),
  failures: tr("失败次数"),
  failureRate: tr("失败率"),
  p75Duration: tr("P75 耗时"),
  p95Duration: tr("P95 耗时"),
  avgTransferSize: tr("平均传输大小"),
};
export type ResourceSampleKind = "recent" | "failed" | "slow";

/** Console batch size, sent explicitly to the list API. */
export const RESOURCE_PAGE_SIZE = 20;
/**
 * The last page the list can reach: the server reads at most 10,000 rows ahead
 * (resourceListMaxOffset in internal/query/resources.go).
 */
export const RESOURCE_MAX_PAGE = 10_000 / RESOURCE_PAGE_SIZE + 1;
/** Successful loads below this rank last on quantile sorts. Mirrors minimumResourceSamples. */
export const minimumResourceSamples = 20;
/** The SDK's default share of successful loads reported; failures follow the error rate. */
export const DEFAULT_RESOURCE_SAMPLE_RATE = 0.1;
/** Above this rate the sampling settings warn about volume. */
export const RESOURCE_SAMPLE_RATE_WARNING = 0.2;

export type ResourceFilters = {
  projectId: string;
  from: Date;
  to: Date;
  environment?: string;
  type?: ResourceType;
  search?: string;
  onlyFailed: boolean;
  sort: ResourceSort;
  page: number;
  /** With type, selects the resource whose loads the drawer lists. */
  url?: string;
  selectedType?: ResourceType;
  /** The drawer's first tab, chosen by where the resource was opened from. */
  sample?: ResourceSampleKind;
  /**
   * ISO 3166 alpha-2 code. Narrows the summary, trends and types and the drawer's loads; the
   * per-URL lists stay global because the country rollup keeps no URL.
   */
  country?: string;
};

const sampleKinds: readonly ResourceSampleKind[] = ["failed", "slow", "recent"];

export function defaultResourceFilters(
  projectId: string,
  search: URLSearchParams,
  now = new Date(),
): ResourceFilters {
  const { from, to } = resolveSearchRange(search, now, { requireOffset: true });
  const type = resourceTypes.find((value) => value === search.get("resourceType"));
  const sort = resourceSorts.find((value) => value === search.get("sort")) ?? "loads";
  const page = Number.parseInt(search.get("page") ?? "", 10);
  return {
    projectId,
    from,
    to,
    environment: clean(search.get("environment")),
    type,
    search: clean(search.get("search"))?.slice(0, 256),
    onlyFailed: search.get("onlyFailed") === "true",
    sort,
    page: Number.isSafeInteger(page) && page > 0 ? Math.min(page, RESOURCE_MAX_PAGE) : 1,
    url: clean(search.get("url")),
    selectedType: resourceTypes.find((value) => value === search.get("selectedType")),
    sample: sampleKinds.find((value) => value === search.get("sample")),
    country: countryCode(search.get("country")),
  };
}

function countryCode(value: string | null) {
  const code = value?.trim().toUpperCase();
  return code && /^[A-Z]{2}$/.test(code) ? code : undefined;
}

/**
 * The tab a resource's drawer opens on. A row from the slowest list opens its slowest loads,
 * one from the failing list its failures; anything else opens failures only when there are
 * some, so a healthy resource never lands on an empty tab.
 */
export function initialSampleKind(
  requested: ResourceSampleKind | undefined,
  stats: { failures: number } | undefined,
): ResourceSampleKind {
  if (requested) return requested;
  if (!stats) return "recent";
  return stats.failures > 0 ? "failed" : "slow";
}

/** A resource URL split for display: the file name (or last path part) and the path before it. */
export function resourceURLParts(url: string): { name: string; path: string; host: string } {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const name = segments.at(-1) ?? "/";
    return {
      name,
      path: segments.length > 1 ? `/${segments.slice(0, -1).join("/")}/` : "/",
      host: parsed.host,
    };
  } catch {
    return { name: url, path: "", host: "" };
  }
}

/** The page's URL parameters. Paging and the selected resource stay in the address bar. */
export function serializeResourceFilters(filters: ResourceFilters) {
  const parameters = new URLSearchParams({
    from: filters.from.toISOString(),
    to: filters.to.toISOString(),
  });
  if (filters.sort !== "loads") parameters.set("sort", filters.sort);
  if (filters.page > 1) parameters.set("page", String(filters.page));
  if (filters.onlyFailed) parameters.set("onlyFailed", "true");
  for (const [key, value] of [
    ["environment", filters.environment],
    ["resourceType", filters.type],
    ["search", filters.search],
    ["url", filters.url],
    ["selectedType", filters.selectedType],
    ["sample", filters.url ? filters.sample : undefined],
    ["country", filters.country],
  ] as const)
    if (value) parameters.set(key, value);
  return parameters;
}

function queryParameters(filters: ResourceFilters) {
  const parameters = new URLSearchParams({
    from: filters.from.toISOString(),
    to: filters.to.toISOString(),
  });
  if (filters.environment) parameters.set("environment", filters.environment);
  if (filters.type) parameters.set("resourceType", filters.type);
  if (filters.search) parameters.set("search", filters.search);
  if (filters.country) parameters.set("country", filters.country);
  return parameters;
}

const base = (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}/resources`;

export function getResourceOverview(filters: ResourceFilters, signal?: AbortSignal) {
  return requestJSON(
    resourceOverviewSchema,
    `${base(filters.projectId)}/overview?${queryParameters(filters)}`,
    { signal },
  );
}

export function getResourceComparison(filters: ResourceFilters, signal?: AbortSignal) {
  const to = filters.from;
  const from = new Date(to.getTime() - (filters.to.getTime() - to.getTime()));
  const parameters = queryParameters({ ...filters, from, to });
  parameters.set("view", "comparison");
  return requestJSON(comparisonSchema, `${base(filters.projectId)}/overview?${parameters}`, {
    signal,
  });
}

export function getResources(filters: ResourceFilters, signal?: AbortSignal) {
  // The list is per URL, which the country rollup does not keep: it stays global.
  const parameters = queryParameters({ ...filters, country: undefined });
  parameters.set("sort", filters.sort);
  parameters.set("limit", String(RESOURCE_PAGE_SIZE));
  parameters.set("offset", String((filters.page - 1) * RESOURCE_PAGE_SIZE));
  if (filters.onlyFailed) parameters.set("onlyFailed", "true");
  return requestJSON(resourceListSchema, `${base(filters.projectId)}?${parameters}`, { signal });
}

export function getResourceSamples(
  filters: ResourceFilters,
  resource: { url: string; type: string },
  kind: ResourceSampleKind,
  signal?: AbortSignal,
) {
  const parameters = queryParameters({ ...filters, type: undefined, search: undefined });
  parameters.set("url", resource.url);
  parameters.set("resourceType", resource.type);
  parameters.set("sample", kind);
  return requestJSON(resourceSamplesSchema, `${base(filters.projectId)}/samples?${parameters}`, {
    signal,
  });
}

/** The failure rate as a percentage, or null with no loads. */
/** The estimated failure rate as a percentage, or null when it cannot be estimated. */
export function resourceFailurePercent(stats: { failureRate: number | null }) {
  return stats.failureRate === null ? null : stats.failureRate * 100;
}

export function formatResourcePercent(value: number | null, digits = 2) {
  return value === null ? "—" : `${value.toFixed(digits)}%`;
}

export function formatResourceDuration(value: number | null) {
  if (value === null) return "—";
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
}

export function formatResourceBytes(value: number | null) {
  if (value === null) return "—";
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${Math.round(value)} B`;
}

/** The share of successful loads the SDK keeps: the resource rate, capped by the event rate. */
export function effectiveResourceSampleRate(project: {
  resourceSampleRate?: number;
  eventSampleRate: number;
}) {
  return Math.min(
    project.resourceSampleRate ?? DEFAULT_RESOURCE_SAMPLE_RATE,
    project.eventSampleRate,
  );
}

/**
 * The sampling sentence shown above the page. The SDK keeps successful loads at
 * min(resourceSampleRate, eventSampleRate) and failures at the error rate, so
 * the effective rate is shown with the configured one when the two differ.
 */
export function resourceSamplingNote(project: {
  resourceSampleRate?: number;
  eventSampleRate: number;
  errorSampleRate: number;
}) {
  const percent = (rate: number) => `${Math.round(rate * 1000) / 10}%`;
  const configured = project.resourceSampleRate ?? DEFAULT_RESOURCE_SAMPLE_RATE;
  const effective = effectiveResourceSampleRate(project);
  const success =
    effective < configured
      ? tr(
          "当前成功加载的静态资源实际按 {0} 采样（配置为 {1}，受页面事件采样率 {2} 限制）",
          percent(effective),
          percent(configured),
          percent(project.eventSampleRate),
        )
      : tr("当前成功加载的静态资源按 {0} 采样", percent(configured));
  return tr(
    "{0}，加载失败的资源按错误采样率 {1} 上报。",
    success,
    percent(project.errorSampleRate),
  );
}

export function resourceTypeLabel(type: string) {
  return resourceTypes.includes(type as ResourceType)
    ? resourceTypeLabels[type as ResourceType]
    : type;
}

function clean(value: string | null) {
  const result = value?.trim();
  return result && !/[\0\r\n]/.test(result) ? result : undefined;
}
