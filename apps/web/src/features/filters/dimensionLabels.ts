import { tr, formatLocale } from "@/i18n";
const countries = new Intl.DisplayNames([formatLocale], { type: "region" });
export function countryLabel(value: string) {
  if (!/^[A-Z]{2}$/.test(value)) return value;
  return value === "ZZ" ? tr("未知国家 (ZZ)") : `${countries.of(value) ?? value} (${value})`;
}
/** A country group: case-insensitive codes, with blank and "unknown" read as unknown. */
export function countryGroupLabel(value: string) {
  const code = value.trim().toUpperCase();
  return code && code !== "UNKNOWN" ? countryLabel(code) : tr("未知国家");
}
export function deviceLabel(value: string) {
  return (
    (
      {
        desktop: tr("电脑 / PC"),
        mobile: tr("手机 / Mobile"),
        tablet: tr("平板 / Tablet"),
        unknown: tr("未知设备"),
      } as Record<string, string>
    )[value] ?? value
  );
}

/** Names of the catalog's grouping dimensions, as the dashboard and the Events page show them. */
export const catalogDimensionLabels: Record<string, string> = {
  route: tr("页面路由"),
  release: tr("版本"),
  country: tr("国家/地区"),
  browser: tr("浏览器"),
  device: tr("设备类型"),
  api: "API",
  apiMethod: tr("请求方法"),
  errorType: tr("错误类型"),
  source: tr("来源"),
  eventName: tr("事件名称"),
};
