import { locale } from "@/i18n";
import { tr } from "@/i18n/realtime";
import type { RealtimeFeedItem } from "@/lib/api/realtime";

const regionNames =
  typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function"
    ? new Intl.DisplayNames([locale === "en" ? "en" : "zh-CN"], { type: "region" })
    : null;

export function formatCountryName(code: string): string {
  const normalized = code.trim().toUpperCase();
  if (!normalized || normalized === "ZZ") {
    return tr("未知地区");
  }
  try {
    return regionNames?.of(normalized) || normalized;
  } catch {
    return normalized;
  }
}

export function formatLocationTitle(country: string, city?: string): string {
  const countryLabel = formatCountryName(country);
  if (city && city.trim()) {
    return `${city.trim()}, ${countryLabel}`;
  }
  return countryLabel;
}

export function formatRelativeSeconds(iso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 1000));
  if (diffSec < 5) return tr("刚刚");
  if (diffSec < 60) return tr("{0} 秒前", diffSec);
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return tr("{0} 分钟前", mins);
  return tr("{0} 小时前", Math.floor(mins / 60));
}

export function countryCodeToFlag(code: string): string {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(normalized) || normalized === "ZZ") {
    return "🌐";
  }
  return String.fromCodePoint(
    normalized.charCodeAt(0) + 127397,
    normalized.charCodeAt(1) + 127397,
  );
}

export function formatCompactAge(iso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 1000));
  if (diffSec < 30) return locale === "en" ? "now" : tr("刚刚");
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h`;
}

export function realtimeSessionLinkSearch(timestamp: string, eventId?: string) {
  const anchor = Date.parse(timestamp);
  const base = Number.isFinite(anchor) ? anchor : Date.now();
  const halfWindow = 12 * 60 * 60 * 1000;
  return {
    from: new Date(base - halfWindow).toISOString(),
    to: new Date(base + halfWindow).toISOString(),
    ...(eventId ? { event: eventId } : {}),
  };
}

export function formatMinuteClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(locale === "en" ? "en-US" : "zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function describeFeedEvent(item: RealtimeFeedItem): {
  title: string;
  subtitle: string;
  badgeClass: string;
  typeLabel: string;
} {
  switch (item.eventType) {
    case "error":
      return {
        title: item.errorType || tr("错误事件"),
        subtitle: item.errorMessage || item.route || item.pageUrl || "-",
        badgeClass: "badge badge-soft badge-error badge-xs",
        typeLabel: tr("错误"),
      };
    case "custom":
      return {
        title: item.customName || tr("自定义事件"),
        subtitle: item.route || item.pageUrl || "-",
        badgeClass: "badge badge-soft badge-secondary badge-xs",
        typeLabel: tr("事件"),
      };
    case "api":
      return {
        title: `${item.apiMethod || "HTTP"} ${item.apiStatus || ""}`.trim(),
        subtitle: item.route || item.pageUrl || "-",
        badgeClass:
          item.apiStatus && item.apiStatus >= 400
            ? "badge badge-soft badge-warning badge-xs"
            : "badge badge-soft badge-info badge-xs",
        typeLabel: "API",
      };
    case "log":
      return {
        title: item.logLevel ? item.logLevel.toUpperCase() : tr("日志"),
        subtitle: item.logMessage || item.route || "-",
        badgeClass:
          item.logLevel === "error" || item.logLevel === "fatal"
            ? "badge badge-soft badge-error badge-xs"
            : "badge badge-soft badge-neutral badge-xs",
        typeLabel: tr("日志"),
      };
    default:
      return {
        title: item.route || item.pageUrl || "/",
        subtitle: item.referrer ? `${tr("来源")}: ${item.referrer}` : item.pageUrl || "-",
        badgeClass: "badge badge-soft badge-success badge-xs",
        typeLabel: tr("浏览"),
      };
  }
}
