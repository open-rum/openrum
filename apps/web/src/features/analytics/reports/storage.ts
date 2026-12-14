import { z } from "zod";
import type { Report } from "./eventReport";
export type Saved = {
  id: string;
  shared?: boolean;
  editable?: boolean;
  revision?: number;
  favorite: boolean;
  pinned?: boolean;
  report: Report;
};
export function storageKey(project: string, user: string) {
  return "openrum.reports.v1." + user + "." + project;
}
export function load(key: string): Saved[] {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return [];
    const data = JSON.parse(raw);
    return Array.isArray(data)
      ? data.filter(
          (s) =>
            typeof s?.report?.event === "string" &&
            Array.isArray(s.report.fields) &&
            s.report.filters,
        )
      : [];
  } catch {
    return [];
  }
}

export const reportSchema = z.object({
  name: z.string(),
  event: z.string(),
  kind: z.string(),
  days: z.number(),
  filters: z.record(z.string(), z.string()),
  fields: z.array(z.object({ id: z.string(), alias: z.string().optional() })),
  chart: z.enum(["area", "line", "stacked-bar", "ranking", "donut", "bar", "table"]),
  rank: z.string(),
  sort: z.string(),
  asc: z.boolean(),
  metric: z.string(),
});
