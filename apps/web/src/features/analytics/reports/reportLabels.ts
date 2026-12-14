import { locale } from "@/i18n";
import { devMockMode } from "@/demo/mode";
export const demo =
  import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode);
export const zh = locale === "zh";

const names: Record<string, string[]> = {
  count: ["事件次数", "Events"],
  users: ["触发人数", "Users"],
  sessions: ["会话数", "Sessions"],
  perUser: ["人均次数", "Events per user"],
  share: ["次数占比", "Share"],
  source: ["来源", "Source"],
  country: ["国家", "Country"],
  device: ["设备", "Device"],
  browser: ["浏览器", "Browser"],
  sum: ["总和", "Sum"],
  avg: ["平均值", "Mean"],
  min: ["最小值", "Min"],
  max: ["最大值", "Max"],
  p95: ["P95", "P95"],
};
export function label(id: string): string {
  if (id.startsWith("property:")) return id.slice(9);
  if (Object.hasOwn(names, id)) return names[id][zh ? 0 : 1];
  const [agg, ...parts] = id.split(".");
  const field = parts.join(".");
  return field && ["sum", "avg", "min", "max", "p95"].includes(agg)
    ? field + " · " + label(agg)
    : id;
}
export const display = (v: string) => v || (zh ? "（空）" : "(empty)");
export function format(id: string, value: string | number | undefined) {
  if (value == null) return "—";
  if (typeof value === "string") return display(value);

  if (id === "share") return value.toFixed(1) + "%";
  return value.toLocaleString(zh ? "zh-CN" : "en-US", { maximumFractionDigits: 2 });
}
