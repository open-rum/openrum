import { tr } from "@/i18n/events";
import { useMemo } from "react";
import { CategoryRanking } from "@/components/charts/CategoryRanking";
import { DonutDistribution } from "@/components/charts/DonutDistribution";
import { PlotChart } from "@/components/charts/PlotChart";
import { ChartCard } from "@/components/charts/ChartCard";
import {
  behaviorBreakdownPlot,
  behaviorKindPlot,
  behaviorTrendPlot,
} from "@/features/analytics/plotData";
import { dimensionLabel, formatCompact } from "@/features/analytics/format";
import type {
  BehaviorAnalyticsResponse,
  BehaviorDimension,
  BehaviorKind,
} from "@/lib/api/analytics";
import { categoryColor } from "@/lib/charts/palette";
import { samplingNote } from "./catalog";
import { DimensionSelect } from "./DimensionSelect";

const rankedRows = 5;

/**
 * Three cards of one height above the list: how traffic moves, what kinds of event make it
 * up, and where it comes from. Every explanation lives behind an info icon in the card's
 * header, so the cards hold only the picture. The trend and the distribution follow the
 * page's filters; the event-type card reads the catalog, which covers every event in the
 * range. Which events lead is the list's job: it sorts by volume.
 */
export function EventSummary({
  data,
  dimension,
  onChangeDimension,
  onSelectKind,
}: {
  data: BehaviorAnalyticsResponse;
  dimension: BehaviorDimension;
  onChangeDimension: (dimension: BehaviorDimension) => void;
  onSelectKind: (kind: BehaviorKind) => void;
}) {
  const trend = useMemo(() => behaviorTrendPlot(data), [data]);
  const kinds = useMemo(() => behaviorKindPlot(data), [data]);
  const distribution = useMemo(() => behaviorBreakdownPlot(data, rankedRows), [data]);
  const { events, estimated, uniqueUsers, uniqueSessions } = data.totals;
  const sampling = samplingNote(events, estimated);
  const label = dimensionLabel(data.dimension);

  return (
    <div className="event-summary">
      <ChartCard
        className="event-summary__trend"
        id="event-trend-title"
        title={tr("事件趋势")}
        info={
          <>
            <p>{tr("次数与用户都是近似去重，各时间桶独立计算，不能相加作为总数。")}</p>
            {sampling ? (
              <p>
                {tr("事件次数")}
                {sampling}
                {tr("。")}
              </p>
            ) : null}
            {trend.edgeNote ? (
              <p>
                {trend.edgeNote}
                {tr("。")}
              </p>
            ) : null}
          </>
        }
        action={
          <dl className="event-totals" aria-label={tr("核心指标")}>
            <Total color={categoryColor(0)} label={tr("事件")} value={events} />
            <Total color={categoryColor(1)} label={tr("用户")} value={uniqueUsers} />
            <Total label={tr("会话")} value={uniqueSessions} />
          </dl>
        }
      >
        <PlotChart data={trend} view="area" title={tr("事件趋势")} compact legend={false} />
      </ChartCard>

      <ChartCard
        id="event-kinds-title"
        title={tr("事件类型")}
        info={<p>{tr("全部事件的类型构成，不受事件筛选影响。点击一个类型，只看它。")}</p>}
      >
        <DonutDistribution
          compact
          data={kinds}
          title={tr("事件类型")}
          onSelect={(index) => {
            const key = kinds.rows[index]?.key;
            if (typeof key === "string") onSelectKind(key as BehaviorKind);
          }}
        />
      </ChartCard>

      <ChartCard
        id="event-distribution-title"
        title={tr("{0}分布", label)}
        info={
          <p>
            {tr("按事件次数排序的前 ")}
            {Math.min(rankedRows, data.breakdown.length) || rankedRows}{" "}
            {tr("个。占比以当前筛选下全部事件为分母，包含未展示分组。")}
          </p>
        }
        action={
          <DimensionSelect
            value={dimension}
            properties={data.properties}
            onChange={onChangeDimension}
          />
        }
      >
        <CategoryRanking compact data={distribution} title={tr("{0}分布", label)} />
        <p className="mt-2 text-xs text-base-content/70">
          {tr("占全部匹配事件；所示前 ")}
          {distribution.rows.length}
          {tr(" 项覆盖约")}{" "}
          {events
            ? Math.min(
                100,
                (distribution.rows.reduce((sum, row) => sum + Number(row.events ?? 0), 0) /
                  events) *
                  100,
              ).toFixed(1)
            : "0"}
          %
        </p>
      </ChartCard>
    </div>
  );
}

function Total({ color, label, value }: { color?: string; label: string; value: number }) {
  return (
    <div>
      <dt>
        {color ? <i style={{ background: color }} aria-hidden="true" /> : null}
        {label}
      </dt>
      <dd>{formatCompact(value)}</dd>
    </div>
  );
}
