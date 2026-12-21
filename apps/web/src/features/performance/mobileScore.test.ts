import { describe, expect, it } from "vitest";
import { MOBILE_VITALS, type MobileRouteRow } from "@/lib/api/mobilePerformance";
import { mobileRatingShares, mobileVitalScore, overallMobileScore } from "./mobileScore";

function metric(p75: number | null, samples = 100) {
  return {
    p50: p75 === null ? null : p75 * 0.75,
    p75,
    p90: p75 === null ? null : p75 * 1.25,
    p95: p75 === null ? null : p75 * 1.4,
    p99: p75 === null ? null : p75 * 1.6,
    samples,
    sufficient: samples >= 30,
  };
}

describe("mobileScore", () => {
  it("scores metrics along the good/poor piecewise curve", () => {
    const cold = MOBILE_VITALS.find((v) => v.key === "appStartCold")!;
    expect(mobileVitalScore(cold, 0)).toBe(100);
    expect(mobileVitalScore(cold, 1000)).toBe(90);
    expect(mobileVitalScore(cold, 2500)).toBe(50);
    expect(mobileVitalScore(cold, 5000)).toBe(0);
    expect(mobileVitalScore(cold, null)).toBeNull();
  });

  it("renormalizes composite score weights when some metrics have zero samples", () => {
    const summary: MobileRouteRow = {
      route: "",
      screenViews: 1200,
      appStartCold: metric(1000, 120), // score 90, weight 30
      appStartWarm: metric(400, 80),
      ttid: metric(600, 200), // score 90, weight 25
      ttfd: metric(1100, 180),
      slowFrameRate: metric(null, 0), // missing
      frozenFrameRate: metric(null, 0), // missing
    };
    const result = overallMobileScore(summary);
    expect(result.score).toBe(90);
    expect(result.available).toBe(2);
    expect(result.complete).toBe(false);
  });

  it("splits good/needs-improvement/poor distribution shares accurately", () => {
    const ttid = MOBILE_VITALS.find((v) => v.key === "ttid")!;
    // good <= 600, poor > 1500
    const shares = mobileRatingShares(
      [
        { from: 0, to: 150, samples: 10 },
        { from: 450, to: 600, samples: 40 },
        { from: 900, to: 1050, samples: 30 },
        { from: 1500, to: 1650, samples: 20 },
      ],
      ttid,
    );
    expect(shares).not.toBeNull();
    expect(shares!.total).toBe(100);
    expect(shares!.good).toBeCloseTo(0.5);
    expect(shares!.needsImprovement).toBeCloseTo(0.3);
    expect(shares!.poor).toBeCloseTo(0.2);
    expect(shares!.approximate).toBe(false);
  });
});
