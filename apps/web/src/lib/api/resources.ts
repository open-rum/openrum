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
  image: "图片",
  font: "字体",
  other: "其他",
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
const summary = z.object({ ...stats, resources: count });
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
  topSlow: z.array(resourceRow),
  topFailing: z.array(resourceRow),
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
});

export type ResourceOverview = z.infer<typeof resourceOverviewSchema>;
export type ResourceList = z.infer<typeof resourceListSchema>;
export type ResourceRow = z.infer<typeof resourceRow>;
export type ResourceSummary = z.infer<typeof summary>;
export type ResourceTrendPoint = z.infer<typeof trendPoint>;
export type ResourceSamples = z.infer<typeof resourceSamplesSchema>;
export type ResourceSample = ResourceSamples["samples"][number];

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
  loads: "加载次数",
  failures: "失败次数",
  failureRate: "失败率",
  p75Duration: "P75 耗时",
  p95Duration: "P95 耗时",
  avgTransferSize: "平均传输大小",
};
export type ResourceSampleKind = "recent" | "failed" | "slow";

/** Rows per page. Mirrors resourceListDefaultLimit in internal/query/resources.go. */
export const RESOURCE_PAGE_SIZE = 50;
/**
 * The last page the list can reach: the server reads at most 10,000 rows ahead
 * (resourceListMaxOffset in internal/query/resources.go).
 */
export const RESOURCE_MAX_PAGE = 10_000 / 50 + 1;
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
};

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
  };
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

export function getResources(filters: ResourceFilters, signal?: AbortSignal) {
  const parameters = queryParameters(filters);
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
  const effective = Math.min(configured, project.eventSampleRate);
  const success =
    effective < configured
      ? `当前成功加载的静态资源实际按 ${percent(effective)} 采样（配置为 ${percent(configured)}，受页面事件采样率 ${percent(project.eventSampleRate)} 限制）`
      : `当前成功加载的静态资源按 ${percent(configured)} 采样`;
  return `${success}，加载失败的资源按错误采样率 ${percent(project.errorSampleRate)} 上报。`;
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
