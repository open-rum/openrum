export const common = ["country", "browser", "device", "source"];
export const basics = ["count", "users", "sessions", "perUser", "share"];
export const aggregations = ["sum", "avg", "min", "max", "p95"];
export const additive = (id: string) => id === "count" || id.startsWith("sum.");
export type Column = { id: string; alias?: string };
export type Report = {
  name: string;
  event: string;
  kind: string;
  environment?: string;
  days: number;
  fields: Column[];
  filters: Record<string, string>;
  excludes?: Record<string, string[]>;
  chart: "area" | "line" | "stacked-bar" | "donut" | "ranking" | "bar" | "table";
  metric: string;
  rank: string;
  sort: string;
  asc: boolean;
};
export const isMetric = (id: string) =>
  basics.includes(id) || aggregations.includes(id.split(".")[0]);
export type Row = Record<string, string | number>;

export function newReport(kind: string, event: string): Report {
  return {
    kind,
    event,
    name: "",
    days: 7,
    filters: {},
    fields: [{ id: "country" }, { id: "count" }, { id: "users" }, { id: "sessions" }],
    chart: "area",
    rank: "country",
    metric: "count",
    sort: "count",
    asc: false,
  };
}
