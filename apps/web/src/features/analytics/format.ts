import { tr } from "@/i18n/analytics";
import { formatLocale } from "@/i18n";
import { countryLabel } from "@/features/filters/dimensionLabels";

// Number, time and dimension formatting shared by the behavior analysis and the
// Events page, so both read the same figure the same way.

export function formatCompact(value: number) {
  return new Intl.NumberFormat(formatLocale, {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatPercent(value: number, total: number) {
  return total ? `${((value / total) * 100).toFixed(1)}%` : "—";
}

export function formatRelative(seconds: number | null) {
  if (seconds === null) return tr("未知");
  if (seconds < 60) return tr("{0} 秒前", Math.round(seconds));
  if (seconds < 3600) return tr("{0} 分钟前", Math.round(seconds / 60));
  return tr("{0} 小时前", Math.round(seconds / 3600));
}

export function dimensionLabel(value: string) {
  if (value === "country") return tr("国家");
  if (value === "device") return tr("设备");
  if (value === "browser") return tr("浏览器");
  if (value === "source") return tr("来源");
  return tr("属性 {0}", value.slice(9));
}

export function displayDimension(value: string, dimension: string) {
  // Every code reads as a name, not just the few that were hand-mapped; the code stays in
  // brackets for anyone matching it against a log.
  if (dimension === "country") return countryLabel(value);
  return value === "unknown" ? tr("未知") : value === "direct" ? tr("直接访问") : value;
}
