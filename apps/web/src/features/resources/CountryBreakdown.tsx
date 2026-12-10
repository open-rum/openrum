import { useMemo, useState } from "react";
import { CategoryRanking } from "@/components/charts/CategoryRanking";
import { ChartCard } from "@/components/charts/ChartCard";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { WorldMap } from "@/features/analytics/overview/WorldMap";
import "@/features/analytics/overview/overview.css";
import { countryLabel } from "@/features/filters/dimensionLabels";
import {
  formatResourceDuration,
  formatResourcePercent,
  resourceFailurePercent,
  type ResourceCountry,
} from "@/lib/api/resources";
import {
  countryMetricValue,
  countryMetrics as metrics,
  countryRankingData,
  type CountryMetric,
} from "./countryData";

/**
 * Loads by country from resource_country_1m: a ranking or a world map, by estimated loads,
 * estimated failure rate or P95. Picking a country narrows the page to it.
 */
export function CountryBreakdown({
  countries,
  selected,
  onSelect,
}: {
  countries: ResourceCountry[];
  selected?: string;
  onSelect: (country: string) => void;
}) {
  const [view, setView] = useState<"ranking" | "map">("ranking");
  const [metric, setMetric] = useState<CountryMetric>("loads");
  const [hovered, setHovered] = useState<string | null>(null);
  const data = useMemo(() => countryRankingData(countries, metric), [countries, metric]);
  const byCode = useMemo(
    () => new Map(countries.map((country) => [country.country, country])),
    [countries],
  );
  const values = useMemo(() => {
    const result = new Map<string, number>();
    for (const country of countries) {
      const value = countryMetricValue(country, metric);
      if (value !== null && country.country !== "ZZ") result.set(country.country, value);
    }
    return result;
  }, [countries, metric]);
  const label = metrics.find((item) => item.id === metric)?.label ?? "";
  return (
    <ChartCard
      id="resource-countries-title"
      title="地区分布"
      className="resource-countries"
      info={
        <p>
          按国家或地区汇总的估算加载量、估算失败率与 P95
          耗时。点击一个地区，可将页面的指标、趋势与类型分布限定在该地区。
        </p>
      }
      action={
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            variant="segmented"
            size="sm"
            value={metric}
            aria-label="地区指标"
            onValueChange={(value) => {
              if (value) setMetric(value as CountryMetric);
            }}
          >
            {metrics.map((item) => (
              <ToggleGroupItem key={item.id} value={item.id}>
                {item.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <ToggleGroup
            type="single"
            variant="segmented"
            size="sm"
            value={view}
            aria-label="地区视图"
            onValueChange={(value) => {
              if (value) setView(value as "ranking" | "map");
            }}
          >
            <ToggleGroupItem value="ranking">排名</ToggleGroupItem>
            <ToggleGroupItem value="map">地图</ToggleGroupItem>
          </ToggleGroup>
        </div>
      }
    >
      {countries.length === 0 ? (
        <p className="text-sm text-base-content/70">当前范围没有可归属地区的加载记录。</p>
      ) : view === "ranking" ? (
        <CategoryRanking data={data} title="地区分布" onSelect={onSelect} />
      ) : (
        <div className="overview-map-stage rounded-box p-3">
          <WorldMap
            values={values}
            selected={selected ?? null}
            hovered={hovered}
            label={`静态资源${label}的地区分布`}
            onSelect={onSelect}
            onHover={setHovered}
            describe={(code) => {
              const country = byCode.get(code);
              if (!country) return <span>{countryLabel(code)} · 暂无数据</span>;
              return (
                <span className="grid gap-0.5">
                  <strong>{countryLabel(code)}</strong>
                  <span>加载 {Math.round(country.estimated).toLocaleString()} 次（估算）</span>
                  <span>
                    失败率 {formatResourcePercent(resourceFailurePercent(country), 1)} · P95{" "}
                    {formatResourceDuration(country.p95)}
                  </span>
                </span>
              );
            }}
          />
        </div>
      )}
    </ChartCard>
  );
}
