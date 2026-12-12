import { tr } from "@/i18n/sessions";
import { formatLocale } from "@/i18n";
import {
  AlertCircleIcon,
  ArrowRightIcon,
  BracesIcon,
  FileCode2Icon,
  FileTextIcon,
  GaugeIcon,
  MousePointerClickIcon,
  ScrollTextIcon,
  ServerIcon,
} from "lucide-react";
import { ratingBadge, ratingLabel, type PerformanceRating } from "@/features/performance/score";
import { resourceURLParts, formatResourceBytes } from "@/lib/api/resources";
import type { SessionTimelineEvent, SessionEventKind } from "@/lib/api/sessions";
import { resourceTitle } from "./resourceEvent";

export function splitApiUrl(raw: string): { path: string; host?: string } {
  try {
    const parsed = new URL(raw);
    return { path: `${parsed.pathname}${parsed.search}`, host: parsed.host };
  } catch {
    return { path: raw };
  }
}

export function formatGap(milliseconds: number) {
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return tr("{0} 秒", seconds);
  const minutes = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem ? tr("{0} 分 {1} 秒", minutes, rem) : tr("{0} 分钟", minutes);
}

export function eventTone(
  event: SessionTimelineEvent,
): "error" | "warning" | "info" | "primary" | "secondary" | "neutral" {
  if (event.kind === "error") return "error";
  if (event.kind === "resource") return event.resourceSuccess === false ? "error" : "neutral";
  if (event.kind === "api") {
    if (event.apiFailure || (event.apiStatus ?? 0) >= 500) return "error";
    if ((event.apiStatus ?? 0) >= 400) return "warning";
    return "neutral";
  }
  if (event.kind === "log") {
    if (event.logLevel === "error" || event.logLevel === "fatal") return "error";
    if (event.logLevel === "warn" || event.logLevel === "warning") return "warning";
    return "neutral";
  }
  if (event.kind === "web_vital") {
    if (event.metricRating === "poor") return "error";
    if (event.metricRating === "needs-improvement") return "warning";
    return "neutral";
  }
  if (event.kind === "page_view" || event.kind === "navigation") return "info";
  if (event.kind === "click") return "primary";
  if (event.kind === "custom") return "secondary";
  return "neutral";
}

export function eventStatusBadge(
  event: SessionTimelineEvent,
): { label: string; className: string } | undefined {
  if (event.kind === "error") {
    return {
      label: event.handled === false ? tr("未捕获错误") : tr("错误"),
      className: "badge-error",
    };
  }
  if (event.kind === "resource") {
    if (event.resourceSuccess === false) {
      return {
        label: event.resourceStatus ? String(event.resourceStatus) : tr("加载失败"),
        className: "badge-error",
      };
    }
    if (event.resourceCacheHit) return { label: tr("缓存"), className: "badge-ghost" };
    return undefined;
  }
  if (event.kind === "api") {
    if (event.apiFailure) return { label: event.apiFailure, className: "badge-error" };
    if (event.apiStatus && event.apiStatus >= 500) {
      return { label: String(event.apiStatus), className: "badge-error" };
    }
    if (event.apiStatus && event.apiStatus >= 400) {
      return { label: String(event.apiStatus), className: "badge-warning" };
    }
    if (event.apiStatus && event.apiStatus >= 200) {
      return { label: String(event.apiStatus), className: "badge-success" };
    }
  }
  if (event.kind === "log") {
    if (event.logLevel === "error" || event.logLevel === "fatal") {
      return { label: event.logLevel.toUpperCase(), className: "badge-error" };
    }
    if (event.logLevel === "warn" || event.logLevel === "warning") {
      return { label: "WARN", className: "badge-warning" };
    }
  }
  if (event.kind === "web_vital" && event.metricRating) {
    const rating = event.metricRating as PerformanceRating;
    if (rating === "good" || rating === "needs-improvement" || rating === "poor") {
      return { label: ratingLabel(rating), className: ratingBadge[rating] };
    }
  }
  return undefined;
}

export const eventIcons = {
  error: AlertCircleIcon,
  api: ServerIcon,
  resource: FileCode2Icon,
  click: MousePointerClickIcon,
  custom: BracesIcon,
  web_vital: GaugeIcon,
  log: ScrollTextIcon,
  navigation: ArrowRightIcon,
  page_view: FileTextIcon,
  other: BracesIcon,
} as const;

export function eventKindLabel(kind: SessionEventKind) {
  return (
    {
      page_view: tr("页面访问"),
      navigation: tr("页面导航"),
      click: tr("点击"),
      custom: tr("自定义事件"),
      error: tr("错误"),
      api: "API",
      log: tr("日志"),
      web_vital: tr("性能"),
      resource: tr("静态资源"),
    } as const
  )[kind];
}

export function eventLabel(event: SessionTimelineEvent) {
  if (event.kind === "click") {
    const target = event.attributes.name || event.attributes.role || event.attributes.element;
    return target ? tr("点击「{0}」", target) : event.title || eventKindLabel(event.kind);
  }
  if (event.kind === "resource") return resourceTitle(event);
  if (event.kind === "api")
    return `${event.apiMethod || tr("请求")} ${event.apiUrl || event.title}`;
  if (event.kind === "log")
    return `${event.logLevel?.toUpperCase() || "LOG"} · ${event.logMessage || event.title}`;
  if (event.kind === "web_vital")
    return `${event.metricName || event.title} ${formatMetric(event)}`;
  return event.title || eventKindLabel(event.kind);
}

export function eventDescription(event: SessionTimelineEvent, groupRoute: string) {
  if (event.kind === "error") return event.errorMessage || tr("前端错误");
  if (event.kind === "resource") {
    const parts = resourceURLParts(event.resourceUrl || event.title);
    const size = event.resourceCacheHit
      ? tr("缓存命中")
      : event.transferSize
        ? formatResourceBytes(event.transferSize)
        : "";
    return [parts.host, size].filter(Boolean).join(" · ");
  }
  if (event.kind === "api" || event.kind === "web_vital") return "";
  if (event.kind === "click") {
    return event.attributes.selector || "";
  }
  if (event.kind === "page_view" || event.kind === "navigation") {
    const parts = [event.pageTitle, event.navigationType].filter(Boolean);
    return parts.join(" · ");
  }
  if (event.kind === "custom") {
    const summary = Object.entries(event.attributes)
      .filter(([key]) => !key.startsWith("tag.devdata."))
      .slice(0, 2)
      .map(([key, value]) => `${key}=${value}`)
      .join(" · ");
    if (summary) return summary;
  }
  const route = event.route || event.pageUrl || "";
  return route && route !== groupRoute ? route : "";
}

export function formatMetric(event: SessionTimelineEvent) {
  const value = event.metricValue ?? 0;
  return event.metricName === "CLS" ? value.toFixed(3) : `${Math.round(value)} ms`;
}

export function relativeTime(start: string, value: string) {
  // Embedded issue timelines measure both sides of the selected error.
  const delta = Date.parse(value) - Date.parse(start);
  if (!Number.isFinite(delta)) return "";
  const milliseconds = Math.abs(delta);
  const minutes = Math.floor(milliseconds / 60_000);
  const seconds = Math.floor((milliseconds % 60_000) / 1_000);
  return `${delta < 0 ? "−" : "+"}${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatDateTime(value: string) {
  return new Date(value).toLocaleString(formatLocale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
