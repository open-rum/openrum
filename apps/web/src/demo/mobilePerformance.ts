import { buildBuckets } from "@/features/performance/mockPerformance";
import {
  MOBILE_VITALS,
  type MobileDistributionBucket,
  type MobileFacetRow,
  type MobileMetricValue,
  type MobilePerformanceResponse,
  type MobileRouteRow,
  type MobileVitalKey,
} from "@/lib/api/mobilePerformance";
import { identity } from "./samples";
import { countries, demoPlatformKind, MOBILE_DEMO_SPECS, profile, range } from "./storefront";

const BUCKET_WIDTH: Record<string, number> = {
  APP_START_COLD: 250,
  APP_START_WARM: 100,
  TTID: 150,
  TTFD: 250,
  SLOW_FRAME_RATE: 2,
  FROZEN_FRAME_RATE: 0.5,
};

function wave(seed: number, step: number): number {
  const x = Math.sin(seed * 12.9898 + step * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function makeMetric(p75: number | null, samples: number, isRate = false): MobileMetricValue {
  if (p75 === null || samples <= 0) {
    return { p50: null, p75: null, p90: null, p95: null, p99: null, samples: 0, sufficient: false };
  }
  const round = (v: number) => (isRate ? Number(v.toFixed(2)) : Math.round(v));
  return {
    p50: round(p75 * 0.72),
    p75: round(p75),
    p90: round(p75 * 1.24),
    p95: round(p75 * 1.42),
    p99: round(p75 * 1.72),
    samples,
    sufficient: samples >= 30,
  };
}

function buildDistribution(
  metricCode: string,
  p75: number,
  totalSamples: number,
  seed: number,
): MobileDistributionBucket[] {
  const width = BUCKET_WIDTH[metricCode] ?? 250;
  const mean = p75 * 0.78;
  const sigma = Math.max(width * 0.85, p75 * 0.38);
  const weights: number[] = [];
  let weightSum = 0;
  for (let b = 0; b <= 20; b += 1) {
    const center = (b + 0.5) * width;
    const z = (center - mean) / sigma;
    const base = Math.exp(-0.5 * z * z) + (b > 12 ? 0.04 * Math.exp(-(b - 12) * 0.28) : 0);
    const w = base * (0.85 + 0.3 * wave(seed, b));
    weights.push(w);
    weightSum += w;
  }
  const buckets: MobileDistributionBucket[] = [];
  for (let b = 0; b <= 20; b += 1) {
    const samples = Math.round((totalSamples * weights[b]) / weightSum);
    if (samples > 0) {
      buckets.push({
        from: Number((b * width).toFixed(4)),
        to: Number(((b + 1) * width).toFixed(4)),
        samples,
        ...(b === 20 ? { overflow: true } : {}),
      });
    }
  }
  return buckets;
}

export function mockMobilePerformance(
  q: URLSearchParams,
  projectId: string,
): MobilePerformanceResponse {
  const kind = demoPlatformKind(projectId);
  const platform = kind === "web" ? "ios" : kind;
  const multiOS = platform !== "harmonyos" && platform !== "ios" && platform !== "android";
  const requestedOS = q.get("os")?.trim() || "";
  const spec = MOBILE_DEMO_SPECS[platform];
  const cfg = profile(projectId);
  const { filters, window, intervalSeconds, buckets, scale: rawScale } = range(q, projectId);
  const scale =
    multiOS && requestedOS
      ? rawScale * (requestedOS === "iOS" ? 0.52 : requestedOS === "Android" ? 0.36 : 0.18)
      : rawScale;
  const isComparison = q.get("view") === "comparison";
  const requestedRoute = q.get("route")?.trim() || "";
  const requestedMetricCode = (q.get("metric") || (requestedRoute ? "TTID" : "APP_START_COLD"))
    .trim()
    .toUpperCase();
  const metricDef =
    MOBILE_VITALS.find((v) => v.code === requestedMetricCode) ??
    MOBILE_VITALS.find((v) => v.code === "TTID")!;

  const seedBase =
    platform === "ios"
      ? 17
      : platform === "react-native"
        ? 29
        : platform === "wechat-miniprogram"
          ? 37
          : 41;
  // Distinct, deterministic drift for the comparison window so period deltas & dashed curves show clearly.
  const drift = isComparison
    ? platform === "ios"
      ? 1.09
      : platform === "react-native"
        ? 1.08
        : platform === "wechat-miniprogram"
          ? 1.06
          : 1.07
    : 1;
  const latencyScale = cfg.latency * drift;

  const base =
    platform === "ios" || (multiOS && requestedOS === "iOS")
      ? { cold: 820, warm: 340, ttid: 420, ttfd: 940, slow: 3.6, frozen: 0.52 }
      : multiOS && requestedOS === "Android"
        ? { cold: 1120, warm: 450, ttid: 550, ttfd: 1290, slow: 5.9, frozen: 1.02 }
        : platform === "wechat-miniprogram"
          ? { cold: 680, warm: 300, ttid: 340, ttfd: 820, slow: 2.9, frozen: 0.45 }
          : platform === "react-native" || platform === "flutter"
            ? { cold: 980, warm: 410, ttid: 490, ttfd: 1120, slow: 4.8, frozen: 0.78 }
            : { cold: 1180, warm: 470, ttid: 580, ttfd: 1380, slow: 6.4, frozen: 1.15 };

  const routeSpecs = spec.routes.map((route, idx) => {
    const weight = Math.max(0.06, 0.34 - idx * 0.042);
    const screenViews = Math.max(45, Math.round(scale * 4200 * weight));
    const routeFactor = 0.84 + ((idx * 17 + seedBase) % 9) * 0.075;
    const isLauncher = idx === 0;
    const launchSamples = isLauncher ? Math.max(35, Math.round(screenViews * 0.32)) : 0;
    const ttidSamples = Math.max(32, Math.round(screenViews * 0.78));
    const ttfdSamples = Math.max(30, Math.round(screenViews * 0.65));
    const frameSamples = Math.max(32, Math.round(screenViews * 0.86));
    return {
      route,
      screenViews,
      appStartCold: makeMetric(isLauncher ? base.cold * latencyScale : null, launchSamples),
      appStartWarm: makeMetric(
        isLauncher && !multiOS ? base.warm * latencyScale : null,
        Math.round(launchSamples * 0.68),
      ),
      ttid: makeMetric(base.ttid * routeFactor * latencyScale, ttidSamples),
      ttfd: makeMetric(base.ttfd * routeFactor * latencyScale, ttfdSamples),
      slowFrameRate: makeMetric(base.slow * routeFactor * latencyScale, frameSamples, true),
      frozenFrameRate: makeMetric(base.frozen * routeFactor * latencyScale, frameSamples, true),
    } satisfies MobileRouteRow;
  });

  const activeRouteRow = requestedRoute
    ? (routeSpecs.find((r) => r.route === requestedRoute) ?? routeSpecs[0])
    : null;

  const totalViews = routeSpecs.reduce((sum, r) => sum + r.screenViews, 0);
  const summary: MobileRouteRow = activeRouteRow
    ? { ...activeRouteRow }
    : {
        route: "",
        screenViews: totalViews,
        appStartCold: makeMetric(
          base.cold * latencyScale,
          Math.max(40, Math.round(totalViews * 0.14)),
        ),
        appStartWarm: makeMetric(
          multiOS ? null : base.warm * latencyScale,
          Math.max(35, Math.round(totalViews * 0.09)),
        ),
        ttid: makeMetric(
          base.ttid * 1.06 * latencyScale,
          Math.max(80, Math.round(totalViews * 0.78)),
        ),
        ttfd: makeMetric(
          base.ttfd * 1.08 * latencyScale,
          Math.max(70, Math.round(totalViews * 0.64)),
        ),
        slowFrameRate: makeMetric(
          base.slow * 1.05 * latencyScale,
          Math.max(80, Math.round(totalViews * 0.86)),
          true,
        ),
        frozenFrameRate: makeMetric(
          base.frozen * 1.06 * latencyScale,
          Math.max(80, Math.round(totalViews * 0.86)),
          true,
        ),
      };

  const trend = buckets.map((bucket, idx) => {
    const phase = isComparison ? 2.1 : 0.4;
    const jitter = 0.88 + 0.22 * Math.sin(idx * 0.55 + phase) + 0.08 * wave(seedBase, idx);
    const perBucket = Math.max(1, Math.round(summary.screenViews / Math.max(1, buckets.length)));
    const scalePoint = (m: MobileMetricValue, isRate = false) =>
      m.p75 === null
        ? makeMetric(null, 0, isRate)
        : makeMetric(
            m.p75 * jitter,
            Math.max(
              6,
              Math.round(
                (m.samples / Math.max(1, buckets.length)) * (0.85 + 0.3 * wave(idx + 3, seedBase)),
              ),
            ),
            isRate,
          );
    return {
      bucket,
      screenViews: perBucket,
      appStartCold: scalePoint(summary.appStartCold),
      appStartWarm: scalePoint(summary.appStartWarm),
      ttid: scalePoint(summary.ttid),
      ttfd: scalePoint(summary.ttfd),
      slowFrameRate: scalePoint(summary.slowFrameRate, true),
      frozenFrameRate: scalePoint(summary.frozenFrameRate, true),
    };
  });

  if (isComparison) {
    return {
      ...window,
      intervalSeconds,
      summary,
      trend,
      routes: [],
    };
  }

  let detail: MobilePerformanceResponse["detail"];
  if (requestedRoute && activeRouteRow) {
    const activeMetric = activeRouteRow[metricDef.key as MobileVitalKey];
    const baseP75 = activeMetric.p75 ?? base.ttid * latencyScale;
    const isRate = metricDef.unit === "%";
    const totalSamples = Math.max(40, activeMetric.samples);

    const buildFacets = (
      values: readonly string[],
      multipliers: readonly number[],
      withFirstSeen = false,
    ): MobileFacetRow[] =>
      values.map((value, idx) => {
        const share = Math.max(0.08, 0.44 - idx * 0.09);
        const samples = Math.max(8, Math.round(totalSamples * share));
        const mult = multipliers[idx] ?? 1;
        const facet: MobileFacetRow = {
          value,
          metric: makeMetric(baseP75 * mult, samples, isRate),
        };
        if (withFirstSeen) {
          const spanMs = filters.to.getTime() - filters.from.getTime();
          const offset = idx === 0 ? 0.62 : idx === 1 ? 0.12 : 0.02;
          facet.firstSeen = new Date(filters.from.getTime() + spanMs * offset).toISOString();
        }
        return facet;
      });

    const routeIdx = Math.max(0, spec.routes.indexOf(activeRouteRow.route as never));
    const sampleCount = 15;
    const spanMs = Math.max(60_000, filters.to.getTime() - filters.from.getTime());
    const filteredModels =
      multiOS && requestedOS
        ? spec.deviceModels.filter((m) =>
            requestedOS === "iOS"
              ? m.startsWith("iPhone") || m.startsWith("iPad")
              : requestedOS === "HarmonyOS"
                ? m.includes("HUAWEI")
                : requestedOS === "macOS"
                  ? m.includes("MacBook")
                  : !m.includes("HUAWEI") &&
                    !m.startsWith("iPhone") &&
                    !m.startsWith("iPad") &&
                    !m.includes("MacBook"),
          )
        : spec.deviceModels;
    const filteredOSVersions =
      multiOS && requestedOS
        ? spec.osVersions.filter((v) => v.startsWith(requestedOS))
        : spec.osVersions;
    const activeModels = filteredModels.length > 0 ? filteredModels : spec.deviceModels;
    const activeOSVersions = filteredOSVersions.length > 0 ? filteredOSVersions : spec.osVersions;

    const samples = Array.from({ length: sampleCount }, (_, i) => {
      const ts = new Date(
        filters.to.getTime() - Math.round(((i + 1) / (sampleCount + 2)) * spanMs),
      ).toISOString();
      const ident = identity(6, 2, (routeIdx * 11 + i) % 80, filters.environment, ts, cfg.slot);
      const val = baseP75 * (2.05 - i * 0.055);
      const deviceModel = activeModels[i % activeModels.length];
      const sampleOS = multiOS
        ? requestedOS ||
          (deviceModel.startsWith("iPhone") || deviceModel.startsWith("iPad")
            ? "iOS"
            : deviceModel.includes("MacBook")
              ? "macOS"
              : deviceModel.includes("HUAWEI")
                ? "HarmonyOS"
                : "Android")
        : spec.os;
      return {
        eventId: ident.eventId,
        timestamp: ts,
        value: isRate ? Number(val.toFixed(2)) : Math.round(val),
        pageUrl: activeRouteRow.route.startsWith("/")
          ? `app://com.acme.shop${activeRouteRow.route}`
          : `app://${activeRouteRow.route}`,
        os: sampleOS,
        osVersion:
          activeOSVersions
            .filter((v) => v.startsWith(sampleOS))[0]
            ?.replace(sampleOS, "")
            .trim() || activeOSVersions[i % activeOSVersions.length],
        deviceModel,
        deviceType: i % 5 === 4 ? "tablet" : "mobile",
        country: countries[i % countries.length],
        release: spec.releases[i % spec.releases.length],
        sessionId: ident.sessionId,
      };
    });

    detail = {
      route: activeRouteRow.route,
      metric: metricDef.code,
      distribution: buildDistribution(metricDef.code, baseP75, totalSamples, seedBase + routeIdx),
      deviceModels: buildFacets(activeModels, [0.82, 0.9, 1.04, 1.28, 0.94]),
      releases: buildFacets(spec.releases, [0.91, 1.05, 1.16], true),
      osVersions: buildFacets(activeOSVersions, [0.89, 0.96, 1.14, 1.29]),
      deviceTypes: buildFacets(["mobile", "tablet"], [1.02, 0.88]),
      countries: buildFacets(countries, [0.88, 1.02, 0.94, 0.97, 1.08, 0.95]),
      samples,
    };
  }

  return {
    ...window,
    intervalSeconds,
    summary,
    trend,
    routes: requestedRoute ? [] : routeSpecs,
    nativeBuilds:
      platform === "react-native" &&
      !requestedRoute &&
      !q.get("country") &&
      !q.get("deviceType") &&
      !q.get("osVersion")
        ? nativeCohorts(q, projectId).builds
        : undefined,
    releases: requestedRoute
      ? undefined
      : spec.releases.map((release, i) => {
          const share = [0.55, 0.32, 0.13][i] ?? 0.05;
          const sessions = Math.round((totalViews * share) / 4);
          const factor = [0.91, 1.05, 1.16][i] ?? 1;
          const metric = (value: number, rate = false) =>
            makeMetric(value * latencyScale * factor, sessions, rate);
          return {
            release,
            sessions,
            visitors: Math.round(sessions * 0.85),
            errorSessions: Math.round(sessions * (0.014 + i * 0.009)),
            metrics: {
              route: "",
              screenViews: Math.round(totalViews * share),
              appStartCold: metric(base.cold),
              appStartWarm: multiOS ? makeMetric(null, 0) : metric(base.warm),
              ttid: metric(base.ttid),
              ttfd: metric(base.ttfd),
              slowFrameRate: metric(base.slow, true),
              frozenFrameRate: metric(base.frozen, true),
            },
          };
        }),
    detail,
    facets: {
      releases: spec.releases.map((value, i) => ({
        value,
        samples: Math.max(20, Math.round(totalViews * (0.55 - i * 0.18))),
      })),
      osVersions: spec.osVersions.map((value, i) => ({
        value,
        samples: Math.max(15, Math.round(totalViews * (0.42 - i * 0.09))),
      })),
      deviceTypes: [
        { value: "mobile", samples: Math.round(totalViews * 0.86) },
        { value: "tablet", samples: Math.round(totalViews * 0.14) },
      ],
      countries: countries.map((value, i) => ({
        value,
        samples: Math.max(15, Math.round(totalViews * (0.28 - i * 0.03))),
      })),
      routes: routeSpecs.map((row) => ({ value: row.route, samples: row.screenViews })),
    },
  };
}

function nativeCohorts(q: URLSearchParams, projectId: string) {
  const { filters, window, intervalSeconds, scale } = range(q, projectId);
  const seconds = Math.max(intervalSeconds, 3600);
  const buckets = buildBuckets(filters.from, filters.to, seconds);
  const builds = MOBILE_DEMO_SPECS["react-native"].releases
    .flatMap((release, index) =>
      ["Android", "iOS"].map((os) => {
        const sessions = Math.max(
          12,
          Math.round(24000 * scale * [0.55, 0.32, 0.13][index] * (os === "Android" ? 0.45 : 0.55)),
        );
        const crashedSessions = Math.max(1, Math.round(sessions * [0.008, 0.004, 0.002][index]));
        return {
          release,
          os,
          dist: (os === "Android" ? "android-" : "ios-") + release.slice(3).replaceAll(".", ""),
          sessions,
          users: Math.round(sessions * 0.7),
          crashedSessions,
          crashedUsers: Math.ceil(crashedSessions * 0.85),
        };
      }),
    )
    .filter(
      (row) =>
        (!filters.release || row.release === filters.release) &&
        (!q.get("os") || q.get("os") === row.os),
    );
  const totals = builds.reduce(
    (sum, b) => ({
      sessions: sum.sessions + b.sessions,
      users: sum.users + b.users,
      crashedSessions: sum.crashedSessions + b.crashedSessions,
      crashedUsers: sum.crashedUsers + b.crashedUsers,
      androidSessions: sum.androidSessions + (b.os === "Android" ? b.sessions : 0),
      anrSessions: sum.anrSessions + (b.os === "Android" ? Math.round(b.sessions * 0.003) : 0),
    }),
    {
      sessions: 0,
      users: 0,
      crashedSessions: 0,
      crashedUsers: 0,
      androidSessions: 0,
      anrSessions: 0,
    },
  );
  const weights = buckets.map(
    (_, i) => 1 + ((i * 7) % 5) + (i === Math.floor(buckets.length * 0.7) ? 12 : 0),
  );
  const weight = weights.reduce((a, b) => a + b, 0);
  let prefix = 0;
  const trend = totals.sessions
    ? buckets.map((at, i) => {
        const share = (n: number) =>
          Math.round((n * (prefix + weights[i])) / weight) - Math.round((n * prefix) / weight);
        const point = {
          bucket: new Date(at).toISOString(),
          sessions: share(totals.sessions),
          users: share(totals.users),
          crashedSessions: share(totals.crashedSessions),
          crashedUsers: share(totals.crashedUsers),
          androidSessions: share(totals.androidSessions),
          anrSessions: share(totals.anrSessions),
        };
        prefix += weights[i];
        return point;
      })
    : [];
  return {
    builds,
    overview: { ...window, intervalSeconds: seconds, native: { ...totals, trend } },
  };
}

export function mockNativeHealth(q: URLSearchParams, projectId: string) {
  if (q.get("view") === "native-marker")
    return {
      nativeMarker: new Date(range(q, projectId).filters.to.getTime() - 90000).toISOString(),
    };
  return nativeCohorts(q, projectId).overview;
}

// The demo uses the same three intersecting dimensions as the production rollup.
export function mockWeChatExperience(q: URLSearchParams, projectId: string) {
  const dims = {
    scene: ["1007", "1011", "1089", "1005", "1008"],
    wechatVersion: ["8.0.55", "8.0.54", "8.0.53"],
    baseLibrary: ["3.7.0", "3.6.6", "3.6.5"],
  };
  const keys = Object.keys(dims) as (keyof typeof dims)[];
  const { scale } = range(q, projectId);
  const { summary } = mockMobilePerformance(q, projectId);
  const share = (key: keyof typeof dims, value: string) => {
    const i = dims[key].indexOf(value);
    return i < 0
      ? 0
      : (dims[key].length === 5 ? [0.32, 0.26, 0.19, 0.14, 0.09] : [0.53, 0.31, 0.16])[i];
  };
  const volume = keys.reduce(
    (n, key) => (q.get(key) ? n * share(key, q.get(key)!) : n),
    scale * 4200 * (q.get("os") ? 0.42 : 1),
  );
  const make = (dimension: string, value: string, n: number, i: number) => {
    const visitors = Math.round(n);
    const factor = 1 + i * 0.08;
    return {
      dimension,
      value,
      visitors,
      sessions: Math.round(n * 1.55),
      affected: Math.round(n * (0.01 + i * 0.003)),
      requests: Math.round(n * 12),
      failures: Math.round(n * (0.07 + i * 0.02)),
      cold:
        summary.appStartCold.p75 === null ? null : Math.round(summary.appStartCold.p75 * factor),
      initial: summary.ttid.p75 === null ? null : Math.round(summary.ttid.p75 * factor),
      interactive: summary.ttfd.p75 === null ? null : Math.round(summary.ttfd.p75 * factor),
    };
  };
  return {
    wechat: volume
      ? [
          make("total", "all", volume, 0),
          ...keys.flatMap((key) =>
            dims[key].flatMap((v, i) =>
              q.get(key) && q.get(key) !== v
                ? []
                : [make(key, v, q.get(key) ? volume : volume * share(key, v), i)],
            ),
          ),
        ]
      : [],
  };
}
