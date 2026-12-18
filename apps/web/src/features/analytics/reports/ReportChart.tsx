import { ReportQueryError } from "./ReportQueryError";
import { ChartArea, ChartLine, ChartColumnStacked, ChartPie, ChartBar } from "lucide-react";
import { useRef, useState } from "react";
import { DonutDistribution } from "@/components/charts/DonutDistribution";
import { donutShare } from "@/components/charts/donutData";
import { PlotChart } from "@/components/charts/PlotChart";
import { ChartSwitch } from "@/components/daisy/ChartSwitch";
import { NativeSelect } from "@/components/ui/native-select";
import { categoryColor, COMPARISON_STROKE } from "@/lib/charts/palette";
import { periodChange } from "@/lib/charts/comparison";
import { withPartialEdges } from "@/lib/charts/partialEdges";
import { intervalLabel, partialBucketEdges } from "@/lib/charts/timeSeries";
import type { PlotData, SeriesDefinition } from "@/lib/charts/plotData";
import { alignComparisonTrend, useGroupedTrend, type useReport } from "./data";
import { additive, type Report } from "./eventReport";
import { display, format, zh } from "./reportLabels";

type Result = NonNullable<ReturnType<typeof useReport>["data"]>;
type Props = {
  shorten: (preset: "24h" | "1h") => void;
  project: string;
  end: number;
  report: Report;
  data: Result | undefined;
  comparison?: Result;
  pending: boolean;
  attributes: string[];
  title: (id: string) => string;
  change: (patch: Partial<Report>) => void;
};
const viewIcons = {
  area: ChartArea,
  line: ChartLine,
  "stacked-bar": ChartColumnStacked,
  donut: ChartPie,
  ranking: ChartBar,
};
type Leader = { key: string; value: number };

export function ReportChart({
  shorten,
  project,
  end,
  report,
  data,
  comparison,
  pending,
  attributes,
  title,
  change,
}: Props) {
  const { rank, metric, chart, filters } = report;
  const chartRoot = useRef<HTMLDivElement>(null);
  const leaders = (data?.ranking ?? [])
    .filter((r) => r[metric] != null)
    .map((r) => ({ key: String(r[rank] ?? ""), value: Number(r[metric]) }))
    .sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
  const total = Number(data?.total[metric]);
  const canAdd = additive(metric) && leaders.every((r) => r.value >= 0);
  const top = leaders.slice(0, 5).map((r) => r.key);
  const grouped = useGroupedTrend(
    project,
    end,
    report,
    top,
    chart === "stacked-bar" || chart === "line",
  );
  const canStack = canAdd && !grouped.data?.some((p) => Number(p.values[metric]) < 0);
  const groupedTotal = leaders.reduce((sum, r) => sum + r.value, 0);
  const canShare =
    canAdd && total > 0 && groupedTotal > 0 && groupedTotal <= total + Math.max(1, total) * 1e-9;
  const options: [keyof typeof viewIcons, string][] = [
    ["area", zh ? "整体趋势" : "Trend"],
    ["line", zh ? "分组趋势" : "Group trends"],
  ];
  if (canStack) options.push(["stacked-bar", zh ? "堆叠柱" : "Stacked"]);
  if (canShare) options.push(["donut", zh ? "圆环图" : "Donut"]);
  options.push(["ranking", zh ? "排行榜" : "Ranking"]);
  const view =
    chart === "bar"
      ? "ranking"
      : chart === "table" || (chart === "donut" && !canShare)
        ? "area"
        : chart === "stacked-bar" && !canStack
          ? "line"
          : chart;
  const isGrouped = view === "line" || view === "stacked-bar";
  function select(key: string) {
    if (key) change({ filters: { ...filters, [rank]: filters[rank] === key ? "" : key } });
  }
  const chartLabel = zh ? "展示方式" : "View";
  const dimension = title(rank);
  const metricTitle = title(metric);
  // Hovering over the ranking should not restart Recharts animations or
  // rebuild the time buckets. Only tint the visible series of this chart.
  function highlight(key?: string) {
    const root = chartRoot.current;
    if (!root) return;
    const index = key == null ? -1 : top.indexOf(key);
    const active =
      index >= 0 && root.querySelector('[data-report-series="' + index + '"][aria-pressed="true"]');
    for (let i = 0; i < 5; i++) {
      const property = "--report-ink-" + i;
      if (active && index !== i)
        root.style.setProperty(
          property,
          "color-mix(in oklab, " + categoryColor(i) + " 20%, transparent)",
        );
      else root.style.removeProperty(property);
    }
  }
  const previousByKey = comparison
    ? new Map(
        comparison.ranking
          .filter((r) => r[metric] != null)
          .map((r) => [String(r[rank] ?? ""), Number(r[metric])]),
      )
    : undefined;
  const ranking = (
    <Ranking
      leaders={leaders}
      previousByKey={previousByKey}
      metric={metric}
      total={canShare ? total : undefined}
      selected={filters[rank]}
      select={select}
      wide={view === "ranking"}
      highlight={isGrouped ? highlight : undefined}
    />
  );
  return (
    <>
      <div className="flex items-center justify-between gap-2 flex-wrap px-4 pt-3 pb-2">
        <div className="hidden sm:block">
          <ChartSwitch
            label={chartLabel}
            className="report-view-switch"
            options={options.map(([id, label]) => {
              const Icon = viewIcons[id];
              return [
                id,
                <>
                  <Icon size={14} />
                  {label}
                </>,
              ] as const;
            })}
            value={view}
            onChange={(chart) => change({ chart })}
          />
        </div>
        <NativeSelect
          className="select-sm w-auto sm:hidden"
          aria-label={chartLabel}
          value={view}
          onChange={(e) => change({ chart: e.target.value as Report["chart"] })}
        >
          {options.map(([id, text]) => (
            <option key={id} value={id}>
              {text}
            </option>
          ))}
        </NativeSelect>
        <div className="flex min-w-0 max-w-full items-center gap-3">
          {data && view !== "ranking" && view !== "donut" && (
            <span className="hidden lg:flex shrink-0 items-center gap-2 text-xs text-base-content/60">
              {intervalLabel(data.seconds)}
              {view === "area" && comparison && (
                <span className="inline-flex items-center gap-1.5 text-base-content/70">
                  <span
                    className="inline-block w-3.5 border-t-2 border-dashed"
                    style={{ borderColor: COMPARISON_STROKE }}
                    aria-hidden="true"
                  />
                  {zh ? "上一周期" : "Previous period"}
                </span>
              )}
              {data.trend.length > 1 &&
                (+data.from % (data.seconds * 1000) !== 0 ||
                  +data.to % (data.seconds * 1000) !== 0) && (
                  <span className="hidden min-[1500px]:inline">
                    {view === "stacked-bar"
                      ? zh
                        ? "浅色柱为未满周期"
                        : "Faded bars indicate partial intervals"
                      : zh
                        ? "虚线为未满周期"
                        : "Dashed lines indicate partial intervals"}
                  </span>
                )}
            </span>
          )}
          <label className="flex gap-2 items-center min-w-0">
            <span className="hidden md:inline whitespace-nowrap text-sm text-base-content/65">
              {zh ? "按以下维度分组" : "Group by"}
            </span>
            <NativeSelect
              aria-label={zh ? "分布维度" : "Breakdown"}
              className="select-sm w-auto max-w-44 min-w-0"
              value={rank}
              onChange={(e) => change({ rank: e.target.value })}
            >
              {attributes.map((k) => (
                <option key={k} value={k}>
                  {title(k)}
                </option>
              ))}
            </NativeSelect>
          </label>
        </div>
      </div>
      {pending ? (
        <div className="mx-4 mb-3 skeleton h-[calc(30rem+9px)] lg:h-60" />
      ) : !data ? null : data.total[metric] == null ||
        !data.total.count ||
        (!leaders.length && view !== "area") ? (
        <div className="grid h-[calc(30rem+9px)] lg:h-60 mb-3 place-items-center text-base-content/60 text-sm">
          {zh ? "当前指标暂无数据" : "No data for this metric"}
        </div>
      ) : view === "ranking" ? (
        <div className="pb-3">{ranking}</div>
      ) : view === "donut" ? (
        <ReportDonut
          leaders={leaders}
          dimension={dimension}
          metric={metricTitle}
          total={total}
          select={select}
        />
      ) : (
        <div className="grid min-w-0 lg:grid-cols-[minmax(0,1.85fr)_minmax(340px,1fr)] pb-3">
          <div
            key={JSON.stringify([rank, metric, top, isGrouped])}
            ref={chartRoot}
            className="flex h-60 min-w-0 flex-col px-3 pt-1"
          >
            {isGrouped && grouped.isPending ? (
              <div className="skeleton h-full" />
            ) : isGrouped && grouped.error ? (
              <div className="grid h-full place-items-center">
                <ReportQueryError
                  error={grouped.error}
                  scope="trend"
                  retry={() => void grouped.refetch()}
                  days={report.days}
                  shorten={shorten}
                />
              </div>
            ) : (
              <Trends
                view={view}
                data={data}
                comparison={comparison}
                metric={metric}
                title={metricTitle}
                groups={top}
                points={grouped.data}
              />
            )}
          </div>
          <div className="min-w-0 border-base-200 border-t mt-2 lg:mt-0 lg:border-t-0 lg:border-l">
            {ranking}
          </div>
        </div>
      )}
    </>
  );
}

function Trends({
  view,
  data,
  comparison,
  metric,
  title,
  groups,
  points,
}: {
  view: "area" | "line" | "stacked-bar";
  data: Result;
  comparison?: Result;
  metric: string;
  title: string;
  groups: string[];
  points: ReturnType<typeof useGroupedTrend>["data"];
}) {
  const [hidden, setHidden] = useState<string[]>([]);
  const { from, to, seconds, trend } = data;
  const grouped = view !== "area";
  const stacked = view === "stacked-bar";
  const ink = (index: number) =>
    grouped
      ? "var(--report-ink-" + index + ", " + categoryColor(index) + ")"
      : categoryColor(index);
  const all = (grouped ? groups : [title]).map((name, index): SeriesDefinition => ({
    key: "g" + index,
    label: display(name),
    unit: "count",
    color: ink(index),
    ink: ink(index),
    formatValue: (n) => format(metric, n),
  }));
  const currentSeries = all.filter((s) => !grouped || !hidden.includes(s.key));
  const alignedPrev =
    !grouped && comparison
      ? alignComparisonTrend(trend, comparison.trend, +to - +from, seconds)
      : undefined;
  const hasPrevSeries =
    !!alignedPrev && Array.from(alignedPrev.values()).some((values) => values[metric] != null);
  const series: SeriesDefinition[] = hasPrevSeries
    ? [
        ...currentSeries,
        {
          key: "prev0",
          label: zh ? "上一周期" : "Previous period",
          unit: "count",
          color: COMPARISON_STROKE,
          ink: COMPARISON_STROKE,
          role: "previous",
          formatValue: (n) => format(metric, n),
        },
      ]
    : currentSeries;
  const buckets = new Map(
    groups.map((name, i) => [name, { id: "g" + i, values: new Map<number, number>() }]),
  );
  if (grouped)
    for (const p of points ?? []) {
      if (p.values[metric] != null)
        buckets.get(p.key)?.values.set(p.time, Number(p.values[metric]));
    }
  const rows: PlotData["rows"] = trend.map(({ time, values }) => {
    const row: PlotData["rows"][number] = { label: new Date(time).toISOString() };
    if (grouped) {
      for (const b of buckets.values()) row[b.id] = b.values.get(time) ?? null;
    } else {
      row.g0 = values[metric] != null ? Number(values[metric]) : null;
      if (hasPrevSeries) {
        const prevValues = alignedPrev?.get(time);
        row.prev0 = prevValues?.[metric] != null ? Number(prevValues[metric]) : null;
      }
    }
    return row;
  });
  const empty = !currentSeries.some((s) => rows.some((row) => row[s.key] != null));
  if (stacked) {
    const edges = partialBucketEdges(
      trend.map((t) => t.time),
      seconds,
      +from,
      +to,
    );
    if (edges.first && rows.length) rows[0].partialBucket = 1;
    if (edges.last && rows.length) rows[rows.length - 1].partialBucket = 1;
  }
  const plotted = stacked
    ? { rows, series }
    : withPartialEdges({
        rows,
        series,
        keys: currentSeries.map((s) => s.key),
        from: from.toISOString(),
        to: to.toISOString(),
        seconds,
      });
  return (
    <>
      {grouped && (
        <div className="flex items-center gap-1 mb-2 px-1 overflow-x-auto shrink-0 text-xs">
          <span className="text-base-content/60 whitespace-nowrap mr-1">Top {all.length}</span>
          {all.map((s, index) => {
            const visible = !hidden.includes(s.key);
            return (
              <button
                key={s.key}
                title={s.label}
                data-report-series={index}
                aria-pressed={visible}
                disabled={visible && series.length === 1}
                className="flex shrink-0 sm:shrink min-w-0 max-w-52 items-center gap-1.5 px-1.5 py-1 rounded-field enabled:cursor-pointer hover:bg-base-200 aria-[pressed=false]:opacity-50 aria-[pressed=false]:line-through"
                onClick={() =>
                  setHidden(visible ? [...hidden, s.key] : hidden.filter((k) => k !== s.key))
                }
              >
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: s.color }}
                />
                <span className="truncate">{s.label}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {empty ? (
          <div className="grid h-full place-items-center text-sm text-base-content/60">
            {zh ? "暂无趋势数据" : "No trend data"}
          </div>
        ) : (
          <PlotChart
            compact
            legend={false}
            title={title}
            view={view}
            data={{
              kind: "series",
              ...plotted,
              stacked,
              rangeMs: +to - +from,
              intervalSeconds: seconds,
              empty: false,
              note: "",
            }}
          />
        )}
      </div>
    </>
  );
}

type RankProps = {
  leaders: Leader[];
  metric: string;
  total?: number;
  select: (key: string) => void;
};
function Ranking({
  leaders,
  previousByKey,
  metric,
  total,
  selected,
  select,
  wide,
  highlight,
}: RankProps & {
  previousByKey?: Map<string, number>;
  selected?: string;
  wide: boolean;
  highlight?: (key: string | undefined) => void;
}) {
  const high = Math.max(0, leaders[0]?.value ?? 0);
  const low = Math.min(0, leaders.at(-1)?.value ?? 0);
  const span = high - low || 1;
  return (
    <div
      className={
        "overflow-y-auto overscroll-contain px-3 " + (wide ? "h-[calc(30rem+9px)] lg:h-60" : "h-60")
      }
    >
      {leaders.map(({ key, value }, i) => {
        const prev = previousByKey ? (previousByKey.get(key) ?? 0) : undefined;
        const delta = previousByKey ? periodChange(value, prev, false) : null;
        return (
          <button
            key={key}
            disabled={!key}
            aria-pressed={!!key && selected === key}
            title={
              key
                ? (selected === key
                    ? zh
                      ? "取消筛选"
                      : "Remove filter"
                    : zh
                      ? "只看 "
                      : "Filter by ") + key
                : display(key)
            }
            onClick={() => {
              highlight?.(undefined);
              select(key);
            }}
            onMouseEnter={() => highlight?.(key)}
            onMouseLeave={() => highlight?.(undefined)}
            onFocus={() => highlight?.(key)}
            onBlur={() => highlight?.(undefined)}
            className="report-rank group grid grid-cols-[1.3rem_minmax(0,1fr)_auto] gap-1 items-center my-1 w-full text-sm tabular-nums enabled:cursor-pointer"
          >
            <span className="text-xs text-base-content/50">{i + 1}</span>
            <span className="report-rank-name relative isolate min-w-0 flex items-center gap-2 text-left py-2 px-2 rounded-field">
              <span
                className="report-bar"
                style={{
                  left: (100 * (Math.min(0, value) - low)) / span + "%",
                  width: (100 * Math.abs(value)) / span + "%",
                  backgroundColor: categoryColor(i),
                }}
              />
              {low < 0 && (
                <span
                  className="absolute inset-y-0 w-px bg-base-content/40"
                  style={{ left: (100 * -low) / span + "%" }}
                />
              )}
              <span
                className="rounded-full size-2 shrink-0"
                style={{ backgroundColor: categoryColor(i) }}
              />
              <span className="line-clamp-2 [overflow-wrap:anywhere]">{display(key)}</span>
            </span>
            <span className="text-right font-medium min-w-12">
              {format(metric, value)}
              {previousByKey ? (
                <span className="inline-block w-16 font-normal text-xs text-base-content/65">
                  {delta == null ? "—" : `${delta > 0 ? "+" : ""}${delta.toFixed(1)}%`}
                </span>
              ) : total != null ? (
                <span className="inline-block w-16 font-normal text-xs text-base-content/65">
                  {donutShare(value / total)}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ReportDonut({
  leaders,
  dimension,
  metric,
  total,
  select,
}: RankProps & { dimension: string; total: number }) {
  const rows = leaders.map(({ key, value }) => ({ label: display(key), value }));
  const remaining = total - leaders.reduce((sum, item) => sum + item.value, 0);
  if (remaining > 1e-7) rows.push({ label: zh ? "未分组" : "Ungrouped", value: remaining });
  return (
    <div className="h-[calc(30rem+9px)] lg:h-60 mb-3 overflow-y-auto px-4 grid items-center">
      <div className="report-donut mx-auto w-full max-w-5xl">
        <DonutDistribution
          compact
          title={dimension + " · " + metric}
          onSelect={(i) => select(leaders[i]?.key ?? "")}
          canSelect={(i) => !!leaders[i]?.key}
          reportMetric={metric}
          data={{
            kind: "categories",
            rows,
            series: [
              {
                key: "value",
                label: metric,
                color: categoryColor(0),
                ink: categoryColor(0),
                unit: "count",
              },
            ],
            note: "",
            empty: false,
          }}
        />
      </div>
    </div>
  );
}
