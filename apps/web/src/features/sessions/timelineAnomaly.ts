import type { SessionTimelineEvent } from "@/lib/api/sessions";

export function isTimelineAnomaly(event: SessionTimelineEvent): boolean {
  switch (event.kind) {
    case "error":
      return true;
    case "api":
      return Boolean(event.apiFailure) || event.apiStatus === 0 || (event.apiStatus ?? 0) >= 400;
    case "resource":
      return event.resourceSuccess === false;
    case "web_vital":
      return event.metricRating === "poor";
    case "log":
      return event.logLevel === "fatal" || event.logLevel === "error";
    default:
      return false;
  }
}
