import { formatLocale } from "@/i18n";
import { countryGroupLabel } from "@/features/filters/dimensionLabels";
import { WorldMap } from "@/features/analytics/overview/WorldMap";
import "@/features/analytics/overview/overview.css";
import type { PlotData } from "@/lib/charts/plotData";
import { CategoryRanking } from "@/components/charts/CategoryRanking";

export function ExperienceMap({ data, title }: { data: PlotData; title: string }) {
  const values = new Map<string, number>();
  const key = data.series[0].key;
  for (const row of data.rows) {
    const count = row[key];
    if (
      typeof row.countryCode === "string" &&
      /^[A-Z]{2}$/.test(row.countryCode) &&
      typeof count === "number"
    )
      values.set(row.countryCode, count);
  }
  if (!values.size) return <CategoryRanking compact shaded data={data} title={title} />;
  return (
    <div className="flex flex-col justify-center gap-2">
      <div className="mx-auto w-full max-w-lg">
        <WorldMap
          values={values}
          label={title}
          describe={(code) => (
            <>
              {countryGroupLabel(code)} · {values.get(code)?.toLocaleString(formatLocale) ?? "—"}
            </>
          )}
        />
      </div>
      <ul className="grid grid-cols-3 gap-3 text-sm">
        {Array.from(values)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([code, count]) => (
            <li key={code} className="min-w-0">
              <div className="truncate text-base-content/70">{countryGroupLabel(code)}</div>
              <strong className="font-semibold tabular-nums">
                {count.toLocaleString(formatLocale)}
              </strong>
            </li>
          ))}
      </ul>
    </div>
  );
}
