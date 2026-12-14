import { tr } from "@/i18n";
import { useState } from "react";
import { Cell, Pie, PieChart } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import { formatDetailedMetric, formatMetric, type PlotData } from "@/lib/charts/plotData";
import { donutData, donutShare } from "./donutData";

export function DonutDistribution({
  data,
  title,
  onSelect,
  canSelect,
  compact = false,
  legendDetail,
  reportMetric,
  overallTotal,
}: {
  data: PlotData;
  title: string;
  /** The ring and a short legend side by side, with no table or footnote, for a fixed-height card. */
  compact?: boolean;
  reportMetric?: string;
  overallTotal?: number;
  legendDetail?: (rowIndex: number) => React.ReactNode;
  /** Makes each group's row a button; it receives the group's index in `data.rows`. */
  onSelect?: (rowIndex: number) => void;
  canSelect?: (rowIndex: number) => boolean;
}) {
  const animate = useChartMotion();
  const [activeId, setActiveId] = useState<string | null>(null);
  const { items, total } = donutData(data, overallTotal);
  const active = items.find((item) => item.id === activeId);
  if (!items.length)
    return (
      <Empty className="min-h-64">
        <EmptyHeader>
          <EmptyTitle>{tr("当前范围暂无分布数据")}</EmptyTitle>
          <EmptyDescription>{tr("可以调整时间、环境或事件筛选。")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  const selectableRow = (id: string) =>
    !!onSelect && id !== "remainder" && (canSelect?.(Number(id.slice("group-".length))) ?? true);
  const config = Object.fromEntries(
    items.map((item) => [item.id, { label: item.label, color: item.fill }]),
  );
  return (
    <div className="dashboard-donut" data-donut-distribution data-compact={compact || undefined}>
      <div className="dashboard-donut-layout">
        <div className="dashboard-donut-visual">
          <ChartContainer
            config={config}
            className="aspect-square size-full"
            initialDimension={{ width: 208, height: 208 }}
            aria-label={tr("{0} 圆环分布", title)}
          >
            <PieChart accessibilityLayer>
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    hideLabel
                    nameKey="id"
                    formatter={(value, _name, entry) => {
                      const item = entry.payload as (typeof items)[number];
                      return (
                        <div className="flex items-center gap-4">
                          <span>{item.label}</span>
                          <strong>
                            {formatDetailedMetric(Number(value), "count")} ·{" "}
                            {donutShare(item.share)}
                          </strong>
                        </div>
                      );
                    }}
                  />
                }
              />
              <Pie
                data={items}
                dataKey="value"
                nameKey="id"
                innerRadius={reportMetric ? "62%" : "66%"}
                outerRadius="90%"
                startAngle={90}
                endAngle={-270}
                paddingAngle={items.length > 1 ? (reportMetric ? 1.6 : 2) : 0}
                cornerRadius={4}
                strokeWidth={0}
                isAnimationActive={animate}
                animationDuration={450}
                onMouseEnter={(_, index) => setActiveId(items[index]?.id ?? null)}
                onMouseLeave={() => setActiveId(null)}
              >
                {items.map((item) => (
                  <Cell
                    key={item.id}
                    fill={item.fill}
                    fillOpacity={!active || active.id === item.id ? 1 : 0.3}
                  />
                ))}
              </Pie>
            </PieChart>
          </ChartContainer>
          <div className="dashboard-donut-center" aria-hidden="true">
            <strong>
              {reportMetric
                ? formatMetric(active?.value ?? total, "count")
                : active
                  ? donutShare(active.share)
                  : formatMetric(total, "count")}
            </strong>
            <span title={active?.label ?? reportMetric}>
              {reportMetric
                ? active
                  ? donutShare(active.share)
                  : reportMetric
                : (active?.label ?? tr("分组合计"))}
            </span>
          </div>
        </div>
        {compact ? (
          <ul className="dashboard-donut-legend" aria-label={tr("{0} 分布列表", title)}>
            {items.map((item) => {
              const selectable = selectableRow(item.id);
              const choose = () => onSelect?.(Number(item.id.slice("group-".length)));
              return (
                <li
                  key={item.id}
                  data-highlighted={active?.id === item.id || undefined}
                  onFocus={() => setActiveId(item.id)}
                  onBlur={() => setActiveId(null)}
                  tabIndex={selectable ? 0 : undefined}
                  data-selectable={selectable ? true : undefined}
                  onClick={selectable ? choose : undefined}
                  onKeyDown={(key) => {
                    if (!selectable || key.target !== key.currentTarget) return;
                    if (key.key === "Enter" || key.key === " ") {
                      key.preventDefault();
                      choose();
                    }
                  }}
                  onMouseEnter={() => setActiveId(item.id)}
                  onMouseLeave={() => setActiveId(null)}
                >
                  {reportMetric && (
                    <span
                      aria-hidden="true"
                      className="report-bar"
                      style={{
                        width:
                          (100 * item.value) / Math.max(...items.map((entry) => entry.value)) + "%",
                        backgroundColor: item.fill,
                      }}
                    />
                  )}
                  <i style={{ background: item.fill }} aria-hidden="true" />
                  <span title={item.label}>{item.label}</span>
                  {reportMetric ? (
                    <>
                      <b>{formatDetailedMetric(item.value, "count")}</b>
                      <small className="tabular-nums">{donutShare(item.share)}</small>
                    </>
                  ) : (
                    <b>{donutShare(item.share)}</b>
                  )}
                  {legendDetail &&
                    item.id !== "remainder" &&
                    legendDetail(Number(item.id.slice("group-".length)))}
                </li>
              );
            })}
          </ul>
        ) : (
          <Table className="dashboard-donut-list" aria-label={tr("{0} 分布列表", title)}>
            <TableHeader>
              <TableRow>
                <TableHead>{tr("分类")}</TableHead>
                <TableHead>{tr("数量")}</TableHead>
                <TableHead>{tr("占比")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow
                  key={item.id}
                  tabIndex={0}
                  data-highlighted={active?.id === item.id || undefined}
                  data-selectable={selectableRow(item.id) ? true : undefined}
                  onClick={
                    selectableRow(item.id)
                      ? () => onSelect?.(Number(item.id.slice("group-".length)))
                      : undefined
                  }
                  onKeyDown={(key) => {
                    if (!onSelect || !selectableRow(item.id) || key.target !== key.currentTarget)
                      return;
                    if (key.key === "Enter" || key.key === " ") {
                      key.preventDefault();
                      onSelect(Number(item.id.slice("group-".length)));
                    }
                  }}
                  onMouseEnter={() => setActiveId(item.id)}
                  onMouseLeave={() => setActiveId(null)}
                  onFocus={() => setActiveId(item.id)}
                  onBlur={() => setActiveId(null)}
                >
                  <TableCell>
                    <span className="dashboard-donut-name">
                      <i style={{ background: item.fill }} aria-hidden="true" />
                      <span title={item.label}>{item.label}</span>
                    </span>
                  </TableCell>
                  <TableCell>{formatDetailedMetric(item.value, "count")}</TableCell>
                  <TableCell>{donutShare(item.share)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      <p className="mt-3 text-xs text-muted-foreground" hidden={compact}>
        {tr("占比按已返回分组合计计算")}
        {data.distribution?.nonAdditive
          ? tr("；用户 / 会话可能跨分组重复，不代表去重总数。")
          : tr(" · 事件次数按采样率估算。")}
        {data.distribution?.limitReached
          ? tr(" 已达到 {0} 组查询上限，分布可能不完整。", data.distribution.rowLimit)
          : ""}
      </p>
    </div>
  );
}
