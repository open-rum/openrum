import { z } from "zod";
import { requestJSON } from "./client";

const count = z.number().int().nonnegative();

export const realtimeEventTypes = ["page_view", "error", "custom", "api", "log"] as const;
export type RealtimeEventType = (typeof realtimeEventTypes)[number];

export const realtimeLocationRefSchema = z.object({
  country: z.string(),
  city: z.string().optional(),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  approximate: z.boolean(),
});

export const realtimeGeoPointSchema = z.object({
  id: z.string(),
  country: z.string(),
  city: z.string().optional(),
  latitude: z.number(),
  longitude: z.number(),
  sessions: count,
  recentErrors: count,
  approximate: z.boolean(),
  clusterSize: z.number().int().positive().optional(),
  locations: z.array(realtimeLocationRefSchema),
});

export const realtimeMinuteBucketSchema = z.object({
  bucket: z.iso.datetime({ offset: true }),
  sessions: count,
  pageViews: count,
  errors: count,
});

export const realtimeRankItemSchema = z.object({
  label: z.string(),
  sessions: count,
  count,
});

export const realtimeSummarySchema = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
  intervalSeconds: z.number().int().positive(),
  onlineSessions: count,
  activeSessions: count,
  recentErrors: count,
  revenue: z.number().nonnegative().default(0),
  revenueCurrency: z.string().optional(),
  exactCityMode: z.boolean(),
  histogram: z.array(realtimeMinuteBucketSchema),
  points: z.array(realtimeGeoPointSchema),
  topPages: z.array(realtimeRankItemSchema),
  topSources: z.array(realtimeRankItemSchema),
  filterOptions: z.object({
    environments: z.array(z.string()),
    countries: z.array(z.string()),
    referrers: z.array(z.string()),
  }),
});

export const realtimeFeedItemSchema = z.object({
  id: z.string(),
  timestamp: z.iso.datetime({ offset: true }),
  eventType: z.string(),
  environment: z.string(),
  sessionId: z.string(),
  userLabel: z.string().optional(),
  country: z.string(),
  city: z.string().optional(),
  route: z.string().optional(),
  pageUrl: z.string().optional(),
  referrer: z.string().optional(),
  browser: z.string().optional(),
  os: z.string().optional(),
  deviceType: z.string().optional(),
  errorType: z.string().optional(),
  errorMessage: z.string().optional(),
  customName: z.string().optional(),
  amount: z.number().nonnegative().optional(),
  apiMethod: z.string().optional(),
  apiStatus: z.number().int().nonnegative().optional(),
  logLevel: z.string().optional(),
  logMessage: z.string().optional(),
});

export const realtimeFeedSchema = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
  items: z.array(realtimeFeedItemSchema),
});

export const realtimeLocationDetailSchema = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
  country: z.string(),
  city: z.string().optional(),
  approximate: z.boolean(),
  activeSessions: count,
  onlineSessions: count,
  recentErrors: count,
  topPages: z.array(realtimeRankItemSchema),
  topSources: z.array(realtimeRankItemSchema),
  recentEvents: z.array(realtimeFeedItemSchema),
});

export type RealtimeGeoPoint = z.infer<typeof realtimeGeoPointSchema>;
export type RealtimeMinuteBucket = z.infer<typeof realtimeMinuteBucketSchema>;
export type RealtimeRankItem = z.infer<typeof realtimeRankItemSchema>;
export type RealtimeSummary = z.infer<typeof realtimeSummarySchema>;
export type RealtimeFeedItem = z.infer<typeof realtimeFeedItemSchema>;
export type RealtimeFeed = z.infer<typeof realtimeFeedSchema>;
export type RealtimeLocationDetail = z.infer<typeof realtimeLocationDetailSchema>;

export interface RealtimeQueryFilters {
  projectId: string;
  environment?: string;
  country?: string;
  referrer?: string;
  eventTypes?: RealtimeEventType[];
  limit?: number;
}

function buildRealtimeParams(filters: RealtimeQueryFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.environment) params.set("environment", filters.environment);
  if (filters.country) params.set("country", filters.country);
  if (filters.referrer) params.set("referrer", filters.referrer);
  if (filters.eventTypes && filters.eventTypes.length > 0) {
    params.set("eventTypes", filters.eventTypes.join(","));
  }
  if (filters.limit) params.set("limit", String(filters.limit));
  return params;
}

export function getRealtimeSummary(filters: RealtimeQueryFilters, signal?: AbortSignal) {
  const qs = buildRealtimeParams(filters).toString();
  const suffix = qs ? `?${qs}` : "";
  return requestJSON(
    realtimeSummarySchema,
    `/api/v1/projects/${encodeURIComponent(filters.projectId)}/realtime/summary${suffix}`,
    { signal },
  );
}

export function getRealtimeFeed(filters: RealtimeQueryFilters, signal?: AbortSignal) {
  const qs = buildRealtimeParams(filters).toString();
  const suffix = qs ? `?${qs}` : "";
  return requestJSON(
    realtimeFeedSchema,
    `/api/v1/projects/${encodeURIComponent(filters.projectId)}/realtime/feed${suffix}`,
    { signal },
  );
}

export function getRealtimeLocation(
  filters: RealtimeQueryFilters & {
    targetCountry: string;
    targetCity?: string;
    approximate: boolean;
  },
  signal?: AbortSignal,
) {
  const params = buildRealtimeParams(filters);
  params.set("targetCountry", filters.targetCountry);
  if (filters.targetCity && !filters.approximate) {
    params.set("targetCity", filters.targetCity);
  }
  params.set("approximate", String(filters.approximate));
  return requestJSON(
    realtimeLocationDetailSchema,
    `/api/v1/projects/${encodeURIComponent(filters.projectId)}/realtime/location?${params}`,
    { signal },
  );
}

export function realtimeStreamPath(projectId: string): string {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/realtime/stream`;
}
