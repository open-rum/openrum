import { FilterMenu, FilterOption } from "@/components/filters/FilterMenu";
import { LayersIcon, LogInIcon, MessageCircleIcon } from "lucide-react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { locale, formatLocale } from "@/i18n";
import { formatMobileVital } from "@/lib/api/mobilePerformance";
import {
  getWeChatExperience,
  wxDimensions,
  type WxSelection,
  type WxDimension,
  type ExperienceFilters,
  type ExperienceRow,
} from "@/lib/api/wechatExperience";
import { sceneLabel, experienceRate, wechatVitals } from "./wechat";

const zh = locale === "zh";
const labels = {
  scene: zh ? "访问场景" : "Entry scene",
  wechatVersion: zh ? "微信版本" : "WeChat version",
  baseLibrary: zh ? "基础库版本" : "Base library",
};
const icons = { scene: LogInIcon, wechatVersion: MessageCircleIcon, baseLibrary: LayersIcon };
const headings = [
  zh ? "访客" : "Visitors",
  zh ? "会话" : "Sessions",
  ...wechatVitals.map((d) => d.label + " P75"),
  zh ? "错误访客占比" : "Visitors with errors",
  zh ? "请求成功率" : "Request success",
];
function values(r: ExperienceRow) {
  return [
    r.visitors.toLocaleString(formatLocale),
    r.sessions.toLocaleString(formatLocale),
    ...[r.cold, r.initial, r.interactive].map((v) => formatMobileVital("ms", v)),
    experienceRate(r.affected, r.visitors),
    experienceRate(r.requests - r.failures, r.requests),
  ];
}
function display(key: WxDimension, v: string) {
  return key === "scene" ? sceneLabel(v) : v;
}

export function WeChatExperience({
  filters,
  compact = false,
}: {
  filters: ExperienceFilters;
  compact?: boolean;
}) {
  const [dimension, setDimension] = useState<WxDimension>("scene");
  const [selection, setSelection] = useState<WxSelection>({});
  const scope = { ...filters, ...selection };
  const query = useQuery({
    queryKey: ["wechat-experience", scope],
    queryFn: ({ signal }) => getWeChatExperience(scope, signal),
  });
  const rows = query.data?.wechat ?? [];
  const total = rows.find((row) => row.dimension === "total");
  const breakdown = rows.filter((row) => row.dimension === dimension);
  const selected = Object.values(selection).filter(Boolean).length;
  if (compact && !query.isPending && !query.error && !total) return null;
  return (
    <section className="card card-border min-w-0 bg-base-100">
      <div className="card-body min-w-0 gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">
            {compact
              ? zh
                ? "小程序体验"
                : "Mini Program experience"
              : zh
                ? "访问场景与微信环境"
                : "Entry scenes and WeChat runtime"}
          </h2>
          {!compact && (
            <FilterMenu
              compact
              label={zh ? "微信环境筛选" : "WeChat runtime filters"}
              count={selected}
              onClear={selected ? () => setSelection({}) : undefined}
              sections={wxDimensions.map((key) => {
                const current = selection[key] ?? "";
                const options = new Set(
                  rows.filter((row) => row.dimension === key).map((row) => row.value),
                );
                if (current) options.add(current);
                return {
                  key,
                  icon: icons[key],
                  label: labels[key],
                  summary: current ? display(key, current) : undefined,
                  content: (
                    <div className="max-h-48 overflow-y-auto px-2">
                      {["", ...options].map((value) => (
                        <FilterOption
                          key={value}
                          name={"wx-" + key}
                          checked={current === value}
                          onChange={() => setSelection({ ...selection, [key]: value })}
                        >
                          {value ? display(key, value) : zh ? "全部" : "All"}
                        </FilterOption>
                      ))}
                    </div>
                  ),
                };
              })}
            />
          )}
        </div>
        {query.isPending ? (
          <div className="skeleton h-16" />
        ) : query.error ? (
          <p role="alert">
            {zh ? "小程序体验数据暂不可用。" : "Mini Program experience is unavailable."}
          </p>
        ) : !total ? (
          <p className="text-base-content/70">
            {zh
              ? "当前筛选范围内暂无小程序体验数据。"
              : "No Mini Program data for the selected filters."}
          </p>
        ) : (
          <>
            {compact ? (
              <dl className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-7">
                {values(total).map((v, i) => (
                  <div key={headings[i]}>
                    <dt className="text-sm text-base-content/70">{headings[i]}</dt>
                    <dd className="text-xl font-semibold tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <>
                <div
                  className="flex flex-wrap items-center gap-2"
                  role="group"
                  aria-label={zh ? "分组维度" : "Group by"}
                >
                  {wxDimensions.map((key) => (
                    <button
                      type="button"
                      key={key}
                      className={`btn btn-sm ${key === dimension ? "btn-neutral" : "btn-ghost"}`}
                      aria-pressed={key === dimension}
                      onClick={() => setDimension(key)}
                    >
                      {labels[key]}
                    </button>
                  ))}
                </div>
                <div className="overflow-x-auto">
                  <table className="table table-sm whitespace-nowrap text-right tabular-nums">
                    <thead>
                      <tr>
                        <th className="text-left">{labels[dimension]}</th>
                        {headings.map((label) => (
                          <th key={label}>{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {[total, ...breakdown].map((row) => (
                        <tr
                          key={row.value}
                          className={row === total ? "font-semibold bg-base-200/60" : ""}
                        >
                          <th scope="row" className="text-left">
                            {row === total
                              ? zh
                                ? "全部"
                                : "Total"
                              : display(dimension, row.value)}
                          </th>
                          {values(row).map((v, i) => (
                            <td key={headings[i]}>{v}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-base-content/70">
                  {breakdown.length
                    ? zh
                      ? "筛选仅作用于本表。各维度按访客数展示前 20 项，访客可出现在多个分组中。"
                      : "Filters apply to this table. Top 20 by visitors per dimension. Visitors may appear in multiple groups."
                    : zh
                      ? "当前版本未上报此维度，汇总仍包含所有符合条件的记录。"
                      : "No values reported for this dimension. Totals include all matching records."}
                </p>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
