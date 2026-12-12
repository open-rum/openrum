import { tr } from "@/i18n/dashboard";
import type { BehaviorAnalyticsResponse } from "@/lib/api/analytics";
import type { OverviewResponse } from "@/lib/api/client";
import type {
  MetricChange,
  MetricMeta,
  MetricsQueryParams,
  MetricsResult,
  MetricValue,
} from "@/lib/api/metricsQuery";
import type { OverviewFilters } from "@/lib/filters/schema";
import { DASHBOARD_MAX_POINTS } from "./chartDensity";
import type { Widget } from "./model";
import { catalogQueryParams, type DashboardData } from "./queries";

type MetricSpec = {
  meta: MetricMeta;
  /** Peak-ish baseline per bucket or scalar value (ratios in 0..1). */
  base: number;
  /** Relative variance around the daily curve (0..0.4). */
  jitter: number;
  /** Change vs previous period: percent for non-ratios, percentage points for ratios. */
  delta: number;
  /** Average sample count per bucket. */
  samplesPerBucket: number;
  /** Curve phase shift so sibling metrics stay visually distinct. */
  phase: number;
};

const METRIC_SPECS: Record<string, MetricSpec> = {
  "measurement.estimated": {
    meta: {
      id: "measurement.estimated",
      label: tr("总金额"),
      description: tr("按采样率还原的业务金额汇总"),
      unit: "number",
      weighting: "estimated",
      kind: "sum",
      direction: "up",
      approximate: false,
      additiveOverTime: true,
      additive: true,
    },
    base: 36_200,
    jitter: 0.14,
    delta: 8.4,
    samplesPerBucket: 44,
    phase: 0.1,
  },
  "measurement.avg": {
    meta: {
      id: "measurement.avg",
      label: tr("客单价"),
      description: tr("单次成交平均金额"),
      unit: "number",
      weighting: "none",
      kind: "average",
      direction: "up",
      approximate: false,
      additiveOverTime: false,
      additive: false,
    },
    base: 1_120,
    jitter: 0.14,
    delta: 2.3,
    samplesPerBucket: 44,
    phase: 0.5,
  },
  "measurement.p50": {
    meta: {
      id: "measurement.p50",
      label: tr("金额 P50"),
      description: tr("订单金额中位数"),
      unit: "number",
      weighting: "none",
      kind: "quantile",
      direction: "neutral",
      approximate: true,
      additiveOverTime: false,
      additive: false,
    },
    base: 620,
    jitter: 0.07,
    delta: 1.9,
    samplesPerBucket: 44,
    phase: 0.3,
  },
  "measurement.p90": {
    meta: {
      id: "measurement.p90",
      label: tr("金额 P90"),
      description: tr("订单金额 P90"),
      unit: "number",
      weighting: "none",
      kind: "quantile",
      direction: "neutral",
      approximate: true,
      additiveOverTime: false,
      additive: false,
    },
    base: 1_840,
    jitter: 0.1,
    delta: 4.1,
    samplesPerBucket: 44,
    phase: 0.7,
  },
  "behavior.events": {
    meta: {
      id: "behavior.events",
      label: tr("事件数"),
      description: tr("按采样率还原的行为事件次数"),
      unit: "count",
      weighting: "estimated",
      kind: "count",
      direction: "up",
      approximate: false,
      additiveOverTime: true,
      additive: true,
    },
    base: 1_820,
    jitter: 0.11,
    delta: 6.8,
    samplesPerBucket: 180,
    phase: 0.2,
  },
  "traffic.pageViews": {
    meta: {
      id: "traffic.pageViews",
      label: "PV",
      description: tr("页面浏览次数（按采样率还原）"),
      unit: "count",
      weighting: "estimated",
      kind: "count",
      direction: "up",
      approximate: false,
      additiveOverTime: true,
      additive: true,
    },
    base: 7_850,
    jitter: 0.09,
    delta: 11.2,
    samplesPerBucket: 785,
    phase: 0,
  },
  "traffic.uniqueUsers": {
    meta: {
      id: "traffic.uniqueUsers",
      label: "UV",
      description: tr("独立访问用户数"),
      unit: "count",
      weighting: "none",
      kind: "cardinality",
      direction: "up",
      approximate: true,
      additiveOverTime: false,
      additive: false,
    },
    base: 3_420,
    jitter: 0.08,
    delta: 9.6,
    samplesPerBucket: 610,
    phase: 0.35,
  },
  "traffic.sessions": {
    meta: {
      id: "traffic.sessions",
      label: tr("会话数"),
      description: tr("发生过页面浏览的会话数"),
      unit: "count",
      weighting: "none",
      kind: "cardinality",
      direction: "up",
      approximate: true,
      additiveOverTime: false,
      additive: false,
    },
    base: 4_680,
    jitter: 0.09,
    delta: 8.9,
    samplesPerBucket: 640,
    phase: 0.15,
  },
  "traffic.errors": {
    meta: {
      id: "traffic.errors",
      label: tr("错误数"),
      description: tr("捕获到的前端错误事件数"),
      unit: "count",
      weighting: "estimated",
      kind: "count",
      direction: "down",
      semantic: "danger",
      approximate: false,
      additiveOverTime: true,
      additive: true,
    },
    base: 58,
    jitter: 0.24,
    delta: -12.4,
    samplesPerBucket: 58,
    phase: 1.1,
  },
  "traffic.errorRate": {
    meta: {
      id: "traffic.errorRate",
      label: tr("错误率"),
      description: tr("发生错误的会话占比"),
      unit: "ratio",
      weighting: "none",
      kind: "ratio",
      direction: "down",
      semantic: "danger",
      approximate: false,
      additiveOverTime: false,
      additive: false,
    },
    base: 0.0086,
    jitter: 0.22,
    delta: -0.24,
    samplesPerBucket: 620,
    phase: 1.3,
  },
  "traffic.apiFailureRate": {
    meta: {
      id: "traffic.apiFailureRate",
      label: tr("API 失败率"),
      description: tr("4xx / 5xx 与网络异常请求占比"),
      unit: "ratio",
      weighting: "none",
      kind: "ratio",
      direction: "down",
      semantic: "warning",
      approximate: false,
      additiveOverTime: false,
      additive: false,
    },
    base: 0.0054,
    jitter: 0.2,
    delta: -0.16,
    samplesPerBucket: 940,
    phase: 1.7,
  },
  "vitals.lcpP75": {
    meta: {
      id: "vitals.lcpP75",
      label: "LCP P75",
      description: tr("最大内容绘制第 75 百分位"),
      unit: "ms",
      weighting: "none",
      kind: "quantile",
      direction: "down",
      approximate: true,
      additiveOverTime: false,
      additive: false,
      thresholds: { good: 2500, poor: 4000 },
    },
    base: 1_840,
    jitter: 0.08,
    delta: -5.8,
    samplesPerBucket: 420,
    phase: 0.9,
  },
  "vitals.inpP75": {
    meta: {
      id: "vitals.inpP75",
      label: "INP P75",
      description: tr("交互到下次绘制第 75 百分位"),
      unit: "ms",
      weighting: "none",
      kind: "quantile",
      direction: "down",
      approximate: true,
      additiveOverTime: false,
      additive: false,
      thresholds: { good: 200, poor: 500 },
    },
    base: 128,
    jitter: 0.1,
    delta: -4.2,
    samplesPerBucket: 310,
    phase: 1.4,
  },
  "vitals.clsP75": {
    meta: {
      id: "vitals.clsP75",
      label: "CLS P75",
      description: tr("累积布局偏移第 75 百分位"),
      unit: "score",
      weighting: "none",
      kind: "quantile",
      direction: "down",
      approximate: true,
      additiveOverTime: false,
      additive: false,
      thresholds: { good: 0.1, poor: 0.25 },
    },
    base: 0.042,
    jitter: 0.14,
    delta: -7.5,
    samplesPerBucket: 390,
    phase: 2.0,
  },
  "api.requests": {
    meta: {
      id: "api.requests",
      label: tr("API 请求数"),
      description: tr("采集到的接口请求总量"),
      unit: "count",
      weighting: "estimated",
      kind: "count",
      direction: "neutral",
      approximate: false,
      additiveOverTime: true,
      additive: true,
    },
    base: 14_200,
    jitter: 0.09,
    delta: 9.4,
    samplesPerBucket: 1_420,
    phase: 0.25,
  },
  "api.failureRate": {
    meta: {
      id: "api.failureRate",
      label: tr("API 失败率"),
      description: tr("失败请求占总请求的比例"),
      unit: "ratio",
      weighting: "none",
      kind: "ratio",
      direction: "down",
      semantic: "warning",
      approximate: false,
      additiveOverTime: false,
      additive: false,
    },
    base: 0.0054,
    jitter: 0.2,
    delta: -0.16,
    samplesPerBucket: 940,
    phase: 1.7,
  },
  "api.clientErrorRate": {
    meta: {
      id: "api.clientErrorRate",
      label: tr("4xx 占比"),
      description: tr("客户端错误状态码占比"),
      unit: "ratio",
      weighting: "none",
      kind: "ratio",
      direction: "down",
      approximate: false,
      additiveOverTime: false,
      additive: false,
    },
    base: 0.0034,
    jitter: 0.18,
    delta: -0.08,
    samplesPerBucket: 940,
    phase: 0.8,
  },
  "api.serverErrorRate": {
    meta: {
      id: "api.serverErrorRate",
      label: tr("5xx 占比"),
      description: tr("服务端错误状态码占比"),
      unit: "ratio",
      weighting: "none",
      kind: "ratio",
      direction: "down",
      semantic: "danger",
      approximate: false,
      additiveOverTime: false,
      additive: false,
    },
    base: 0.0014,
    jitter: 0.28,
    delta: -0.05,
    samplesPerBucket: 940,
    phase: 1.6,
  },
  "api.networkErrorRate": {
    meta: {
      id: "api.networkErrorRate",
      label: tr("网络失败占比"),
      description: tr("超时或断网等无响应请求占比"),
      unit: "ratio",
      weighting: "none",
      kind: "ratio",
      direction: "down",
      semantic: "warning",
      approximate: false,
      additiveOverTime: false,
      additive: false,
    },
    base: 0.0009,
    jitter: 0.24,
    delta: -0.03,
    samplesPerBucket: 940,
    phase: 2.3,
  },
  "api.durationP50": {
    meta: {
      id: "api.durationP50",
      label: "API P50",
      description: tr("接口响应耗时中位数"),
      unit: "ms",
      weighting: "none",
      kind: "quantile",
      direction: "down",
      approximate: true,
      additiveOverTime: false,
      additive: false,
    },
    base: 118,
    jitter: 0.1,
    delta: -3.2,
    samplesPerBucket: 940,
    phase: 0.4,
  },
  "api.durationP75": {
    meta: {
      id: "api.durationP75",
      label: "API P75",
      description: tr("接口响应耗时第 75 百分位"),
      unit: "ms",
      weighting: "none",
      kind: "quantile",
      direction: "down",
      approximate: true,
      additiveOverTime: false,
      additive: false,
    },
    base: 246,
    jitter: 0.12,
    delta: -4.1,
    samplesPerBucket: 940,
    phase: 0.9,
  },
  "api.durationP95": {
    meta: {
      id: "api.durationP95",
      label: "API P95",
      description: tr("接口响应耗时第 95 百分位"),
      unit: "ms",
      weighting: "none",
      kind: "quantile",
      direction: "down",
      approximate: true,
      additiveOverTime: false,
      additive: false,
    },
    base: 612,
    jitter: 0.16,
    delta: -6.4,
    samplesPerBucket: 940,
    phase: 1.5,
  },
  "issues.events": {
    meta: {
      id: "issues.events",
      label: tr("错误事件数"),
      description: tr("归类到问题的错误事件次数"),
      unit: "count",
      weighting: "estimated",
      kind: "count",
      direction: "down",
      semantic: "danger",
      approximate: false,
      additiveOverTime: true,
      additive: true,
    },
    base: 62,
    jitter: 0.22,
    delta: -11.5,
    samplesPerBucket: 62,
    phase: 1.2,
  },
  "issues.users": {
    meta: {
      id: "issues.users",
      label: tr("受影响用户"),
      description: tr("遇到错误的独立用户数"),
      unit: "count",
      weighting: "none",
      kind: "cardinality",
      direction: "down",
      approximate: true,
      additiveOverTime: false,
      additive: false,
    },
    base: 29,
    jitter: 0.2,
    delta: -8.3,
    samplesPerBucket: 29,
    phase: 1.0,
  },
  "issues.activeIssues": {
    meta: {
      id: "issues.activeIssues",
      label: tr("活跃问题数"),
      description: tr("周期内出现过的未解决问题数"),
      unit: "count",
      weighting: "none",
      kind: "cardinality",
      direction: "down",
      approximate: false,
      additiveOverTime: false,
      additive: false,
    },
    base: 14,
    jitter: 0.15,
    delta: -12.5,
    samplesPerBucket: 14,
    phase: 0.6,
  },
  "issues.newIssues": {
    meta: {
      id: "issues.newIssues",
      label: tr("新增问题"),
      description: tr("首次出现或沉寂 30 天后复发的问题数"),
      unit: "count",
      weighting: "none",
      kind: "count",
      direction: "down",
      approximate: false,
      additiveOverTime: true,
      additive: true,
    },
    base: 2,
    jitter: 0.4,
    delta: -20,
    samplesPerBucket: 2,
    phase: 1.8,
  },
};

type DimensionGroup = { value: string; share: number; delta: number; factor?: number };

const DIMENSION_GROUPS: Record<string, DimensionGroup[]> = {
  route: [
    { value: "/checkout", share: 0.29, delta: 14.2, factor: 1.18 },
    { value: "/products/pro-kit", share: 0.23, delta: 9.8, factor: 0.94 },
    { value: "/cart", share: 0.18, delta: 6.4, factor: 1.02 },
    { value: "/", share: 0.14, delta: 4.1, factor: 0.82 },
    { value: "/search", share: 0.1, delta: -2.6, factor: 1.12 },
    { value: "/account/orders", share: 0.06, delta: 3.5, factor: 0.88 },
  ],
  source: [
    { value: "Direct", share: 0.36, delta: 11.4 },
    { value: "Organic Search", share: 0.28, delta: 8.6 },
    { value: "Paid Social", share: 0.19, delta: 15.2 },
    { value: "Referral", share: 0.11, delta: 3.4 },
    { value: "Email", share: 0.06, delta: -1.8 },
  ],
  device: [
    { value: "Desktop", share: 0.56, delta: 7.4 },
    { value: "Mobile", share: 0.38, delta: 13.8 },
    { value: "Tablet", share: 0.06, delta: 2.1 },
  ],
  browser: [
    { value: "Chrome", share: 0.58, delta: 9.2 },
    { value: "Safari", share: 0.24, delta: 11.6 },
    { value: "Edge", share: 0.11, delta: 4.3 },
    { value: "Firefox", share: 0.07, delta: -1.4 },
  ],
  country: [
    { value: "CN", share: 0.44, delta: 12.1, factor: 0.92 },
    { value: "US", share: 0.22, delta: 8.4, factor: 1.04 },
    { value: "JP", share: 0.13, delta: 6.9, factor: 0.88 },
    { value: "SG", share: 0.09, delta: 10.5, factor: 0.95 },
    { value: "GB", share: 0.07, delta: 3.8, factor: 1.09 },
    { value: "DE", share: 0.05, delta: 2.2, factor: 1.14 },
  ],
  release: [
    { value: "web@2.14.3", share: 0.54, delta: -16.4, factor: 0.85 },
    { value: "web@2.14.2", share: 0.26, delta: -8.2, factor: 1.08 },
    { value: "web@2.14.1", share: 0.13, delta: -21.0, factor: 1.15 },
    { value: "web@2.13.9", share: 0.07, delta: -34.5, factor: 1.24 },
  ],
  api: [
    { value: "POST /api/v2/checkout/apply-promo", share: 0.28, delta: -6.8, factor: 1.58 },
    { value: "POST /api/v2/orders/confirm", share: 0.24, delta: -4.2, factor: 1.36 },
    { value: "POST /api/v2/payments/intent", share: 0.2, delta: -11.3, factor: 1.18 },
    { value: "GET /api/v2/inventory/quote", share: 0.16, delta: -9.5, factor: 1.02 },
    { value: "GET /api/v2/recommendations", share: 0.12, delta: 2.4, factor: 0.86 },
  ],
  errorType: [
    { value: "TypeError", share: 0.42, delta: -14.2 },
    { value: "ChunkLoadError", share: 0.24, delta: -8.5 },
    { value: "NetworkError", share: 0.18, delta: -5.1 },
    { value: "ReferenceError", share: 0.1, delta: -19.0 },
    { value: "RangeError", share: 0.06, delta: -3.4 },
  ],
  eventName: [
    { value: "view_item", share: 0.48, delta: 12.6 },
    { value: "add_to_cart", share: 0.24, delta: 9.8 },
    { value: "begin_checkout", share: 0.16, delta: 8.2 },
    { value: "purchase", share: 0.12, delta: 7.4 },
  ],
};

function specFor(metricId: string, params?: MetricsQueryParams): MetricSpec {
  const existing = METRIC_SPECS[metricId];
  if (existing) {
    // Tune purchase-only behavior.events so order counts match revenue & AOV coherently.
    if (metricId === "behavior.events" && params?.filters?.eventName === "purchase") {
      return {
        ...existing,
        meta: { ...existing.meta, label: tr("订单数") },
        base: 43,
        delta: 6.2,
        samplesPerBucket: 43,
      };
    }
    return existing;
  }
  return {
    meta: {
      id: metricId,
      label: metricId,
      description: tr("预览指标"),
      unit: "count",
      weighting: "none",
      kind: "count",
      direction: "neutral",
      approximate: false,
      additiveOverTime: true,
      additive: true,
    },
    base: 480,
    jitter: 0.12,
    delta: 5.2,
    samplesPerBucket: 120,
    phase: 0.4,
  };
}

/**
 * Smooth yet realistic diurnal traffic curve with a deep overnight trough, morning ramp,
 * midday breath, evening peak, and natural deterministic micro-variation.
 */
function curveAt(index: number, total: number, phase: number, jitter: number): number {
  const t = total <= 1 ? 0.5 : index / (total - 1);
  const trough = -0.26 * Math.exp(-Math.pow((t - 0.16) / 0.12, 2));
  const morning = 0.42 * Math.exp(-Math.pow((t - 0.44) / 0.13, 2));
  const evening = 0.62 * Math.exp(-Math.pow((t - 0.76) / 0.16, 2));
  const baseline = 0.44 + trough + morning + evening;
  const ripple =
    Math.sin(t * Math.PI * 7 + phase * 2.3) * 0.48 +
    Math.cos(t * Math.PI * 13 + phase * 4.1) * 0.34 +
    Math.sin(t * Math.PI * 19 + phase * 1.7) * 0.18;
  return Math.max(0.14, baseline * (1 + ripple * jitter * 0.85));
}

/**
 * Incident-style curve for error rate / API failure rate / error counts: calm low baseline
 * with 1–2 realistic short spikes so sparklines and bar charts look unmistakably real.
 */
function incidentCurveAt(index: number, total: number, phase: number): number {
  const t = total <= 1 ? 0.5 : index / (total - 1);
  const spikeA = 1.45 * Math.exp(-Math.pow((t - (0.34 + (phase % 0.14))) / 0.045, 2));
  const spikeB = 0.92 * Math.exp(-Math.pow((t - (0.71 - (phase % 0.1))) / 0.055, 2));
  const noise =
    0.16 * Math.sin(t * Math.PI * 9 + phase * 3.1) +
    0.11 * Math.cos(t * Math.PI * 17 + phase * 1.9);
  return Math.max(0.22, 0.54 + spikeA + spikeB + noise);
}

/**
 * Latency/Vitals curve: gentler diurnal load climb during busy hours while staying healthy.
 */
function latencyCurveAt(index: number, total: number, phase: number): number {
  const t = total <= 1 ? 0.5 : index / (total - 1);
  const load =
    0.26 * Math.exp(-Math.pow((t - 0.46) / 0.18, 2)) +
    0.34 * Math.exp(-Math.pow((t - 0.78) / 0.19, 2));
  const ripple =
    0.09 * Math.sin(t * Math.PI * 6 + phase * 2.4) +
    0.06 * Math.cos(t * Math.PI * 14 + phase * 3.3);
  return Math.max(0.68, 0.78 + load + ripple);
}

function buildBuckets(from: Date, to: Date, maxPoints: number) {
  const count = Math.max(12, Math.min(24, maxPoints || DASHBOARD_MAX_POINTS));
  const rawStart = from.getTime();
  const rawEnd = Math.max(to.getTime(), rawStart + count * 60_000);
  const spanMs = rawEnd - rawStart;
  // Snap to clean hour boundaries when span is >= 12h so x-axis labels read like 00:00, 06:00.
  const snapMs = spanMs >= 12 * 3_600_000 ? 3_600_000 : 300_000;
  const startMs = Math.floor(rawStart / snapMs) * snapMs;
  const intervalSeconds = Math.max(60, Math.round(spanMs / count / 1000));
  const stepMs = intervalSeconds * 1000;
  const buckets = Array.from({ length: count }, (_, index) =>
    new Date(startMs + index * stepMs).toISOString(),
  );
  return { buckets, intervalSeconds, count };
}

function roundForUnit(value: number, unit: MetricMeta["unit"]): number {
  if (unit === "ratio") return Number(Math.max(0, Math.min(1, value)).toFixed(5));
  if (unit === "score") return Number(Math.max(0, value).toFixed(3));
  if (unit === "ms") return Math.round(Math.max(1, value));
  if (unit === "count") return Math.max(0, Math.round(value));
  return Number(Math.max(0, value).toFixed(1));
}

function makeMetricValue(value: number, samples: number, unit: MetricMeta["unit"]): MetricValue {
  const rounded = roundForUnit(value, unit);
  return {
    value: rounded,
    samples: Math.max(1, Math.round(samples)),
    sufficient: true,
    ...(unit === "ratio"
      ? {
          numerator: Math.round(rounded * Math.max(1, Math.round(samples))),
          denominator: Math.max(1, Math.round(samples)),
        }
      : {}),
  };
}

function makeChange(spec: MetricSpec, overrideDelta?: number): MetricChange {
  const delta = overrideDelta ?? spec.delta;
  return spec.meta.unit === "ratio" ? { points: delta } : { percent: delta };
}

function previousFromCurrent(current: number, spec: MetricSpec, overrideDelta?: number): number {
  const delta = overrideDelta ?? spec.delta;
  if (spec.meta.unit === "ratio") {
    return Math.max(0.0002, current - delta / 100);
  }
  const factor = 1 + delta / 100;
  return factor <= 0.1 ? current : current / factor;
}

function groupsFor(params: MetricsQueryParams): DimensionGroup[] {
  if (params.groups?.length) {
    // Explicit pinned groups (e.g. e-commerce funnel events): crisp descending staircase.
    const rawWeights = params.groups.map((_, index) => Math.pow(0.56, index));
    const totalWeight = rawWeights.reduce((sum, w) => sum + w, 0);
    return params.groups.map((value, index) => ({
      value,
      share: rawWeights[index] / totalWeight,
      delta: Number((12.4 - index * 1.6).toFixed(1)),
    }));
  }
  const list = DIMENSION_GROUPS[params.dimension ?? "route"] ?? DIMENSION_GROUPS.route;
  const limit = params.topN ? Math.min(params.topN, list.length) : list.length;
  return list.slice(0, limit);
}

export function buildCatalogMock(
  params: MetricsQueryParams,
  directionOverride?: "up" | "down" | "neutral",
  timeline?: ReturnType<typeof buildBuckets> & { volume: number },
): MetricsResult {
  const { buckets, intervalSeconds, count } =
    timeline ?? buildBuckets(params.from, params.to, params.maxPoints ?? DASHBOARD_MAX_POINTS);
  const specs = params.metrics.map((id) => {
    const spec = specFor(id, params);
    if (!timeline || !(spec.meta.unit === "count" || spec.meta.additiveOverTime)) return spec;
    const { volume } = timeline;
    return { ...spec, base: spec.base * volume, samplesPerBucket: spec.samplesPerBucket * volume };
  });
  const metas = specs.map((spec, index) =>
    index === 0 && directionOverride ? { ...spec.meta, direction: directionOverride } : spec.meta,
  );
  const source = params.metrics[0]?.split(".")[0] ?? "traffic";
  const rangeMs = params.to.getTime() - params.from.getTime();
  const prevFrom = new Date(params.from.getTime() - rangeMs).toISOString();
  const prevTo = params.from.toISOString();

  const series = specs.map((spec) => ({
    metric: spec.meta.id,
    points: buckets.map((_, index) => {
      const isIncident =
        spec.meta.semantic === "danger" ||
        spec.meta.semantic === "warning" ||
        spec.meta.id.includes("Error");
      let val: number;
      let wave: number;
      if (isIncident) {
        wave = incidentCurveAt(index, count, spec.phase);
        val = spec.base * wave;
      } else if (spec.meta.unit === "ms" || spec.meta.unit === "score") {
        wave = latencyCurveAt(index, count, spec.phase);
        val = spec.base * wave;
      } else if (spec.meta.unit === "ratio") {
        wave = incidentCurveAt(index, count, spec.phase);
        val = spec.base * wave;
      } else {
        wave = curveAt(index, count, spec.phase, spec.jitter);
        val = spec.base * wave;
      }
      return makeMetricValue(val, spec.samplesPerBucket * (0.7 + wave * 0.4), spec.meta.unit);
    }),
  }));

  const totals: Record<string, MetricValue> = {};
  const previousTotals: Record<string, MetricValue> = {};
  const changes: Record<string, MetricChange> = {};

  specs.forEach((spec, idx) => {
    const pts = series[idx].points;
    const sum = pts.reduce((acc, p) => acc + (p?.value ?? 0), 0);
    const avg = sum / Math.max(1, pts.length);
    const totalSamples = pts.reduce((acc, p) => acc + (p?.samples ?? 0), 0);
    const aggregate = spec.meta.additiveOverTime
      ? sum
      : spec.meta.unit === "count"
        ? sum * 0.62
        : avg;
    totals[spec.meta.id] = makeMetricValue(aggregate, totalSamples, spec.meta.unit);
    const prevVal = previousFromCurrent(aggregate, spec);
    previousTotals[spec.meta.id] = makeMetricValue(prevVal, totalSamples * 0.94, spec.meta.unit);
    changes[spec.meta.id] = makeChange(spec);
  });

  const previousSeries = params.compare
    ? specs.map((spec, idx) => ({
        metric: spec.meta.id,
        points: series[idx].points.map((point, at) => {
          const basePrev = previousFromCurrent(point?.value ?? spec.base, spec);
          const subtleOffset = 1 + Math.sin(at * 0.7 + spec.phase) * 0.04;
          return makeMetricValue(
            basePrev * subtleOffset,
            (point?.samples ?? spec.samplesPerBucket) * 0.94,
            spec.meta.unit,
          );
        }),
      }))
    : undefined;

  const baseResult: MetricsResult = {
    from: params.from.toISOString(),
    to: params.to.toISOString(),
    shape: params.shape,
    source,
    dimension: params.dimension,
    metrics: metas,
    intervalSeconds,
    buckets,
    totals,
    comparison: params.compare
      ? {
          from: prevFrom,
          to: prevTo,
          offsetSeconds: Math.round(rangeMs / 1000),
          totals: previousTotals,
          changes,
        }
      : undefined,
    series: params.shape === "series" || params.shape === "total" ? series : undefined,
    previousSeries: params.shape === "series" ? previousSeries : undefined,
    limitReached: false,
    topN: params.topN,
    freshness: {
      latestReceivedAt: new Date(params.to.getTime() - 18_000).toISOString(),
      ageSeconds: 18,
      stale: false,
    },
  };

  if (params.shape === "seriesByDimension") {
    const dimGroups = groupsFor(params);
    const primary = specs[0];
    baseResult.groups = dimGroups.map((group, groupIndex) => ({
      value: group.value,
      points: buckets.map((_, index) => {
        const wave = curveAt(
          index,
          count,
          primary.phase + groupIndex * 0.45,
          primary.jitter * 0.85,
        );
        const scale = params.groups?.length ? 2.4 : 1;
        const raw = primary.base * scale * group.share * wave;
        return makeMetricValue(
          raw,
          Math.max(4, primary.samplesPerBucket * group.share),
          primary.meta.unit,
        );
      }),
    }));
  }

  if (params.shape === "breakdown" || params.shape === "table") {
    const dimGroups = groupsFor(params);
    baseResult.rows = dimGroups.map((group, groupIndex) => {
      const values: Record<string, MetricValue> = {};
      const previous: Record<string, MetricValue> = {};
      const rowChanges: Record<string, MetricChange> = {};

      specs.forEach((spec) => {
        const totalVal = totals[spec.meta.id]?.value ?? spec.base;
        const totalSamples = totals[spec.meta.id]?.samples ?? spec.samplesPerBucket * count;
        const isAdditive = spec.meta.unit === "count" || spec.meta.unit === "number";
        const val = isAdditive
          ? totalVal * group.share
          : totalVal * (group.factor ?? 0.9 + groupIndex * 0.06);
        const samples = Math.max(8, totalSamples * group.share);
        values[spec.meta.id] = makeMetricValue(val, samples, spec.meta.unit);
        const delta =
          spec.meta.unit === "ratio"
            ? Number((spec.delta * (0.7 + groupIndex * 0.14)).toFixed(2))
            : group.delta;
        previous[spec.meta.id] = makeMetricValue(
          previousFromCurrent(val, spec, delta),
          samples * 0.93,
          spec.meta.unit,
        );
        rowChanges[spec.meta.id] = makeChange(spec, delta);
      });

      const primary = specs[0];
      const sparkline = params.sparkline
        ? buckets.map((_, at) => {
            const wave = curveAt(at, count, primary.phase + groupIndex * 0.6, primary.jitter);
            const rowVal = values[primary.meta.id]?.value ?? primary.base;
            const ptVal =
              primary.meta.unit === "count" || primary.meta.unit === "number"
                ? (rowVal / count) * wave * 1.15
                : rowVal * (0.88 + wave * 0.2);
            return makeMetricValue(
              ptVal,
              Math.max(2, primary.samplesPerBucket * group.share),
              primary.meta.unit,
            );
          })
        : undefined;

      return {
        value: group.value,
        values,
        previous: params.compare ? previous : undefined,
        changes: params.compare ? rowChanges : undefined,
        sparkline,
      };
    });
  }

  return baseResult;
}

export function buildOverviewMock(
  filters: OverviewFilters,
  maxPoints: number,
  timeline?: ReturnType<typeof buildBuckets> & { volume: number },
): OverviewResponse {
  const { buckets, intervalSeconds, count } =
    timeline ?? buildBuckets(filters.from, filters.to, maxPoints);
  const rangeMs = filters.to.getTime() - filters.from.getTime();
  const series = buckets.map((bucket, index) => {
    const wave = curveAt(index, count, 0.1, 0.1);
    const volume = timeline?.volume ?? 1;
    const pv = Math.round(7_850 * wave * volume);
    const uv = Math.round(3_420 * wave * volume);
    const errRate = Number((0.0086 * (0.82 + wave * 0.26)).toFixed(5));
    const apiRate = Number((0.0054 * (0.85 + wave * 0.22)).toFixed(5));
    return {
      bucket,
      pageViews: { value: pv, samples: Math.round(pv * 0.1) },
      uniqueUsers: { value: uv, samples: Math.round(uv * 0.18), approximate: true },
      errorRate: {
        value: errRate,
        numerator: Math.round(pv * errRate),
        denominator: pv,
        numeratorSamples: Math.max(1, Math.round(pv * errRate * 0.1)),
        denominatorSamples: Math.round(pv * 0.1),
      },
      apiFailureRate: {
        value: apiRate,
        numerator: Math.round(pv * 1.6 * apiRate),
        denominator: Math.round(pv * 1.6),
        numeratorSamples: Math.max(1, Math.round(pv * 0.16 * apiRate)),
        denominatorSamples: Math.round(pv * 0.16),
      },
      lcp: { p75: Math.round(1_840 * (0.9 + wave * 0.16)), samples: 420, sufficient: true },
      inp: { p75: Math.round(128 * (0.88 + wave * 0.18)), samples: 310, sufficient: true },
      cls: {
        p75: Number((0.042 * (0.88 + wave * 0.2)).toFixed(3)),
        samples: 390,
        sufficient: true,
      },
    };
  });

  const totalPv = series.reduce((sum, item) => sum + item.pageViews.value, 0);
  const totalUv = Math.round(totalPv * 0.34);
  const kpis = {
    pageViews: { value: totalPv, samples: Math.round(totalPv * 0.1) },
    uniqueUsers: { value: totalUv, samples: Math.round(totalUv * 0.18), approximate: true },
    errorRate: {
      value: 0.0086,
      numerator: Math.round(totalPv * 0.0086),
      denominator: totalPv,
      numeratorSamples: Math.round(totalPv * 0.00086),
      denominatorSamples: Math.round(totalPv * 0.1),
    },
    apiFailureRate: {
      value: 0.0054,
      numerator: Math.round(totalPv * 1.6 * 0.0054),
      denominator: Math.round(totalPv * 1.6),
      numeratorSamples: Math.round(totalPv * 0.00086),
      denominatorSamples: Math.round(totalPv * 0.16),
    },
    lcp: { p75: 1_840, samples: 10_080, sufficient: true },
    inp: { p75: 128, samples: 7_440, sufficient: true },
    cls: { p75: 0.042, samples: 9_360, sufficient: true },
  };
  const previous = {
    ...kpis,
    pageViews: { value: Math.round(totalPv / 1.112), samples: Math.round((totalPv / 1.112) * 0.1) },
    uniqueUsers: {
      value: Math.round(totalUv / 1.096),
      samples: Math.round((totalUv / 1.096) * 0.18),
      approximate: true,
    },
  };

  return {
    from: filters.from.toISOString(),
    to: filters.to.toISOString(),
    intervalSeconds,
    kpis,
    comparison: {
      from: new Date(filters.from.getTime() - rangeMs).toISOString(),
      to: filters.from.toISOString(),
      previous,
      changes: {
        pageViewsPercent: 11.2,
        uniqueUsersPercent: 9.6,
        errorRatePoints: -0.24,
        apiFailureRatePoints: -0.16,
        lcpPercent: -5.8,
        inpPercent: -4.2,
        clsPercent: -7.5,
      },
    },
    series,
    topIssues: [
      {
        fingerprint: "mock-fp-discount-amount",
        title: "TypeError: Cannot read properties of undefined (reading 'discountAmount')",
        events: 1_482,
        users: 642,
        lastSeenAt: new Date(filters.to.getTime() - 4 * 60_000).toISOString(),
      },
      {
        fingerprint: "mock-fp-chunk-checkout",
        title: "ChunkLoadError: Loading chunk checkout-promo failed",
        events: 618,
        users: 314,
        lastSeenAt: new Date(filters.to.getTime() - 12 * 60_000).toISOString(),
      },
      {
        fingerprint: "mock-fp-payment-abort",
        title: "AbortError: Payment intent confirmation timed out after 8000ms",
        events: 289,
        users: 174,
        lastSeenAt: new Date(filters.to.getTime() - 27 * 60_000).toISOString(),
      },
      {
        fingerprint: "mock-fp-safari-resize",
        title: "ResizeObserver loop completed with undelivered notifications",
        events: 164,
        users: 118,
        lastSeenAt: new Date(filters.to.getTime() - 45 * 60_000).toISOString(),
      },
    ],
    freshness: {
      latestReceivedAt: new Date(filters.to.getTime() - 18_000).toISOString(),
      ageSeconds: 18,
      stale: false,
    },
  };
}

function pickEventsInterval(spanMs: number): { label: string; seconds: number } {
  const hours = spanMs / 3_600_000;
  if (hours <= 6) return { label: "15m", seconds: 900 };
  if (hours <= 48) return { label: "1h", seconds: 3_600 };
  if (hours <= 24 * 14) return { label: "6h", seconds: 21_600 };
  return { label: "1d", seconds: 86_400 };
}

function buildEventsMock(
  widget: Widget,
  filters: OverviewFilters,
  maxPoints: number,
): BehaviorAnalyticsResponse {
  const spanMs = Math.max(3_600_000, filters.to.getTime() - filters.from.getTime());
  const { label: interval, seconds } = pickEventsInterval(spanMs);
  const stepMs = seconds * 1000;
  const startMs = Math.floor(filters.from.getTime() / stepMs) * stepMs;
  const count = Math.max(
    8,
    Math.min(maxPoints || DASHBOARD_MAX_POINTS, Math.floor(spanMs / stepMs) + 1),
  );
  const buckets = Array.from({ length: count }, (_, index) =>
    new Date(startMs + index * stepMs).toISOString(),
  );
  const dimension = widget.data.source === "events" ? widget.data.dimension : "route";
  const trend = buckets.map((bucket, index) => {
    const wave = curveAt(index, count, 0.2, 0.11);
    const events = Math.round(1_240 * wave);
    return {
      bucket,
      metric: {
        events,
        estimated: Math.round(events * 1.4),
        uniqueUsers: Math.round(events * 0.42),
        uniqueSessions: Math.round(events * 0.56),
        approximate: true,
      },
    };
  });
  const totalEvents = trend.reduce((sum, item) => sum + item.metric.events, 0);
  const dimGroups =
    DIMENSION_GROUPS[
      dimension === "page" ? "route" : dimension === "event" ? "eventName" : dimension
    ] ?? DIMENSION_GROUPS.route;
  return {
    from: filters.from.toISOString(),
    to: filters.to.toISOString(),
    dimension,
    interval,
    totals: {
      events: totalEvents,
      estimated: Math.round(totalEvents * 1.4),
      uniqueUsers: Math.round(totalEvents * 0.36),
      uniqueSessions: Math.round(totalEvents * 0.48),
      approximate: true,
    },
    trend,
    breakdown: dimGroups.map((group) => {
      const ev = Math.round(totalEvents * group.share);
      return {
        value: group.value,
        metric: {
          events: ev,
          estimated: Math.round(ev * 1.4),
          uniqueUsers: Math.round(ev * 0.4),
          uniqueSessions: Math.round(ev * 0.52),
          approximate: true,
        },
      };
    }),
    catalog: DIMENSION_GROUPS.eventName.map((group) => {
      const ev = Math.round(totalEvents * group.share);
      return {
        kind: "custom",
        name: group.value,
        metric: {
          events: ev,
          estimated: Math.round(ev * 1.4),
          uniqueUsers: Math.round(ev * 0.4),
          uniqueSessions: Math.round(ev * 0.52),
          approximate: true,
        },
      };
    }),
    properties: [],
    measurements: [],
    freshness: {
      latestReceivedAt: new Date(filters.to.getTime() - 18_000).toISOString(),
      ageSeconds: 18,
      stale: false,
    },
    sampleCount: totalEvents,
    rowLimit: 20,
  };
}

/** Builds deterministic, visually realistic preview data for any dashboard widget in dev mode. */
export function buildMockDashboardData(
  widget: Widget,
  filters: OverviewFilters,
  maxPoints = DASHBOARD_MAX_POINTS,
): DashboardData {
  if (widget.data.source === "catalog") {
    return {
      source: "catalog",
      result: buildCatalogMock(
        catalogQueryParams(widget, filters, maxPoints),
        widget.data.direction,
      ),
    };
  }
  if (widget.data.source === "overview") {
    return {
      source: "overview",
      result: buildOverviewMock(filters, maxPoints),
    };
  }
  return {
    source: "events",
    result: buildEventsMock(widget, filters, maxPoints),
  };
}
