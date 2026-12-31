import { z } from "zod";
import { requestJSON } from "./client";
import type { PerformancePercentile } from "./performance";

const isoTime = z.iso.datetime({ offset: true });

const metricSchema = z.object({
  p50: z.number().nullable().optional(),
  p75: z.number().nullable(),
  p90: z.number().nullable().optional(),
  p95: z.number().nullable().optional(),
  p99: z.number().nullable().optional(),
  samples: z.number().int().nonnegative(),
  sufficient: z.boolean(),
});

const mobileRouteSchema = z.object({
  route: z.string(),
  screenViews: z.number().int().nonnegative(),
  appStartCold: metricSchema,
  appStartWarm: metricSchema,
  ttid: metricSchema,
  ttfd: metricSchema,
  slowFrameRate: metricSchema,
  frozenFrameRate: metricSchema,
});

const mobileTrendPointSchema = z.object({
  bucket: isoTime,
  screenViews: z.number().int().nonnegative(),
  appStartCold: metricSchema,
  appStartWarm: metricSchema,
  ttid: metricSchema,
  ttfd: metricSchema,
  slowFrameRate: metricSchema,
  frozenFrameRate: metricSchema,
});

const mobileFacetSchema = z.object({
  value: z.string(),
  metric: metricSchema,
  firstSeen: isoTime.optional(),
});

const mobileDistributionSchema = z.object({
  from: z.number(),
  to: z.number(),
  samples: z.number().int().nonnegative(),
  overflow: z.boolean().optional(),
});

const mobileSampleSchema = z.object({
  eventId: z.string(),
  timestamp: isoTime,
  value: z.number(),
  pageUrl: z.string(),
  os: z.string().optional(),
  osVersion: z.string().optional(),
  deviceModel: z.string().optional(),
  deviceType: z.string().optional(),
  country: z.string().optional(),
  release: z.string().optional(),
  sessionId: z.string().optional(),
});

const mobileDetailSchema = z.object({
  route: z.string(),
  metric: z.string(),
  distribution: z.array(mobileDistributionSchema).default([]),
  releases: z.array(mobileFacetSchema),
  osVersions: z.array(mobileFacetSchema),
  deviceModels: z.array(mobileFacetSchema).default([]),
  deviceTypes: z.array(mobileFacetSchema),
  countries: z.array(mobileFacetSchema),
  samples: z.array(mobileSampleSchema),
});

export const mobilePerformanceResponseSchema = z.object({
  from: isoTime,
  to: isoTime,
  intervalSeconds: z.number().int().positive(),
  summary: mobileRouteSchema,
  trend: z.array(mobileTrendPointSchema),
  routes: z.array(mobileRouteSchema),
  nativeBuilds: z
    .array(
      z.object({
        release: z.string(),
        dist: z.string(),
        os: z.string(),
        users: z.number().int().nonnegative(),
        crashedUsers: z.number().int().nonnegative(),
        sessions: z.number().int().positive(),
        crashedSessions: z.number().int().nonnegative(),
      }),
    )
    .optional(),
  releases: z
    .array(
      z.object({
        release: z.string(),
        metrics: mobileRouteSchema,
        visitors: z.number().optional(),
        sessions: z.number().optional(),
        errorSessions: z.number().optional(),
      }),
    )
    .optional(),
  detail: mobileDetailSchema.optional(),
  facets: z
    .object({
      releases: z.array(z.object({ value: z.string(), samples: z.number() })).default([]),
      osVersions: z.array(z.object({ value: z.string(), samples: z.number() })).default([]),
      deviceTypes: z.array(z.object({ value: z.string(), samples: z.number() })).default([]),
      countries: z.array(z.object({ value: z.string(), samples: z.number() })).default([]),
      routes: z.array(z.object({ value: z.string(), samples: z.number() })).default([]),
    })
    .optional(),
});

export type MobilePerformanceResponse = z.infer<typeof mobilePerformanceResponseSchema>;
export type MobileMetricValue = z.infer<typeof metricSchema>;
export type MobileRouteRow = z.infer<typeof mobileRouteSchema>;
export type MobileFacetRow = z.infer<typeof mobileFacetSchema>;
export type MobileDistributionBucket = z.infer<typeof mobileDistributionSchema>;
export type MobileSampleRow = z.infer<typeof mobileSampleSchema>;

export type MobileVitalKey =
  "appStartCold" | "appStartWarm" | "ttid" | "ttfd" | "slowFrameRate" | "frozenFrameRate";

export type MobileVitalGroup = "launch" | "screen" | "frames";

export type MobileVitalDefinition = {
  key: MobileVitalKey;
  code: string;
  label: string;
  shortLabel: string;
  description: string;
  scope: "app" | "screen";
  group: MobileVitalGroup;
  unit: "ms" | "%";
  good: number;
  poor: number;
};

export const MOBILE_VITALS: readonly MobileVitalDefinition[] = [
  {
    key: "appStartCold",
    code: "APP_START_COLD",
    label: "冷启动",
    shortLabel: "冷启动",
    description: "从进程创建到首帧可交互耗时",
    scope: "app",
    group: "launch",
    unit: "ms",
    good: 1000,
    poor: 2500,
  },
  {
    key: "appStartWarm",
    code: "APP_START_WARM",
    label: "热启动",
    shortLabel: "热启动",
    description: "从后台恢复到前台可交互耗时",
    scope: "app",
    group: "launch",
    unit: "ms",
    good: 500,
    poor: 1200,
  },
  {
    key: "ttid",
    code: "TTID",
    label: "首屏展示 (TTID)",
    shortLabel: "TTID",
    description: "页面首次渲染完成耗时",
    scope: "screen",
    group: "screen",
    unit: "ms",
    good: 600,
    poor: 1500,
  },
  {
    key: "ttfd",
    code: "TTFD",
    label: "完全展示 (TTFD)",
    shortLabel: "TTFD",
    description: "页面核心业务数据加载完成耗时",
    scope: "screen",
    group: "screen",
    unit: "ms",
    good: 1200,
    poor: 3000,
  },
  {
    key: "slowFrameRate",
    code: "SLOW_FRAME_RATE",
    label: "慢帧率",
    shortLabel: "慢帧率",
    description: "渲染超过帧预算的帧占比",
    scope: "screen",
    group: "frames",
    unit: "%",
    good: 5,
    poor: 15,
  },
  {
    key: "frozenFrameRate",
    code: "FROZEN_FRAME_RATE",
    label: "冻结帧率",
    shortLabel: "冻结帧率",
    description: "单帧耗时超过 700ms 的严重卡顿占比",
    scope: "screen",
    group: "frames",
    unit: "%",
    good: 1,
    poor: 3,
  },
] as const;

export const MOBILE_SCREEN_VITALS: readonly MobileVitalDefinition[] = MOBILE_VITALS.filter(
  (vital) => vital.scope === "screen",
);

export function mobileMetricValue(
  metric: MobileMetricValue | undefined,
  percentile: PerformancePercentile,
): number | null {
  if (!metric || metric.samples === 0) return null;
  const value = metric[percentile] ?? metric.p75;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function formatMobileVital(unit: "ms" | "%", value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (unit === "%") return `${value.toFixed(2)}%`;
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;
  return `${Math.round(value)} ms`;
}

export type MobileRating = "good" | "needs-improvement" | "poor" | "none";

export function mobileVitalRating(def: MobileVitalDefinition, value: number | null): MobileRating {
  if (value === null || !Number.isFinite(value)) return "none";
  if (value <= def.good) return "good";
  if (value <= def.poor) return "needs-improvement";
  return "poor";
}

export type MobilePerformanceFilters = {
  projectId: string;
  from: Date;
  to: Date;
  view?: "comparison";
  environment?: string;
  release?: string;
  route?: string;
  metric?: string;
  os?: string;
  osVersion?: string;
  deviceType?: string;
  country?: string;
};

export function getMobilePerformance(filters: MobilePerformanceFilters, signal?: AbortSignal) {
  const params = new URLSearchParams({
    from: filters.from.toISOString(),
    to: filters.to.toISOString(),
  });
  if (filters.view) params.set("view", filters.view);
  if (filters.environment) params.set("environment", filters.environment);
  if (filters.release) params.set("release", filters.release);
  if (filters.route) params.set("route", filters.route);
  if (filters.metric) params.set("metric", filters.metric);
  if (filters.os) params.set("os", filters.os);
  if (filters.osVersion) params.set("osVersion", filters.osVersion);
  if (filters.deviceType) params.set("deviceType", filters.deviceType);
  if (filters.country) params.set("country", filters.country);
  return requestJSON(
    mobilePerformanceResponseSchema,
    `/api/v1/projects/${encodeURIComponent(filters.projectId)}/mobile-performance?${params}`,
    { signal },
  );
}

const nativeCounts = z.object({
  sessions: z.number().int().nonnegative(),
  crashedSessions: z.number().int().nonnegative(),
  androidSessions: z.number().int().nonnegative(),
  anrSessions: z.number().int().nonnegative(),
  users: z.number().int().nonnegative(),
  crashedUsers: z.number().int().nonnegative(),
});
export const nativeOverviewSchema = z.object({
  from: isoTime,
  to: isoTime,
  intervalSeconds: z.number().positive(),
  native: nativeCounts.extend({
    trend: z.array(nativeCounts.extend({ bucket: isoTime })),
  }),
});
export function getNativeOverview(
  filters: Pick<MobilePerformanceFilters, "projectId" | "from" | "to" | "environment" | "release">,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({
    view: "native",
    from: filters.from.toISOString(),
    to: filters.to.toISOString(),
  });
  if (filters.environment) params.set("environment", filters.environment);
  if (filters.release) params.set("release", filters.release);
  return requestJSON(
    nativeOverviewSchema,
    `/api/v1/projects/${encodeURIComponent(filters.projectId)}/mobile-performance?${params}`,
    { signal },
  );
}

export function getNativeMarker(projectId: string, signal?: AbortSignal) {
  const to = new Date();
  const params = new URLSearchParams({
    view: "native-marker",
    from: new Date(to.getTime() - 86400000).toISOString(),
    to: to.toISOString(),
  });
  return requestJSON(
    z.object({ nativeMarker: isoTime.optional() }),
    `/api/v1/projects/${encodeURIComponent(projectId)}/mobile-performance?${params}`,
    { signal },
  );
}
