import {
  MOBILE_VITALS,
  mobileVitalRating,
  type MobileDistributionBucket,
  type MobileRating,
  type MobileRouteRow,
  type MobileVitalDefinition,
  type MobileVitalKey,
} from "@/lib/api/mobilePerformance";
import type { RatingShares } from "./routeDetailModel";

export const MOBILE_SCORE_WEIGHTS: readonly {
  key: MobileVitalKey;
  label: string;
  weight: number;
}[] = [
  { key: "appStartCold", label: "冷启动", weight: 30 },
  { key: "ttid", label: "TTID", weight: 25 },
  { key: "slowFrameRate", label: "慢帧率", weight: 25 },
  { key: "frozenFrameRate", label: "冻结帧率", weight: 20 },
] as const;

export function mobileVitalScore(def: MobileVitalDefinition, value: number | null): number | null {
  if (value === null || !Number.isFinite(value) || value < 0) return null;
  let score: number;
  if (value <= def.good) {
    score = 100 - (value / def.good) * 10;
  } else if (value <= def.poor) {
    score = 90 - ((value - def.good) / (def.poor - def.good)) * 40;
  } else {
    score = 50 - ((value - def.poor) / def.poor) * 50;
  }
  return Math.round(Math.max(0, Math.min(100, score)));
}

export type MobileScoreSector = {
  key: MobileVitalKey;
  label: string;
  weight: number;
  score: number | null;
  sufficient: boolean;
};

export type MobileOverallScore = {
  score: number | null;
  complete: boolean;
  available: number;
  metrics: MobileScoreSector[];
};

export function overallMobileScore(summary?: MobileRouteRow): MobileOverallScore {
  const metrics: MobileScoreSector[] = MOBILE_SCORE_WEIGHTS.map(({ key, label, weight }) => {
    const def = MOBILE_VITALS.find((item) => item.key === key)!;
    const metric = summary?.[key];
    const valid =
      metric &&
      metric.samples > 0 &&
      metric.p75 !== null &&
      Number.isFinite(metric.p75) &&
      metric.p75 >= 0;
    return {
      key,
      label,
      weight,
      score: valid ? mobileVitalScore(def, metric.p75) : null,
      sufficient: Boolean(valid && metric.sufficient),
    };
  });
  const available = metrics.filter((item) => item.score !== null);
  const availableWeight = available.reduce((sum, item) => sum + item.weight, 0);
  return {
    score: availableWeight
      ? Math.round(
          available.reduce((sum, item) => sum + item.score! * item.weight, 0) / availableWeight,
        )
      : null,
    complete: available.length === metrics.length && metrics.every((item) => item.sufficient),
    available: available.length,
    metrics,
  };
}

export function mobileBucketRating(
  bucket: MobileDistributionBucket,
  def: MobileVitalDefinition,
): MobileRating {
  return mobileVitalRating(def, bucket.overflow ? bucket.from : (bucket.from + bucket.to) / 2);
}

export function mobileRatingShares(
  distribution: readonly MobileDistributionBucket[],
  def: MobileVitalDefinition,
): RatingShares | null {
  const total = distribution.reduce((sum, bucket) => sum + bucket.samples, 0);
  if (!total) return null;
  let approximate = false;
  const below = (threshold: number) =>
    distribution.reduce((sum, bucket) => {
      if (bucket.overflow) return threshold >= bucket.from ? Number.NaN : sum;
      if (threshold >= bucket.to) return sum + bucket.samples;
      if (threshold <= bucket.from) return sum;
      if (bucket.samples) approximate = true;
      return sum + (bucket.samples * (threshold - bucket.from)) / (bucket.to - bucket.from);
    }, 0);
  const goodCount = below(def.good);
  const notPoorCount = below(def.poor);
  if (!Number.isFinite(goodCount) || !Number.isFinite(notPoorCount)) return null;
  return {
    good: goodCount / total,
    needsImprovement: (notPoorCount - goodCount) / total,
    poor: (total - notPoorCount) / total,
    total,
    approximate,
  };
}
