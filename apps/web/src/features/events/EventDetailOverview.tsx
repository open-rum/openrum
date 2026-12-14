import { EventDelta } from "./EventDelta";
import { tr } from "@/i18n/events";
import { NativeSelect } from "@/components/ui/native-select";
import { zh } from "@/features/analytics/reports/reportLabels";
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
import { ChartBar, ChartPie, InfoIcon } from "lucide-react";
import { TooltipProvider, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ChartSwitch } from "@/components/daisy/ChartSwitch";
import { DonutDistribution } from "@/components/charts/DonutDistribution";
import { donutShare } from "@/components/charts/donutData";
import { CategoryRanking } from "@/components/charts/CategoryRanking";
import { PlotChart } from "@/components/charts/PlotChart";
import { behaviorBreakdownPlot, behaviorTrendPlot } from "@/features/analytics/plotData";
import { dimensionLabel, displayDimension, formatCompact } from "@/features/analytics/format";
import type { BehaviorAnalyticsResponse, BehaviorDimension } from "@/lib/api/analytics";
import { intervalLabel, intervalSeconds } from "@/lib/charts/timeSeries";
import { categoryColor } from "@/lib/charts/palette";
import { samplingNote } from "./catalog";
import { DimensionSelect } from "./DimensionSelect";

type Property = BehaviorAnalyticsResponse["properties"][number];

/**
 * One event at a glance: how often and by how many, its trend, what its properties carry,
 * where it happens and its measurements. Choosing a property value narrows the whole drawer.
 */
function BehaviorMetric({
  label,
  value,
  note,
  current,
  previous,
}: {
  label: string;
  value: string;
  note: string;
  current: number;
  previous?: number;
}) {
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
      {previous != null && (
        <div className="flex flex-wrap items-center gap-x-1 mt-1">
          <span className="text-xs">{zh ? "较上周期" : "vs previous"}</span>
          <EventDelta value={current} previous={previous} />
        </div>
      )}
    </article>
  );
}

export function EventDetailOverview({
  data,
  chartReady,
  dimension,
  measurement,
  chosen,
  field,
  onFieldChange,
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
  field: string;
  onFieldChange: (field: string) => void;
  onChangeDimension: (dimension?: BehaviorDimension) => void;
  onSelectMeasurement: (name?: string) => void;
  onToggleValue: (property: string, value: string) => void;
}) {
  const [metric, setMetric] = useState<"events" | "uniqueUsers">("events");
  const [view, setView] = useState<"ranking" | "donut">("ranking");
  const previous = data.previous?.totals;
  const interval = intervalSeconds(data.interval);
  const sampling = samplingNote(data.totals.events, data.totals.estimated);
  const perUser = data.totals.uniqueUsers ? data.totals.events / data.totals.uniqueUsers : 0;
  return (
    <>
      <TooltipProvider>
        <section className="behavior-kpis" aria-label={tr("该事件的核心指标")}>
          <BehaviorMetric
            current={data.totals.events}
            previous={previous?.events}
            label={tr("次数")}
            value={data.totals.events.toLocaleString(formatLocale)}
            note={
              sampling
                ? tr("{0} 个样本 · {1}", data.sampleCount.toLocaleString(formatLocale), sampling)
                : tr("{0} 个采集样本", data.sampleCount.toLocaleString(formatLocale))
            }
          />
          <BehaviorMetric
            current={data.totals.uniqueUsers}
            previous={previous?.uniqueUsers}
            label={tr("用户")}
            value={data.totals.uniqueUsers.toLocaleString(formatLocale)}
            note={tr("匿名用户近似去重")}
          />
          <BehaviorMetric
            current={data.totals.uniqueSessions}
            previous={previous?.uniqueSessions}
            label={tr("会话")}
            value={data.totals.uniqueSessions.toLocaleString(formatLocale)}
            note={tr("会话 ID 近似去重")}
          />
          <BehaviorMetric
            current={perUser}
            previous={previous?.uniqueUsers ? previous.events / previous.uniqueUsers : undefined}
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
          <div className="flex items-center gap-3">
            {interval > 0 && (
              <span className="text-xs text-base-content/60">{intervalLabel(interval)}</span>
            )}
            <div className="join">
              {(["events", "uniqueUsers"] as const).map((key) => (
                <button
                  type="button"
                  key={key}
                  className={
                    "btn btn-xs join-item " + (metric === key ? "btn-active" : "btn-ghost")
                  }
                  aria-pressed={metric === key}
                  onClick={() => setMetric(key)}
                >
                  {key === "events" ? tr("次数") : tr("用户")}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="event-detail-chart" aria-busy={!chartReady}>
          {chartReady ? (
            <PlotChart
              data={behaviorTrendPlot(data, metric)}
              view="area"
              title={tr("趋势")}
              compact
            />
          ) : (
            <Skeleton className="h-full w-full" />
          )}
        </div>
      </section>

      <div className="event-detail-grid">
        {data.properties.length ? (
          <Properties
            properties={data.properties}
            field={field}
            onFieldChange={onFieldChange}
            dimension={dimension}
            chosen={chosen}
            onChangeDimension={(group) => {
              setView(group ? "donut" : "ranking");
              onChangeDimension(group);
            }}
            onToggleValue={onToggleValue}
          />
        ) : null}

        <Distribution
          view={view}
          setView={setView}
          data={data}
          dimension={dimension}
          onChangeDimension={onChangeDimension}
        />
      </div>
      {data.measurements.length ? (
        <Measurements data={data} selected={measurement} onSelect={onSelectMeasurement} />
      ) : null}
    </>
  );
}

function Distribution({
  view,
  setView,
  data,
  dimension,
  onChangeDimension,
}: {
  view: "ranking" | "donut";
  setView: (view: "ranking" | "donut") => void;
  data: BehaviorAnalyticsResponse;
  dimension: BehaviorDimension;
  onChangeDimension: (dimension: BehaviorDimension) => void;
}) {
  const title = tr("{0}分布", dimensionLabel(data.dimension));
  const plot = behaviorBreakdownPlot(data);
  return (
    <section className="behavior-panel" aria-labelledby="detail-distribution-title">
      <div className="behavior-panel__header">
        <h2 id="detail-distribution-title" className="truncate" title={title}>
          {title}
        </h2>
        <div className="flex min-w-0 items-center gap-2">
          <DimensionSelect
            value={dimension}
            properties={data.properties}
            onChange={onChangeDimension}
          />
          <ChartSwitch
            className="report-view-switch shrink-0"
            label={tr("分布图表")}
            value={view}
            onChange={setView}
            options={[
              [
                "ranking",
                <span title={tr("排行图")}>
                  <ChartBar className="size-4" />
                  <span className="sr-only">{tr("排行图")}</span>
                </span>,
              ],
              [
                "donut",
                <span title={tr("圆环图")}>
                  <ChartPie className="size-4" />
                  <span className="sr-only">{tr("圆环图")}</span>
                </span>,
              ],
            ]}
          />
        </div>
      </div>
      {plot.empty ? (
        <p className="behavior-empty-copy">{tr("这个事件在当前范围没有可展示的分布。")}</p>
      ) : (
        <div key={data.dimension} className="event-detail-ranking">
          {view === "ranking" ? (
            <CategoryRanking data={plot} title={title} detailed compact shaded colorByRank />
          ) : (
            <div className="report-donut">
              <DonutDistribution
                data={plot}
                title={title}
                compact
                reportMetric={tr("次数")}
                overallTotal={data.totals.events}
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Properties({
  properties,
  dimension,
  chosen,
  field,
  onFieldChange,
  onChangeDimension,
  onToggleValue,
}: {
  properties: Property[];
  dimension: BehaviorDimension;
  chosen: ReadonlySet<string>;
  field: string;
  onFieldChange: (field: string) => void;
  onChangeDimension: (dimension?: BehaviorDimension) => void;
  onToggleValue: (property: string, value: string) => void;
}) {
  const property =
    properties.find((p) => p.name === field) ??
    (properties.length === 1 ? properties[0] : undefined);
  const split = property && dimension === "property:" + property.name;
  const values = property?.topValues ?? [];
  const maximum = Math.max(1, ...values.map((item) => item.events));
  return (
    <section className="behavior-panel" aria-labelledby="detail-properties-title">
      <div className="behavior-panel__header">
        <div className="flex items-center gap-2 shrink-0">
          <h2 id="detail-properties-title">{tr("属性")}</h2>
          {property && (
            <small className="hidden sm:inline text-xs text-base-content/65">
              {property.cardinality.toLocaleString(formatLocale)}
              {tr(" 个值")}
            </small>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-1">
          {property && (
            <Button
              variant="ghost"
              size="xs"
              aria-pressed={split}
              onClick={() => onChangeDimension(split ? undefined : `property:${property.name}`)}
            >
              {split ? tr("取消拆分") : tr("按此拆分")}
            </Button>
          )}
          <NativeSelect
            className="select-sm w-auto min-w-0 max-w-44"
            aria-label={zh ? "选择属性" : "Choose property"}
            value={property?.name ?? ""}
            onChange={(e) => onFieldChange(e.target.value)}
          >
            {properties.length > 1 && (
              <option value="">{zh ? "全部属性" : "All properties"}</option>
            )}
            {properties.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      {!property ? (
        <div className="event-detail-properties divide-y divide-base-200">
          {properties.map((p) => (
            <button
              type="button"
              key={p.name}
              className="flex w-full items-center gap-3 px-2 py-2.5 text-sm cursor-pointer hover:bg-base-200/60"
              onClick={() => onFieldChange(p.name)}
            >
              <code className="truncate">{p.name}</code>
              <span className="ml-auto text-xs text-base-content/65 shrink-0">
                {p.cardinality.toLocaleString(formatLocale)}
                {tr(" 个值")}
              </span>
              <span aria-hidden="true">›</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="event-detail-properties" key={property.name}>
          <div
            role="group"
            aria-label={tr("属性 {0}", property.name)}
            className="event-detail-property"
          >
            {values.length ? (
              <ul>
                {values.map((item, index) => {
                  const share = property.events ? item.events / property.events : 0;
                  const pressed = chosen.has(`${property.name}\u0000${item.value}`);
                  return (
                    <li key={item.value}>
                      <button
                        type="button"
                        className="report-rank"
                        aria-pressed={pressed}
                        aria-label={`${pressed ? tr("取消只看") : tr("只看")} ${property.name} = ${item.value || tr("空值")}`}
                        onClick={() => onToggleValue(property.name, item.value)}
                      >
                        <span
                          className="report-bar"
                          aria-hidden="true"
                          style={{
                            backgroundColor: categoryColor(index),
                            width: (100 * item.events) / maximum + "%",
                          }}
                        />
                        <span
                          aria-hidden="true"
                          className="size-2 rounded-full"
                          style={{ backgroundColor: categoryColor(index) }}
                        />
                        <span className="truncate" title={item.value}>
                          {item.value || <em>{tr("空值")}</em>}
                        </span>
                        <span className="font-medium">
                          {item.events.toLocaleString(formatLocale)}
                        </span>
                        <span className="text-right text-xs text-base-content/65">
                          {donutShare(share)}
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
        </div>
      )}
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
