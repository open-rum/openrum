import { z } from "zod";
import { requestJSON } from "./client";
import type { MobilePerformanceFilters } from "./mobilePerformance";

export const wxDimensions = ["scene", "wechatVersion", "baseLibrary"] as const;
export type WxDimension = (typeof wxDimensions)[number];
export type WxSelection = Partial<Record<WxDimension, string>>;
const count = z.number().int().nonnegative();
const duration = z.number().nonnegative().nullable();
export const experienceSchema = z.object({
  wechat: z
    .array(
      z.object({
        dimension: z.enum(["total", ...wxDimensions]),
        value: z.string(),
        visitors: count,
        affected: count,
        sessions: count,
        requests: count,
        failures: count,
        cold: duration,
        initial: duration,
        interactive: duration,
      }),
    )
    .default([]),
});
export type ExperienceRow = z.infer<typeof experienceSchema>["wechat"][number];
export type ExperienceFilters = Pick<
  MobilePerformanceFilters,
  "projectId" | "from" | "to" | "environment" | "release" | "route" | "os"
> &
  WxSelection;
export function getWeChatExperience(f: ExperienceFilters, signal?: AbortSignal) {
  const params = new URLSearchParams({
    view: "wechat",
    from: f.from.toISOString(),
    to: f.to.toISOString(),
  });
  for (const key of ["environment", "release", "route", "os", ...wxDimensions] as const) {
    const value = f[key];
    if (value) params.set(key, value);
  }
  return requestJSON(
    experienceSchema,
    `/api/v1/projects/${encodeURIComponent(f.projectId)}/mobile-performance?${params}`,
    { signal },
  );
}
