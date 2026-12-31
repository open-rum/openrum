import { locale, formatLocale } from "@/i18n";
import { MOBILE_VITALS, type MobileVitalDefinition } from "@/lib/api/mobilePerformance";
const zh = locale === "zh";
const scenes: Record<string, [string, string]> = {
  "1001": ["小程序列表", "Mini Program list"],
  "1005": ["搜索结果", "Search results"],
  "1007": ["单聊分享", "Direct chat"],
  "1008": ["群聊分享", "Group chat"],
  "1011": ["扫描二维码", "QR scan"],
  "1012": ["长按识别二维码", "Long-press QR code"],
  "1013": ["相册识别二维码", "QR from album"],
  "1035": ["公众号菜单", "Official account menu"],
  "1047": ["扫描小程序码", "Mini Program code scan"],
  "1089": ["微信下拉入口", "WeChat pull-down"],
};
export function sceneLabel(code: string) {
  const name = scenes[code];
  return name ? `${name[zh ? 0 : 1]} · ${code}` : code;
}
export function experienceRate(n: number, d: number) {
  return d > 0 && n >= 0 && n <= d
    ? (n / d).toLocaleString(formatLocale, { style: "percent", maximumFractionDigits: 2 })
    : "—";
}
function vital(
  key: MobileVitalDefinition["key"],
  label: string,
  description: string,
  good: number,
  poor: number,
): MobileVitalDefinition {
  return {
    ...MOBILE_VITALS.find((d) => d.key === key)!,
    label,
    shortLabel: label,
    description,
    good,
    poor,
  };
}
export const wechatVitals = [
  vital(
    "appStartCold",
    zh ? "冷启动" : "Cold launch",
    zh ? "appLaunch 或 SDK 加载至首页显示" : "WeChat appLaunch or SDK load to first page show",
    1500,
    3000,
  ),
  vital(
    "ttid",
    zh ? "首屏渲染" : "First render",
    zh
      ? "firstRender、路由或页面就绪耗时"
      : "First render, falling back to route or page readiness",
    500,
    1200,
  ),
  vital(
    "ttfd",
    zh ? "页面可交互" : "Interactive",
    zh ? "页面显示至手动标记可交互" : "Page show to markScreenInteractive()",
    1000,
    2500,
  ),
];
