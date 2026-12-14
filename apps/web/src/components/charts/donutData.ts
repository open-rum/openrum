import { tr } from "@/i18n";
import { countryLabel, deviceLabel } from "@/features/filters/dimensionLabels";
import type { PlotData } from "@/lib/charts/plotData";

export function donutData(data: PlotData, overallTotal?: number) {
  const key = data.series[0]?.key;
  const dimension = data.distribution?.dimension;
  const rows = data.rows
    .flatMap((row, index) => {
      const value = key ? row[key] : null;
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return [];
      const name = String(row.label || tr("未知"));
      return [
        {
          id: `group-${index}`,
          raw: typeof row.countryCode === "string" ? row.countryCode : name,
          label:
            dimension === "country"
              ? countryLabel(name)
              : dimension === "device"
                ? deviceLabel(name)
                : name,
          value,
        },
      ];
    })
    .sort(
      (a, b) => b.value - a.value || (overallTotal == null ? a.label.localeCompare(b.label) : 0),
    );
  // Event details use all matching events as the denominator, including missing
  // properties and groups beyond the query limit. Keep the tail out of the top five.
  const returned = rows.reduce((sum, row) => sum + row.value, 0);
  const total = Math.max(returned, overallTotal ?? 0);
  const grouped = rows.length > 6 || total > returned;
  const visible = grouped
    ? [
        ...rows.slice(0, 5),
        {
          id: "remainder",
          raw: "",
          label: total > returned ? tr("其他") : tr("其他（{0} 项）", rows.length - 5),
          value: rows.slice(5).reduce((sum, row) => sum + row.value, total - returned),
        },
      ]
    : rows;
  return {
    total,
    items: visible.map((row, index) => ({
      ...row,
      share: total > 0 ? row.value / total : 0,
      fill: `var(--ds-chart-${row.id === "remainder" ? 10 : index + 1})`,
    })),
  };
}

export function donutShare(share: number) {
  return share > 0 && share < 0.001 ? "<0.1%" : `${(share * 100).toFixed(1)}%`;
}
