import { tr } from "@/i18n/events";
import { useMemo, useState } from "react";
import { CategoryRanking } from "@/components/charts/CategoryRanking";
import { donutShare } from "@/components/charts/donutData";
import { formatDetailedMetric, type PlotData } from "@/lib/charts/plotData";
import { PlotChart } from "@/components/charts/PlotChart";
import { ChartCard } from "@/components/charts/ChartCard";
import {
  behaviorBreakdownPlot,
  behaviorKindPlot,
  behaviorTrendPlot,
} from "@/features/analytics/plotData";
import { formatCompact } from "@/features/analytics/format";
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
        <EventKinds data={kinds} onSelect={onSelectKind} />
      </ChartCard>

      <ChartCard
        id="event-distribution-title"
        className="event-distribution"
        title={tr("事件分布")}
        info={
          <p>
            {tr(
              "展示事件次数最多的前 {0} 项。条形长度相对第一名，占比按全部匹配事件计算。",
              rankedRows,
            )}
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
        {distribution.empty ? (
          <p className="text-center text-sm text-muted-foreground">{tr("当前范围暂无数据")}</p>
        ) : (
          <CategoryRanking compact shaded data={distribution} title={tr("事件分布")} />
        )}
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

function EventKinds({
  data,
  onSelect,
}: {
  data: PlotData;
  onSelect: (kind: BehaviorKind) => void;
}) {
  const [active, setActive] = useState<string>();
  const rows = data.rows.flatMap((row, index) => {
    if (typeof row.events !== "number" || row.events <= 0) return [];
    return [
      {
        kind: row.key as BehaviorKind,
        name: String(row.label),
        count: row.events,
        color: categoryColor(index),
      },
    ];
  });
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  if (!total)
    return <p className="text-center text-sm text-muted-foreground">{tr("当前范围暂无数据")}</p>;
  return (
    <div
      className="event-kinds"
      onMouseLeave={() => setActive(undefined)}
      onBlur={() => setActive(undefined)}
    >
      <div className="event-kinds__bar">
        {rows.map(({ kind, name, count, color }) => (
          <button
            key={kind}
            type="button"
            tabIndex={-1}
            aria-label={name}
            style={{ flexGrow: count, background: color }}
            data-muted={(active && active !== kind) || undefined}
            onMouseEnter={() => setActive(kind)}
            onClick={() => onSelect(kind)}
          />
        ))}
      </div>
      {rows.map(({ kind, name, count, color }) => (
        <button
          key={kind}
          type="button"
          className="event-kinds__row"
          data-active={active === kind || undefined}
          onMouseEnter={() => setActive(kind)}
          onFocus={() => setActive(kind)}
          onClick={() => onSelect(kind)}
        >
          <span className="flex min-w-0 items-center gap-2">
            <i className="size-2 shrink-0 rounded-full" style={{ background: color }} />
            <span className="truncate" title={name}>
              {name}
            </span>
          </span>
          <span className="font-medium">{formatDetailedMetric(count, "count")}</span>
          <span className="text-xs text-muted-foreground">{donutShare(count / total)}</span>
        </button>
      ))}
    </div>
  );
}
