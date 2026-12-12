import { tr } from "@/i18n/settings";
import { formatLocale } from "@/i18n";
import type { SamplingImpact } from "./impact";

export function ImpactPreview({ impact }: { impact: SamplingImpact }) {
  const saving = impact.deltaPercent <= 0;
  return (
    <section className="card card-border bg-base-100 p-5" aria-labelledby="impact-title">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {tr("保存前预览")}
      </p>
      <h3 id="impact-title" className="mt-2 text-lg font-semibold">
        {tr("预计每日接收 {0} 条", formatCount(impact.projectedDaily))}
      </h3>
      <p
        className={`mt-2 text-sm font-medium ${saving ? "text-(--ds-success)" : "text-(--ds-warning)"}`}
      >
        {tr("较当前 ")}
        {impact.deltaPercent > 0 ? "+" : ""}
        {impact.deltaPercent.toFixed(1)}
        {tr("% · 约")} {formatBytes(impact.projectedDailyBytes)}
        {tr("/天")}
      </p>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-border">
        <div
          className="h-full rounded-full bg-primary"
          style={{
            width: `${Math.min(100, Math.max(2, impact.currentDaily ? (impact.projectedDaily / impact.currentDaily) * 50 : 2))}%`,
          }}
        />
      </div>
      <p className="mt-4 text-xs leading-5 text-muted-foreground">
        {tr(
          "按各类事件的估算原始量 × 对应的新采样率计算。 这不是接收上限；流量变化和压缩率会让实际结果产生偏差。",
        )}
      </p>
    </section>
  );
}

function formatCount(value: number) {
  return Math.round(value).toLocaleString(formatLocale);
}

function formatBytes(value: number) {
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 ** 2).toFixed(1)} MB`;
}
