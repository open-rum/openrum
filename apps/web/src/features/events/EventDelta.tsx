import { locale, formatLocale } from "@/i18n";

export function EventDelta({ value, previous }: { value: number; previous?: number }) {
  if (previous == null) return null;
  const zh = locale === "zh";
  const percent = previous ? ((value - previous) / previous) * 100 : 0;
  const label =
    previous === 0 && value > 0
      ? zh
        ? "新增"
        : "New"
      : percent === 0
        ? "0%"
        : (percent > 0 ? "↑ " : "↓ ") +
          (Math.abs(percent) < 0.05 ? "<0.1" : Math.abs(percent).toFixed(1)) +
          "%";
  const hint =
    (zh ? "上周期 " : "Previous period ") +
    previous.toLocaleString(formatLocale, { maximumFractionDigits: 2 });
  return (
    <span
      className="block whitespace-nowrap text-xs font-normal text-base-content/65 tabular-nums"
      title={hint}
      aria-label={hint + " · " + label}
    >
      {label}
    </span>
  );
}
