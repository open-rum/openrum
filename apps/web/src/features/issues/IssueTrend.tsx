import { tr } from "@/i18n/issues";
import { formatLocale } from "@/i18n";
import { useMemo, useState, type ReactNode } from "react";
import { timeAxis, valueAxis, VALUE_AXIS_MARGIN_TOP } from "@/lib/charts/axes";
import { Bar, BarChart, Cell, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import {
  bucketRows,
  chartTicks,
  intervalLabel,
  type TimeSeriesRange,
  type TimeSeriesRow,
} from "@/lib/charts/timeSeries";
import { useChartWidth } from "@/lib/charts/useChartWidth";
import type { IssueDetailResponse } from "@/lib/api/issues";
import { formatIssueTrendTime, formatIssueTrendTooltip } from "./trendTime";
import { useBarRadiusTop } from "@/lib/charts/useBarRadius";

type Metric = "events" | "users" | "sessions";

const config = {
  events: { label: tr("错误事件"), color: "var(--ds-chart-1)" },
  sessions: { label: tr("影响会话"), color: "var(--ds-chart-1)" },
  users: { label: tr("影响用户"), color: "var(--ds-chart-1)" },
};

/**
 * Sentry-style trends strip: the range totals double as the series switch, a short
 * column chart sits in the middle, and the tag preview fills the right edge.
 */
export function IssueTrend({
  trend,
  range,
  totals,
  tags,
}: {
  trend: IssueDetailResponse["trend"];
  range: TimeSeriesRange;
  totals: Pick<IssueDetailResponse["issue"], Metric>;
  tags?: ReactNode;
}) {
  const barRadius = useBarRadiusTop();
  const animate = useChartMotion();
  const [metric, setMetric] = useState<Metric>("events");
  const data = useMemo(() => bucketRows(trend, range), [trend, range]);
  const peak = trend.reduce((max, point) => Math.max(max, point[metric]), 0);
  const { ref, width } = useChartWidth(data.length > 0);
  return (
    <section className="issue-panel issue-trend-strip" aria-label={tr("趋势与标签")}>
      <div className="issue-trend-strip__stats" role="group" aria-label={tr("趋势指标")}>
        {(
          [
            ["events", tr("事件"), totals.events],
            ["users", tr("用户"), totals.users],
            ["sessions", tr("会话"), totals.sessions],
          ] as const
        ).map(([key, label, value]) => (
          <button
            key={key}
            type="button"
            title={config[key].label}
            aria-pressed={metric === key}
            onClick={() => setMetric(key)}
          >
            <strong>{value.toLocaleString(formatLocale)}</strong>
            <span>{label}</span>
          </button>
        ))}
        {range.intervalSeconds ? (
          <small data-chart-interval={range.intervalSeconds}>
            {tr("每 ")}
            {intervalLabel(range.intervalSeconds)}
          </small>
        ) : null}
      </div>
      <div className="issue-trend-strip__chart">
        {data.length ? (
          <ChartContainer
            ref={ref}
            config={config}
            className="aspect-auto h-[128px] w-full"
            aria-label={tr("{0}趋势", config[metric].label)}
          >
            <BarChart
              accessibilityLayer
              data={data}
              margin={{ top: VALUE_AXIS_MARGIN_TOP, right: 0, bottom: 0, left: 0 }}
            >
              <CartesianGrid vertical={false} />
              {/* Columns need a band axis; ticks still name actual bucket positions. */}
              <XAxis
                dataKey="timestamp"
                ticks={chartTicks(data, width).map((label) => Date.parse(label))}
                interval={0}
                {...timeAxis((value) => formatIssueTrendTime(Number(value)))}
              />
              <YAxis allowDecimals={false} tickCount={3} {...valueAxis()} />
              <ChartTooltip
                cursor={false}
                content={<ChartTooltipContent labelFormatter={formatIssueTrendTooltip} />}
              />
              <Bar
                dataKey={metric}
                fill={`var(--color-${metric})`}
                radius={barRadius}
                maxBarSize={14}
                isAnimationActive={animate}
                activeBar={{ fillOpacity: 1 }}
              >
                {data.map((row: TimeSeriesRow) => (
                  <Cell key={row.timestamp} fillOpacity={row[metric] === peak ? 1 : 0.58} />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>
        ) : (
          <p className="issue-empty-copy">{tr("这个时间范围内没有趋势数据。")}</p>
        )}
      </div>
      {tags ? <div className="issue-trend-strip__tags">{tags}</div> : null}
    </section>
  );
}
