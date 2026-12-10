import { categoryColor } from "@/lib/charts/palette";
import type { PlotData, Unit } from "@/lib/charts/plotData";
import { resourceFailurePercent, type ResourceCountry } from "@/lib/api/resources";

export type CountryMetric = "loads" | "failureRate" | "p95";

export const countryMetrics: { id: CountryMetric; label: string; unit: Unit }[] = [
  { id: "loads", label: "加载量（估算）", unit: "count" },
  { id: "failureRate", label: "失败率（估算）", unit: "percent" },
  { id: "p95", label: "P95 耗时", unit: "ms" },
];

/** A country's value for one metric, or null when it cannot be told (no sampled success). */
export function countryMetricValue(country: ResourceCountry, metric: CountryMetric) {
  if (metric === "loads") return Math.round(country.estimated);
  if (metric === "failureRate") return resourceFailurePercent(country);
  return country.p95;
}

/** The ranking's rows for one metric, keyed by country code so a click can select it. */
export function countryRankingData(countries: ResourceCountry[], metric: CountryMetric): PlotData {
  const definition = countryMetrics.find((item) => item.id === metric) ?? countryMetrics[0]!;
  return {
    kind: "categories",
    series: [
      {
        key: "value",
        label: definition.label,
        unit: definition.unit,
        color: metric === "failureRate" ? "var(--ds-danger)" : categoryColor(0),
        ink: categoryColor(0),
      },
    ],
    rows: countries.map((country) => ({
      label: country.country,
      key: country.country,
      value: countryMetricValue(country, metric),
    })),
    note: "",
    empty: countries.length === 0,
    distribution: {
      dimension: "country",
      limitReached: false,
      rowLimit: countries.length,
      nonAdditive: metric !== "loads",
      // Only loads add up; rates and percentiles of countries are not parts of a whole.
      shareable: metric === "loads",
    },
  };
}
