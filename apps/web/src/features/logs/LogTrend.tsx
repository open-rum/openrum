import { tr } from "@/i18n/sessions";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { Bar, BarChart, BarStack, CartesianGrid, XAxis, YAxis } from "recharts";
import { timeAxis, valueAxis, VALUE_AXIS_MARGIN_TOP } from "@/lib/charts/axes";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import { completeLogTrend, logLevels, type LogPage } from "@/lib/api/logs";
import { useBarRadiusTop } from "@/lib/charts/useBarRadius";
import { chartTicks, intervalLabel, timeTickLabel } from "@/lib/charts/timeSeries";
import { useChartWidth } from "@/lib/charts/useChartWidth";
import { logBucketRange, logTime } from "./logNavigation";

const colors = {
  trace: "var(--color-base-content)",
  debug: "var(--color-secondary)",
  info: "var(--color-primary)",
  warn: "var(--color-warning)",
  error: "var(--color-error)",
  fatal: "var(--color-neutral)",
};
const config = Object.fromEntries(
  logLevels.map((level) => [`logs_${level}`, { label: level.toUpperCase(), color: colors[level] }]),
) satisfies ChartConfig;
type LogLevel = (typeof logLevels)[number];

export function LogTrend({
  data,
  from,
  to,
  onRange,
  collapsed,
  onCollapse,
}: {
  collapsed?: boolean;
  onCollapse?: (value: boolean) => void;
  data: LogPage;
  from: string;
  to: string;
  onRange: (range: { from: string; to: string }) => void;
}) {
  const [closed, setClosed] = useState(false);
  const folded = collapsed ?? closed;
  const levels = logLevels.filter((level) => data.trend.some((row) => row[level] > 0));
  const [hidden, setHiddenLevels] = useState<LogLevel[]>([]);
  const hiddenLevels = levels.every((key) => hidden.includes(key)) ? [] : hidden;
  const [hoveredLevel, setHoveredLevel] = useState<LogLevel | null>(null);
  const [focusedLevel, setFocusedLevel] = useState<LogLevel | null>(null);
  const activeLevel = hoveredLevel ?? focusedLevel;
  const highlightedLevel = activeLevel && !hiddenLevels.includes(activeLevel) ? activeLevel : null;
  const barRadius = useBarRadiusTop();
  const animate = useChartMotion();
  const { ref, width } = useChartWidth();
  const points = completeLogTrend(data, from, to).map((point) => ({
    ...point,
    ...Object.fromEntries(logLevels.map((key) => [`logs_${key}`, point[key]])),
  }));
  const selectBucket = (bucket: string) => {
    const range = logBucketRange(bucket, data.intervalSeconds, from, to);
    if (range) onRange(range);
  };
  return (
    <section className="card card-border bg-base-100" aria-label={tr("日志趋势")}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
        <h2 className="text-sm font-semibold">
          <button
            className="flex cursor-pointer items-center gap-1.5 py-1"
            type="button"
            aria-expanded={!folded}
            onClick={() => (onCollapse ?? setClosed)(!folded)}
          >
            <ChevronDownIcon className={folded ? "size-4 -rotate-90" : "size-4"} />
            {tr("日志上报量")}
          </button>
        </h2>
        <span className="text-xs text-base-content/70">
          {tr("每 ")}
          {intervalLabel(data.intervalSeconds)}
        </span>
      </div>
      <div ref={ref} className="px-4">
        {!folded && (
          <ChartContainer
            config={config}
            className="h-24 w-full aspect-auto overflow-visible [&_.recharts-cartesian-grid_line]:stroke-base-content/10 [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-base-content/6"
            initialDimension={{ width: 800, height: 96 }}
            aria-label={tr("按级别统计的日志量；可点击柱形查看该时间段日志")}
          >
            <BarChart
              data={points}
              accessibilityLayer
              margin={{ left: 0, right: 0, top: VALUE_AXIS_MARGIN_TOP, bottom: 0 }}
            >
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="label"
                ticks={chartTicks(points, width)}
                {...timeAxis((value) =>
                  timeTickLabel(String(value), Date.parse(to) - Date.parse(from)),
                )}
              />
              <YAxis allowDecimals={false} {...valueAxis({ unit: tr("条") })} />
              <ChartTooltip
                wrapperStyle={{ zIndex: 50 }}
                content={
                  <ChartTooltipContent
                    className="gap-2 rounded-box border-base-300 bg-base-100/95 px-3 py-2.5 shadow-sm backdrop-blur-sm"
                    labelClassName="text-xs font-normal text-base-content/85"
                    indicator="line"
                    labelFormatter={(value) => {
                      const range = logBucketRange(String(value), data.intervalSeconds, from, to);
                      if (!range) return "";
                      const partial =
                        Date.parse(range.to) - Date.parse(range.from) < data.intervalSeconds * 1000;
                      return `${logTime(range.from)} – ${logTime(range.to)}${partial ? tr("（部分时段）") : ""}`;
                    }}
                  />
                }
              />
              <BarStack stackId="logs" radius={barRadius}>
                {levels.map((key) => (
                  <Bar
                    key={key}
                    dataKey={`logs_${key}`}
                    fill={`var(--color-logs_${key})`}
                    hide={hiddenLevels.includes(key)}
                    fillOpacity={highlightedLevel && highlightedLevel !== key ? 0.25 : 1}
                    isAnimationActive={animate}
                    maxBarSize={28}
                    cursor="pointer"
                    onClick={(_, index) => {
                      if (points[index]) selectBucket(String(points[index].label));
                    }}
                  />
                ))}
              </BarStack>
            </BarChart>
          </ChartContainer>
        )}
      </div>
      {!folded && levels.length > 1 && (
        <ul
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4 pb-1 text-[11px] text-base-content/70"
          aria-label={tr("日志级别图例")}
        >
          {levels.map((key) => (
            <li key={key}>
              <button
                type="button"
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-selector py-1 transition-colors hover:text-base-content focus-visible:text-base-content focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary motion-reduce:transition-none"
                title={tr("切换图表中的级别")}
                disabled={
                  levels.filter((level) => !hiddenLevels.includes(level)).length === 1 &&
                  !hiddenLevels.includes(key)
                }
                aria-pressed={!hiddenLevels.includes(key)}
                onMouseEnter={() => setHoveredLevel(key)}
                onMouseLeave={() => setHoveredLevel(null)}
                onFocus={() => setFocusedLevel(key)}
                onBlur={() => setFocusedLevel(null)}
                onClick={() =>
                  setHiddenLevels(
                    hiddenLevels.includes(key)
                      ? hiddenLevels.filter((level) => level !== key)
                      : [...hiddenLevels, key],
                  )
                }
              >
                <span
                  className={`size-1.5 rounded-selector ${hiddenLevels.includes(key) ? "opacity-30" : "opacity-80"}`}
                  style={{ background: colors[key] }}
                  aria-hidden="true"
                />
                <span className={hiddenLevels.includes(key) ? "line-through" : undefined}>
                  {key.toUpperCase()}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
