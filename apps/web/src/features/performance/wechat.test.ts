import { expect, it } from "vitest";
import { experienceRate, sceneLabel, wechatVitals } from "./wechat";
import { mobileVitalRating } from "@/lib/api/mobilePerformance";
it("distinguishes no requests from a genuine zero success rate", () => {
  expect(experienceRate(0, 0)).toBe("—");
  expect(experienceRate(0, 4)).toBe("0%");
  expect(experienceRate(11, 10)).toBe("—");
  expect(experienceRate(3, 4)).toBe("75%");
});
it("retains the numeric scene even for unrecognized entry points", () => {
  expect(sceneLabel("1011")).toContain("1011");
  expect(sceneLabel("9988")).toBe("9988");
});
it("uses Mini Program thresholds even where the native mobile rating differs", () => {
  const cold = wechatVitals.find((d) => d.key === "appStartCold")!;
  expect(mobileVitalRating(cold, 1500)).toBe("good");
  expect(mobileVitalRating(cold, 3000)).toBe("needs-improvement");
  expect(mobileVitalRating(cold, 3001)).toBe("poor");
});
