import { tr } from "@/i18n/issues";
import { formatLocale } from "@/i18n";
import { countryLabel, deviceLabel } from "@/features/filters/dimensionLabels";
import type { EventDetail } from "@/lib/api/issues";

export function sampleTags(event: EventDetail) {
  return Object.entries(event.tags ?? {}).filter(
    ([key, value]) =>
      key.startsWith("tag.") &&
      key.length > 4 &&
      value.trim() &&
      !(import.meta.env.DEV && key === "tag.devdata.journey"),
  );
}

/** Every safe field captured on the event, formatted for human reading. */
export function eventFacts(
  event: EventDetail,
  options: { mobile?: boolean } = {},
): [string, string][] {
  const mobile = Boolean(options.mobile);
  const device = event.device;
  const app = event.app;
  return compact([
    ...sampleTags(event),
    [mobile ? tr("页面地址") : tr("页面 URL"), event.pageUrl],
    [mobile ? tr("页面 / Screen") : tr("路由"), event.route],
    [tr("环境"), event.environment],
    [tr("版本"), event.release],
    ["Dist", event.dist],
    [tr("浏览器"), join(event.browser, event.browserVersion)],
    [tr("系统"), join(event.os, event.osVersion)],
    [tr("设备"), event.deviceType ? deviceLabel(event.deviceType) : undefined],
    [tr("机型"), formatDeviceModel(device)],
    [tr("屏幕分辨率"), device?.screen],
    [tr("网络类型"), device?.network_type],
    [tr("语言区域"), device?.locale],
    ["Android API", device?.api_level],
    [tr("应用包名"), app?.package_name],
    [tr("应用版本"), formatAppVersion(app)],
    [tr("构建类型"), app?.build_type],
    [
      tr("前后台状态"),
      app?.in_foreground === "true"
        ? tr("前台")
        : app?.in_foreground === "false"
          ? tr("后台")
          : undefined,
    ],
    [tr("国家 / 地区"), event.country ? countryLabel(event.country) : undefined],
    [tr("捕获机制"), event.errorMechanism],
    [tr("重复次数"), repeatLabel(event.repeatCount)],
    [tr("会话"), event.sessionId],
    [tr("匿名访客"), event.visitorId],
    [tr("事件 ID"), event.eventId],
    [tr("发生时间"), new Date(event.timestamp).toLocaleString(formatLocale)],
    [tr("接收时间"), new Date(event.receivedAt).toLocaleString(formatLocale)],
  ]);
}

function formatDeviceModel(device?: Record<string, string>): string | undefined {
  const manufacturer = device?.manufacturer?.trim();
  const model = device?.model?.trim();
  if (!manufacturer && !model) return undefined;
  if (!manufacturer) return model;
  if (!model) return manufacturer;
  if (model.toLowerCase().startsWith(manufacturer.toLowerCase())) return model;
  return `${manufacturer} ${model}`;
}

function formatAppVersion(app?: Record<string, string>): string | undefined {
  const name = app?.version_name?.trim();
  const code = app?.version_code?.trim();
  if (!name && !code) return undefined;
  if (name && code) return `${name} (${code})`;
  return name || code;
}

/**
 * Formats the time offset between a related event (such as an API request) and the error itself,
 * making cause-and-effect order obvious at a glance.
 */
export function formatRelativeOffset(targetIso: string, errorIso: string): string {
  const target = Date.parse(targetIso);
  const error = Date.parse(errorIso);
  if (!Number.isFinite(target) || !Number.isFinite(error)) return "";
  const diffMs = target - error;
  if (Math.abs(diffMs) < 500) return tr("报错同时");
  const prefix = diffMs < 0 ? tr("报错前") : tr("报错后");
  return `${prefix} ${formatDelta(Math.abs(diffMs))}`;
}

function formatDelta(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  const remSeconds = Math.round(seconds % 60);
  return remSeconds ? `${minutes}m ${remSeconds}s` : `${minutes}m`;
}

/**
 * How many occurrences an error event stands for, as shown next to it. The Browser SDK
 * folds repeats of one error into a summary event; a single occurrence shows nothing.
 */
export function repeatLabel(count: number | undefined): string | undefined {
  return count && count > 1 ? tr("重复 {0} 次", count.toLocaleString(formatLocale)) : undefined;
}

function compact(entries: [string, string | undefined][]) {
  return entries.filter((entry): entry is [string, string] => Boolean(entry[1]));
}

function join(first?: string, second?: string) {
  return [first, second].filter(Boolean).join(" ");
}
