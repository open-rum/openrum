import { tr } from "@/i18n/dashboard";
import { BuiltInOverviewContext } from "./builtInOverview";
import { performanceRating, ratingLabel, ratingBadge } from "@/features/performance/score";
import { useContext, useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { changeTone, formatChange } from "@/lib/charts/comparison";
import type { OverviewFilters } from "@/lib/filters/schema";
import { formatDetailedMetric, formatMetric, type Unit } from "./adapters";
import type { MatrixData, RankedData } from "./adaptCatalog";
import { donutShare } from "@/components/charts/donutData";
import { drilldownURL } from "./drilldown";
import { catalogDimensionLabels } from "./model";
import { toneBadge } from "./comparison";

function ChangeBadge({
  change,
  ratio,
  direction,
}: {
  change: number | null;
  ratio: boolean;
  direction: "up" | "down" | "neutral";
}) {
  const label = formatChange(change, ratio);
  const tone = changeTone(change, ratio, direction);
  // The arrow and the signed text carry the direction, so colour is never the only signal.
  return (
    <span
      className={cn(
        "dashboard-comparison",
        change === null
          ? "text-xs text-base-content/70"
          : ["badge badge-sm badge-soft", toneBadge[tone]],
      )}
      aria-label={change === null ? tr("无对比") : tr("较上一周期 {0}", label)}
    >
      {change !== null && change > 0 ? (
        <TrendingUpIcon className="size-3" aria-hidden="true" />
      ) : null}
      {change !== null && change < 0 ? (
        <TrendingDownIcon className="size-3" aria-hidden="true" />
      ) : null}
      {label}
    </span>
  );
}

function EmptyTable() {
  return (
    <div className="flex min-h-48 flex-col items-center justify-center gap-1 text-center">
      <p className="font-medium">{tr("当前范围暂无数据")}</p>
      <p className="text-sm text-base-content/70">
        {tr("可以调整时间、环境或模块筛选；配置会保留。")}
      </p>
    </div>
  );
}

/** One metric ranked by group: value, change against the previous period. */
export function RankedTable({
  data,
  title,
  filters,
  detailed = false,
}: {
  data: RankedData;
  title: string;
  filters: OverviewFilters;
  detailed?: boolean;
}) {
  const overview = useContext(BuiltInOverviewContext) && !detailed;
  if (!data.rows.length) return <EmptyTable />;
  const dimensionName =
    catalogDimensionLabels[data.dimension] ?? data.dimension.replace(/^property:/, "");
  const rows = detailed ? data.rows : data.rows.slice(0, 10);
  const total = data.total ?? 0;
  const maximum =
    overview && data.meta.id === "traffic.pageViews"
      ? Math.max(0, ...rows.map((row) => row.current ?? 0))
      : 0;
  return (
    <div className="dashboard-catalog-table flex min-w-0 flex-col gap-2" data-ranked-table>
      <div
        className="max-h-80 overflow-auto"
        tabIndex={0}
        role="region"
        aria-label={tr("{0} 排行滚动区域", title)}
      >
        <table className="table table-sm" aria-label={tr("{0} 排行", title)}>
          <thead className="sticky top-0 z-10 bg-card">
            <tr>
              <th className="w-10">#</th>
              <th>{dimensionName}</th>
              <th className="text-right">{data.meta.label}</th>
              <th className="text-right">{tr("变化")}</th>
              {data.shareable ? (
                <th className="dashboard-catalog-share text-right">{tr("占比")}</th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const href = drilldownURL(
                data.meta.id,
                data.dimension,
                row.value,
                filters,
                new URLSearchParams(window.location.search),
              );
              return (
                <tr key={row.value} data-insufficient={row.sufficient ? undefined : true}>
                  <td className="text-base-content/70 tabular-nums">{index + 1}</td>
                  <td className="max-w-56">
                    {href ? (
                      <a
                        href={href}
                        className="block truncate underline-offset-4 hover:underline"
                        title={row.label}
                      >
                        {row.label}
                      </a>
                    ) : (
                      <span className="block truncate" title={row.label}>
                        {row.label}
                      </span>
                    )}
                  </td>
                  <td className="relative isolate text-right font-medium tabular-nums">
                    {maximum > 0 && row.current != null ? (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-1 left-0 -z-10 rounded-sm bg-[var(--ds-chart-1)] opacity-15"
                        style={{ width: (100 * row.current) / maximum + "%" }}
                      />
                    ) : null}
                    {formatMetric(row.current, data.unit)}
                    {row.sufficient ? null : (
                      <span
                        className="ml-1 text-xs text-base-content/70"
                        title={tr("样本不足，仅供参考")}
                      >
                        *
                      </span>
                    )}
                  </td>
                  <td className="text-right">
                    <ChangeBadge
                      change={row.change}
                      ratio={data.ratio}
                      direction={data.meta.direction}
                    />
                  </td>
                  {data.shareable ? (
                    <td className="dashboard-catalog-share text-right text-base-content/70 tabular-nums">
                      {total > 0 && row.current !== null ? donutShare(row.current / total) : "—"}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-base-content/70">
        {data.note}
        {data.limitReached ? tr(" · 仅展示前 {0} 个分组", data.topN) : ""}
        {data.rows.some((row) => !row.sufficient) ? tr(" · * 样本不足，仅供参考") : ""}
      </p>
    </div>
  );
}

type SortState = { key: string; direction: "asc" | "desc" };

/** Several metrics per group, each column with its own unit, sortable by any column. */
export function MetricTable({
  data,
  title,
  detailed = false,
}: {
  data: MatrixData;
  title: string;
  detailed?: boolean;
}) {
  const [sort, setSort] = useState<SortState>({
    key: data.columns[0]?.key ?? "",
    direction: "desc",
  });
  const overview = useContext(BuiltInOverviewContext) && !detailed;
  if (!data.rows.length) return <EmptyTable />;
  const dimensionName =
    catalogDimensionLabels[data.dimension] ?? data.dimension.replace(/^property:/, "");
  const sorted = [...data.rows].sort((a, b) => {
    const left = a.cells[sort.key]?.value;
    const right = b.cells[sort.key]?.value;
    // Missing values sort last whichever way the column is ordered.
    if (left == null) return right == null ? 0 : 1;
    if (right == null) return -1;
    return sort.direction === "desc" ? right - left : left - right;
  });
  const rows = detailed ? sorted : sorted.slice(0, 15);
  const toggle = (key: string) =>
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === "desc" ? "asc" : "desc" }
        : { key, direction: "desc" },
    );
  return (
    <div className="dashboard-catalog-table flex min-w-0 flex-col gap-2" data-metric-table>
      <div
        className="max-h-80 overflow-auto"
        tabIndex={0}
        role="region"
        aria-label={tr("{0} 指标表滚动区域", title)}
      >
        <table className="table table-sm" aria-label={tr("{0} 指标表", title)}>
          <thead className="sticky top-0 z-10 bg-card">
            <tr>
              <th className="sticky left-0 z-10 bg-card">{dimensionName}</th>
              {data.columns.map((column) => {
                const active = sort.key === column.key;
                return (
                  <th
                    key={column.key}
                    className="text-right"
                    aria-sort={
                      active ? (sort.direction === "desc" ? "descending" : "ascending") : "none"
                    }
                  >
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
                      onClick={() => toggle(column.key)}
                    >
                      {column.meta.label}
                      <span className="text-base-content/70">{unitHint(column.unit)}</span>
                      {active ? (
                        sort.direction === "desc" ? (
                          <ArrowDownIcon className="size-3" aria-hidden="true" />
                        ) : (
                          <ArrowUpIcon className="size-3" aria-hidden="true" />
                        )
                      ) : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.value}>
                <td className="sticky left-0 max-w-56 bg-card">
                  {overview && data.dimension === "api" ? (
                    <ApiPath label={row.label} />
                  ) : (
                    <span className="block truncate" title={row.label}>
                      {row.label}
                    </span>
                  )}
                </td>
                {data.columns.map((column) => {
                  const cell = row.cells[column.key];
                  return (
                    <td key={column.key} className="text-right tabular-nums">
                      {overview && cell?.sufficient && cell.value !== null ? (
                        <HealthValue id={column.meta.id} value={cell.value} unit={column.unit} />
                      ) : (
                        formatDetailedMetric(cell?.value ?? null, column.unit)
                      )}
                      {cell && !cell.sufficient ? (
                        <span
                          className="ml-1 text-xs text-base-content/70"
                          title={tr("样本不足，仅供参考")}
                        >
                          *
                        </span>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-base-content/70">
        {data.note}
        {data.limitReached ? tr(" · 仅展示前 {0} 个分组", data.topN) : ""}
      </p>
    </div>
  );
}

function unitHint(unit: Unit) {
  return unit === "percent" ? "%" : unit === "ms" ? "ms" : "";
}

function ApiPath({ label }: { label: string }) {
  const match = /^(GET|PUT|POST|PATCH|DELETE|OPTIONS|HEAD|CONNECT|TRACE)\s+(.+)$/i.exec(label);
  return (
    <span className="flex items-center gap-1.5" title={label}>
      {match && <span className="badge badge-sm badge-ghost shrink-0 font-mono">{match[1]}</span>}
      <span className="truncate">{match?.[2] ?? label}</span>
    </span>
  );
}

function HealthValue({ id, value, unit }: { id: string; value: number; unit: Unit }) {
  const formatted = formatDetailedMetric(value, unit);
  const vital =
    id === "vitals.lcpP75"
      ? "LCP"
      : id === "vitals.clsP75"
        ? "CLS"
        : id === "vitals.inpP75"
          ? "INP"
          : null;
  if (vital) {
    const rating = performanceRating(value, vital);
    return (
      <span
        className={cn("badge badge-soft badge-sm", ratingBadge[rating])}
        title={ratingLabel(rating)}
      >
        {formatted}
        <span className="sr-only">{ratingLabel(rating)}</span>
      </span>
    );
  }
  if (id === "api.durationP95" && value >= 500)
    return (
      <span
        className={cn("badge badge-soft badge-sm", value >= 1000 ? "badge-error" : "badge-warning")}
        title={tr("P95 耗时提示：500 ms 起为黄色，1,000 ms 起为红色。")}
      >
        {formatted}
      </span>
    );
  return formatted;
}
