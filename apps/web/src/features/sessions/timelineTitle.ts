import { tr } from "@/i18n/sessions";
import type { SessionTimelineEvent } from "@/lib/api/sessions";

// Only replace fallback titles produced by internal/query/events.go. A real
// route, error type or custom event may itself have exactly the same text.
export function localizeTimelineEvent(event: SessionTimelineEvent): SessionTimelineEvent {
  let title = event.title;
  switch (event.kind) {
    case "click":
      if (title === "元素点击") title = tr("元素点击");
      break;
    case "page_view":
    case "navigation":
      if (
        !event.route &&
        !event.pageUrl &&
        title === (event.kind === "navigation" ? "页面导航" : "页面访问")
      )
        title = event.kind === "navigation" ? tr("页面导航") : tr("页面访问");
      break;
    case "error":
      if (!event.errorType && title === "前端错误") title = tr("前端错误");
      break;
    case "web_vital":
      if (!event.metricName && title === "性能指标") title = tr("性能指标");
      break;
    case "resource":
      if (!event.resourceUrl && title === "静态资源") title = tr("静态资源");
  }
  return title === event.title ? event : { ...event, title };
}
