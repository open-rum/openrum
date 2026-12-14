import { tr } from "@/i18n";
import {
  catalogDimensionLabels,
  countryLabel,
  deviceLabel,
} from "@/features/filters/dimensionLabels";
import { SessionClientMeta } from "@/features/sessions/SessionClientMeta";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import { formatDetailedMetric, type PlotData } from "@/lib/charts/plotData";
import { categoryColor } from "@/lib/charts/palette";
import { donutShare } from "./donutData";

export function CategoryRanking({
  data,
  title,
  detailed = false,
  onSelect,
  selectedKey,
  compact = false,
  shaded = false,
  colorByRank = false,
}: {
  data: PlotData;
  title: string;
  detailed?: boolean;
  /** Rows only: no column heading, rank numbers or footnote, so it fits a fixed-height card. */
  compact?: boolean;
  /** Place the bar behind the values and animate changes by rank. */
  shaded?: boolean;
  colorByRank?: boolean;
  /** Makes each row a button. It receives the row's `key` when it has one, else its label. */
  onSelect?: (key: string) => void;
  selectedKey?: string;
}) {
  const animate = useChartMotion();
  const series = data.series[0];
  if (!series) return null;
  const dimension = data.distribution?.dimension;
  const rows = data.rows
    .map((row, index) => {
      const raw = row[series.key];
      return {
        id: index,
        countryCode: typeof row.countryCode === "string" ? row.countryCode : undefined,
        name: String(row.label || tr("未知")),
        key: typeof row.key === "string" ? row.key : String(row.label || tr("未知")),
        value: typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? raw : null,
      };
    })
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const total = data.distribution?.total ?? rows.reduce((sum, row) => sum + (row.value ?? 0), 0);
  const maximum = rows[0]?.value ?? 0;
  const sharesAvailable =
    data.distribution?.shareable !== false && total > 0 && rows.every((row) => row.value !== null);
  const visible = detailed ? rows : rows.slice(0, 10);
  const dimensionName =
    dimension === "country"
      ? tr("国家 / 地区")
      : dimension === "browser"
        ? tr("浏览器")
        : dimension === "device"
          ? tr("设备")
          : dimension === "source"
            ? tr("来源")
            : dimension?.startsWith("property:")
              ? tr("属性 · {0}", dimension.slice("property:".length))
              : (catalogDimensionLabels[dimension ?? ""] ?? tr("分类"));

  return (
    <div
      className="dashboard-ranking"
      data-compact={compact || undefined}
      data-shaded={shaded || undefined}
      data-category-ranking
      data-animate={animate || undefined}
    >
      <div className="dashboard-ranking-heading" aria-hidden="true" hidden={compact}>
        <span>{dimensionName}</span>
        <span>{series.label}</span>
        <span>{tr("占比")}</span>
      </div>
      <ol
        className="dashboard-ranking-list"
        aria-label={tr("{0} 分类排行", title)}
        tabIndex={visible.length > 4 ? 0 : undefined}
      >
        {visible.map((row, index) => {
          const label =
            dimension === "country"
              ? countryLabel(row.name)
              : dimension === "device"
                ? deviceLabel(row.name)
                : row.name;
          const ratio = maximum > 0 && row.value !== null ? row.value / maximum : 0;
          const share = sharesAvailable && row.value !== null ? donutShare(row.value / total) : "—";
          return (
            <li
              key={shaded ? index : `${row.name}-${row.id}`}
              className="dashboard-ranking-row"
              role={onSelect ? "button" : undefined}
              aria-pressed={
                onSelect && selectedKey !== undefined ? selectedKey === row.key : undefined
              }
              data-selectable={onSelect ? true : undefined}
              tabIndex={onSelect ? 0 : undefined}
              onClick={onSelect ? () => onSelect(row.key) : undefined}
              onKeyDown={
                onSelect
                  ? (key) => {
                      if (key.target !== key.currentTarget) return;
                      if (key.key === "Enter" || key.key === " ") {
                        key.preventDefault();
                        onSelect(row.key);
                      }
                    }
                  : undefined
              }
            >
              <div className="dashboard-ranking-values">
                <div className="dashboard-ranking-name">
                  <span className="dashboard-ranking-position" aria-hidden="true" hidden={compact}>
                    {index + 1}
                  </span>
                  {dimension === "browser" || dimension === "country" || dimension === "device" ? (
                    <span className="shrink-0" aria-hidden="true">
                      <SessionClientMeta
                        browser={dimension === "browser" ? row.name : undefined}
                        country={
                          dimension === "country" ? (row.countryCode ?? row.name) : undefined
                        }
                        deviceType={dimension === "device" ? row.name : undefined}
                      />
                    </span>
                  ) : colorByRank ? (
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: categoryColor(index) }}
                    />
                  ) : null}
                  <span
                    className={shaded ? "truncate" : "min-w-0 [overflow-wrap:anywhere]"}
                    title={shaded ? label : undefined}
                  >
                    {label}
                  </span>
                </div>
                <span className="dashboard-ranking-value">
                  <span className="sr-only">
                    {series.label}
                    {tr("：")}
                  </span>
                  {formatDetailedMetric(row.value, series.unit)}
                </span>
                <span className="dashboard-ranking-share">
                  <span className="sr-only">{tr("占比：")}</span>
                  {share}
                </span>
              </div>
              <div className="dashboard-ranking-track" aria-hidden="true">
                <span
                  className="dashboard-ranking-fill"
                  style={{
                    background: colorByRank ? categoryColor(index) : series.color,
                    ...(colorByRank
                      ? { width: ratio * 100 + "%" }
                      : { transform: `scaleX(${ratio})` }),
                  }}
                />
              </div>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground" hidden={compact}>
        {visible.length < rows.length
          ? tr("前 {0} / {1} 项 · 在「详细」中查看全部。", visible.length, rows.length)
          : ""}
        {data.distribution?.total !== undefined
          ? tr("占比按全部匹配事件计算，未展示分组仍计入分母。")
          : tr("占比按已返回分组合计计算。")}
        {tr("条形按最大值比较。")}
        {data.distribution?.nonAdditive ? tr(" 用户 / 会话可能跨分组重复。") : ""}
        {data.distribution?.shareable === false
          ? tr(" 该指标不能按分组相加，不计算占比。")
          : !sharesAvailable && total > 0
            ? tr(" 部分数据缺失，暂不计算占比。")
            : ""}
        {data.distribution?.limitReached
          ? tr(" 已达 {0} 组查询上限，分布可能不完整。", data.distribution.rowLimit)
          : ""}
      </p>
    </div>
  );
}
