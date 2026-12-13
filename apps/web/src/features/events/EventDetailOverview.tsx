import { tr } from "@/i18n/events";
import { formatLocale } from "@/i18n";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { InfoIcon } from "lucide-react";
import { TooltipProvider, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CategoryRanking } from "@/components/charts/CategoryRanking";
import { PlotChart } from "@/components/charts/PlotChart";
import { behaviorBreakdownPlot, behaviorTrendPlot } from "@/features/analytics/plotData";
import { dimensionLabel, displayDimension, formatCompact } from "@/features/analytics/format";
import type { BehaviorAnalyticsResponse, BehaviorDimension } from "@/lib/api/analytics";
import { categoryColor } from "@/lib/charts/palette";
import { samplingNote } from "./catalog";
import { DimensionSelect } from "./DimensionSelect";

type Property = BehaviorAnalyticsResponse["properties"][number];

/** How many properties show before 展开全部; the rest are a click away. */
const visibleProperties = 6;

/**
 * One event at a glance: how often and by how many, its trend, what its properties carry,
 * where it happens and its measurements. Choosing a property value narrows the whole drawer.
 */
function BehaviorMetric({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <article>
      <div className="flex items-center gap-1">
        <span>{label}</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" aria-label={note} className="text-base-content/60">
              <InfoIcon className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{note}</TooltipContent>
        </Tooltip>
      </div>
      <strong>{value}</strong>
    </article>
  );
}

export function EventDetailOverview({
  data,
  chartReady,
  dimension,
  measurement,
  chosen,
  onChangeDimension,
  onSelectMeasurement,
  onToggleValue,
}: {
  data: BehaviorAnalyticsResponse;
  chartReady: boolean;
  dimension: BehaviorDimension;
  measurement?: string;
  /** Property values the drawer is narrowed to, as "name\u0000value". */
  chosen: ReadonlySet<string>;
  onChangeDimension: (dimension: BehaviorDimension) => void;
  onSelectMeasurement: (name?: string) => void;
  onToggleValue: (property: string, value: string) => void;
}) {
  const sampling = samplingNote(data.totals.events, data.totals.estimated);
  const perUser = data.totals.uniqueUsers ? data.totals.events / data.totals.uniqueUsers : 0;
  return (
    <>
      <TooltipProvider>
        <section className="behavior-kpis" aria-label={tr("该事件的核心指标")}>
          <BehaviorMetric
            label={tr("次数")}
            value={data.totals.events.toLocaleString(formatLocale)}
            note={
              sampling
                ? tr("{0} 个样本 · {1}", data.sampleCount.toLocaleString(formatLocale), sampling)
                : tr("{0} 个采集样本", data.sampleCount.toLocaleString(formatLocale))
            }
          />
          <BehaviorMetric
            label={tr("用户")}
            value={data.totals.uniqueUsers.toLocaleString(formatLocale)}
            note={tr("匿名用户近似去重")}
          />
          <BehaviorMetric
            label={tr("会话")}
            value={data.totals.uniqueSessions.toLocaleString(formatLocale)}
            note={tr("会话 ID 近似去重")}
          />
          <BehaviorMetric
            label={tr("人均次数")}
            value={perUser ? perUser.toFixed(perUser < 10 ? 1 : 0) : "—"}
            note={tr("次数 ÷ 用户")}
          />
        </section>
      </TooltipProvider>

      <section className="behavior-panel" aria-labelledby="detail-trend-title">
        <div className="behavior-panel__header">
          <div>
            <h2 id="detail-trend-title">{tr("趋势")}</h2>
          </div>
        </div>
        <div className="event-detail-chart" aria-busy={!chartReady}>
          {chartReady ? (
            <PlotChart data={behaviorTrendPlot(data)} view="area" title={tr("趋势")} showInterval />
          ) : (
            <Skeleton className="h-full w-full" />
          )}
        </div>
      </section>

      <div className="event-detail-grid">
        {data.properties.length ? (
          <Properties
            properties={data.properties}
            dimension={dimension}
            chosen={chosen}
            onChangeDimension={onChangeDimension}
            onToggleValue={onToggleValue}
          />
        ) : null}

        <section className="behavior-panel" aria-labelledby="detail-distribution-title">
          <div className="behavior-panel__header">
            <div>
              <h2 id="detail-distribution-title">
                {dimensionLabel(data.dimension)}
                {tr("分布")}
              </h2>
            </div>
            <DimensionSelect
              value={dimension}
              properties={data.properties}
              onChange={onChangeDimension}
            />
          </div>
          {data.breakdown.length ? (
            <div className="event-detail-ranking">
              <CategoryRanking
                data={behaviorBreakdownPlot(data, 12)}
                title={tr("{0}分布", dimensionLabel(data.dimension))}
                detailed
              />
            </div>
          ) : (
            <p className="behavior-empty-copy">{tr("这个事件在当前范围没有可展示的分布。")}</p>
          )}
        </section>
      </div>
      {data.measurements.length ? (
        <Measurements data={data} selected={measurement} onSelect={onSelectMeasurement} />
      ) : null}
    </>
  );
}

/**
 * Each property with its most frequent values, drawn like the distribution below: name,
 * count and share on one line over a track scaled to the property's top value. A value
 * narrows the drawer to the events that carry it; 按此拆分 moves the distribution onto it.
 */
function Properties({
  properties,
  dimension,
  chosen,
  onChangeDimension,
  onToggleValue,
}: {
  properties: Property[];
  dimension: BehaviorDimension;
  chosen: ReadonlySet<string>;
  onChangeDimension: (dimension: BehaviorDimension) => void;
  onToggleValue: (property: string, value: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? properties : properties.slice(0, visibleProperties);
  return (
    <section className="behavior-panel" aria-labelledby="detail-properties-title">
      <div className="behavior-panel__header">
        <div>
          <h2 id="detail-properties-title">{tr("属性")}</h2>
        </div>
      </div>
      {properties.length ? (
        <div className="event-detail-properties">
          {shown.map((property) => {
            const split = dimension === `property:${property.name}`;
            const values = property.topValues ?? [];
            const top = values[0]?.events ?? 0;
            return (
              <div
                key={property.name}
                role="group"
                aria-label={tr("属性 {0}", property.name)}
                className="event-detail-property"
              >
                <div className="event-detail-property__header">
                  <strong title={property.name}>{property.name}</strong>
                  <small>
                    {property.cardinality.toLocaleString(formatLocale)}
                    {tr(" 个值")}
                  </small>
                  <Button
                    variant="ghost"
                    size="xs"
                    aria-pressed={split}
                    onClick={() =>
                      onChangeDimension(split ? "country" : `property:${property.name}`)
                    }
                  >
                    {split ? tr("取消拆分") : tr("按此拆分")}
                  </Button>
                </div>
                {values.length ? (
                  <ul>
                    {values.map((item) => {
                      const share = property.events ? item.events / property.events : 0;
                      const pressed = chosen.has(`${property.name}\u0000${item.value}`);
                      return (
                        <li key={item.value}>
                          <button
                            type="button"
                            aria-pressed={pressed}
                            aria-label={`${pressed ? tr("取消只看") : tr("只看")} ${property.name} = ${item.value || tr("空值")}`}
                            onClick={() => onToggleValue(property.name, item.value)}
                          >
                            <span className="event-detail-property__row">
                              <span className="event-detail-property__value">
                                {item.value || <em>{tr("空值")}</em>}
                              </span>
                              <span className="event-detail-property__count">
                                {item.events.toLocaleString(formatLocale)}
                              </span>
                              <span className="event-detail-property__share">
                                {(share * 100).toFixed(1)}%
                              </span>
                            </span>
                            <span className="dashboard-ranking-track" aria-hidden="true">
                              <span
                                className="dashboard-ranking-fill"
                                style={{
                                  background: categoryColor(0),
                                  transform: `scaleX(${top ? item.events / top : 0})`,
                                }}
                              />
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="behavior-empty-copy">
                    {property.events.toLocaleString(formatLocale)}
                    {tr(" 个事件带有这个属性。")}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="behavior-empty-copy">{tr("这个事件没有可用于分组的自定义属性。")}</p>
      )}
      {properties.length > visibleProperties ? (
        <div className="event-detail-properties__more">
          <Button variant="ghost" size="sm" onClick={() => setExpanded((value) => !value)}>
            {expanded ? tr("收起") : tr("展开全部 {0} 个属性", properties.length)}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

// Numeric Custom Event measurements. Hidden when the event carries none, so a Project that
// never sends them does not get an empty panel that reads as broken.
function Measurements({
  data,
  selected,
  onSelect,
}: {
  data: BehaviorAnalyticsResponse;
  selected?: string;
  onSelect: (name?: string) => void;
}) {
  const breakdown = data.measurementBreakdown ?? [];
  return (
    <section className="behavior-panel" aria-labelledby="detail-measurements-title">
      <div className="behavior-panel__header">
        <div>
          <h2 id="detail-measurements-title">{tr("测量值")}</h2>
          <p>
            {tr("自定义事件 measurements 的汇总。点击一行，按")}
            {dimensionLabel(data.dimension)}
            {tr("拆分。")}
          </p>
        </div>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{tr("指标")}</TableHead>
            <TableHead>{tr("样本")}</TableHead>
            <TableHead>{tr("平均")}</TableHead>
            <TableHead>{tr("中位数")}</TableHead>
            <TableHead>P90</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.measurements.map((item) => {
            const toggle = () => onSelect(item.name === selected ? undefined : item.name);
            return (
              <TableRow
                key={item.name}
                tabIndex={0}
                aria-selected={item.name === selected}
                data-state={item.name === selected ? "selected" : undefined}
                className="cursor-pointer"
                onClick={toggle}
                onKeyDown={(key) => {
                  if (key.key === "Enter" || key.key === " ") {
                    key.preventDefault();
                    toggle();
                  }
                }}
              >
                <TableCell>
                  <strong>{item.name}</strong>
                </TableCell>
                <TableCell>{item.samples.toLocaleString(formatLocale)}</TableCell>
                <TableCell>{formatCompact(item.average)}</TableCell>
                <TableCell>{formatCompact(item.p50)}</TableCell>
                <TableCell>{formatCompact(item.p90)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {selected && breakdown.length ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                {selected} · {dimensionLabel(data.dimension)}
              </TableHead>
              <TableHead>{tr("样本")}</TableHead>
              <TableHead>{tr("总和")}</TableHead>
              <TableHead>{tr("平均")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {breakdown.slice(0, 12).map((row) => (
              <TableRow key={row.value}>
                <TableCell>
                  <strong>{displayDimension(row.value, data.dimension)}</strong>
                </TableCell>
                <TableCell>{row.samples.toLocaleString(formatLocale)}</TableCell>
                <TableCell>{formatCompact(row.total)}</TableCell>
                <TableCell>{formatCompact(row.average)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}
    </section>
  );
}
