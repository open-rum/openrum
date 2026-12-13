import { tr } from "@/i18n/issues";
import { formatLocale } from "@/i18n";
import { useMemo, useState } from "react";
import { timeAxis, valueAxis, VALUE_AXIS_MARGIN_TOP } from "@/lib/charts/axes";
import { Bar, BarChart, Cell, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { countryLabel } from "@/features/filters/dimensionLabels";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import { ChartSwitch } from "@/components/daisy/ChartSwitch";
import { bucketRows, chartTicks, intervalLabel, type TimeSeriesRow } from "@/lib/charts/timeSeries";
import { useChartWidth } from "@/lib/charts/useChartWidth";
import type { IssueOverviewResponse } from "@/lib/api/issues";
import { activeDimensionInQuery, type OverviewDimensionField } from "./issueQuery";
import { formatIssueTrendTime, formatIssueTrendTooltip } from "./trendTime";
import { useBarRadiusTop } from "@/lib/charts/useBarRadius";

type Series = "events" | "sessions" | "anonymousUsers";
type Distribution = "errorTypes" | "pages" | "countries";

const distributionField: Record<Distribution, OverviewDimensionField> = {
  errorTypes: "error.type",
  pages: "route",
  countries: "country",
};

const seriesLabels: Record<Series, string> = {
  events: tr("事件"),
  sessions: tr("会话"),
  anonymousUsers: tr("用户"),
};
const config = {
  events: { label: tr("错误事件"), color: "var(--ds-chart-1)" },
  sessions: { label: tr("影响会话"), color: "var(--ds-chart-1)" },
  anonymousUsers: { label: tr("受影响的匿名用户"), color: "var(--ds-chart-1)" },
} satisfies ChartConfig;
const distributionLabels: Record<Distribution, string> = {
  errorTypes: tr("错误类型"),
  pages: tr("页面"),
  countries: tr("国家"),
};

/**
 * One compact strip above the Issue list: a short column chart of the range (events, sessions
 * or users) beside a ranked breakdown (type, page or country). It replaces three tall charts
 * so the list the person acts on starts on the first screen.
 */
export function IssueOverview({
  overview,
  hasHistoricalIssues = false,
  activeQuery,
  onSelectDimension,
}: {
  overview: IssueOverviewResponse;
  hasHistoricalIssues?: boolean;
  activeQuery?: string;
  onSelectDimension?: (field: OverviewDimensionField, value: string) => void;
}) {
  const barRadius = useBarRadiusTop();
  const animate = useChartMotion();
  const [series, setSeries] = useState<Series>("events");
  const [dimension, setDimension] = useState<Distribution>("errorTypes");
  const data = useMemo(() => bucketRows(overview.trend, overview), [overview]);
  const { ref, width } = useChartWidth(data.length > 0);
  const totalEvents = overview.trend.reduce((total, point) => total + point.events, 0);
  // Distinct sessions and anonymous users can repeat across buckets.
  const peak = overview.trend.reduce((max, point) => Math.max(max, point[series]), 0);
  const interval = overview.intervalSeconds ? intervalLabel(overview.intervalSeconds) : null;
  const currentField = distributionField[dimension];
  const activeValue = activeDimensionInQuery(activeQuery, currentField);
  const ranking = useMemo(() => {
    const items = overview[dimension].slice(0, 5);
    return items.map((item) => ({
      rawValue: item.value,
      label: rankingLabel(dimension, item.value),
      events: item.events,
      share: totalEvents ? item.events / totalEvents : 0,
    }));
  }, [dimension, overview, totalEvents]);

  return (
    <section className="issue-overview card card-border bg-base-100" aria-label={tr("错误概览")}>
      <div className="issue-overview__trend">
        <div className="issue-overview__head">
          <div className="issue-overview__metric">
            <h2 className="text-sm font-medium">
              {series === "events" ? config.events.label : tr("{0}峰值", config[series].label)}
            </h2>
            <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
              <strong className="text-2xl">
                {(series === "events" ? totalEvents : peak).toLocaleString(formatLocale)}
              </strong>
              <span className="text-xs text-base-content/65">
                {series === "events" && tr("峰值 {0}", peak.toLocaleString(formatLocale))}
                {interval && (series === "events" ? " / " + interval : tr("每 {0}", interval))}
              </span>
            </div>
          </div>
          <ChartSwitch
            label={tr("切换趋势指标")}
            options={Object.entries(seriesLabels) as [Series, string][]}
            value={series}
            onChange={setSeries}
          />
        </div>
        {totalEvents > 0 ? (
          <ChartContainer
            ref={ref}
            config={config}
            className="aspect-auto h-[108px] w-full"
            role="img"
            aria-label={tr("{0}趋势", seriesLabels[series])}
            data-chart-interval={overview.intervalSeconds}
            title={
              overview.intervalSeconds
                ? tr("每 {0}", intervalLabel(overview.intervalSeconds))
                : undefined
            }
          >
            <BarChart
              accessibilityLayer
              data={data}
              margin={{ top: VALUE_AXIS_MARGIN_TOP, right: 0, bottom: 0, left: 0 }}
            >
              <CartesianGrid vertical={false} />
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
                dataKey={series}
                fill={`var(--color-${series})`}
                radius={barRadius}
                maxBarSize={14}
                isAnimationActive={animate}
                activeBar={{ fillOpacity: 1 }}
              >
                {data.map((row: TimeSeriesRow) => (
                  <Cell key={row.timestamp} fillOpacity={row[series] === peak ? 1 : 0.58} />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>
        ) : (
          <p className="issue-overview__empty">
            {hasHistoricalIssues
              ? tr(
                  "历史聚合中有错误记录，当前范围没有可查看的错误趋势。请扩大时间范围或调整筛选条件。",
                )
              : tr("当前范围没有错误事件")}
          </p>
        )}
      </div>
      <div className="issue-overview__ranking">
        <div className="issue-overview__head">
          <h2 className="card-title text-sm">{tr("错误分布")}</h2>
          <ChartSwitch
            label={tr("切换错误分布维度")}
            options={Object.entries(distributionLabels) as [Distribution, string][]}
            value={dimension}
            onChange={setDimension}
          />
        </div>
        {ranking.length ? (
          <ol aria-label={tr("按{0}的错误占比", distributionLabels[dimension])}>
            {ranking.map((item) => {
              const clickable = Boolean(
                onSelectDimension && item.rawValue && item.rawValue !== "unknown",
              );
              const selected = activeValue === item.rawValue;
              const content = (
                <>
                  <span className="issue-overview__label" title={item.label}>
                    {item.label}
                  </span>
                  <span
                    className="issue-overview__bar"
                    aria-hidden="true"
                    style={{ width: `${item.share * 100}%` }}
                  />
                  <span className="issue-overview__count">
                    {item.events.toLocaleString(formatLocale)}
                  </span>
                  <span className="issue-overview__share">{formatShare(item.share)}</span>
                </>
              );
              return (
                <li key={item.rawValue} data-selected={selected || undefined}>
                  {clickable ? (
                    <button
                      type="button"
                      className="issue-overview__row-btn"
                      aria-pressed={selected}
                      title={
                        selected
                          ? tr("取消筛选 {0}", item.label)
                          : tr(
                              "筛选 {0}：{1}（{2} 次）",
                              distributionLabels[dimension],
                              item.label,
                              item.events.toLocaleString(formatLocale),
                            )
                      }
                      onClick={() => onSelectDimension?.(currentField, item.rawValue)}
                    >
                      {content}
                    </button>
                  ) : (
                    <div className="issue-overview__row-static">{content}</div>
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="issue-overview__empty">{tr("暂无分布数据")}</p>
        )}
      </div>
    </section>
  );
}

function rankingLabel(dimension: Distribution, value: string) {
  if (value === "unknown")
    return dimension === "countries"
      ? tr("未知国家")
      : dimension === "pages"
        ? tr("未知页面")
        : tr("未知异常");
  return dimension === "countries" ? countryLabel(value) : value;
}

function formatShare(share: number) {
  const percent = share * 100;
  return `${percent >= 10 ? percent.toFixed(0) : percent.toFixed(1)}%`;
}
