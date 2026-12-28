import { tr } from "@/i18n/sessions";
import { performanceRating } from "@/features/performance/score";
import { Badge } from "@/components/ui/badge";
import type { SessionSummary } from "@/lib/api/sessions";

const SLOW_API_THRESHOLD_MS = 1000;

export function SessionSignals({
  session,
}: {
  session: Pick<SessionSummary, "errors" | "apiFailures"> & {
    slowestApiMs?: number;
    lcp?: number;
    inp?: number;
    cls?: number;
    poorVitals?: number;
    hasReplay?: boolean;
  };
}) {
  const hasSlowApi = (session.slowestApiMs ?? 0) >= SLOW_API_THRESHOLD_MS;
  const poor =
    (session.poorVitals ?? 0) > 0 ||
    performanceRating(session.lcp ?? null, "LCP") === "poor" ||
    performanceRating(session.inp ?? null, "INP") === "poor" ||
    performanceRating(session.cls ?? null, "CLS") === "poor";
  const hasReplay = Boolean(session.hasReplay);
  const hasAnomaly = poor || session.errors > 0 || session.apiFailures > 0 || hasSlowApi;

  if (!hasAnomaly && !hasReplay) {
    return (
      <span className="session-no-signals text-base-content/40" aria-label={tr("无异常")}>
        —
      </span>
    );
  }

  return (
    <div className="session-signals">
      {hasReplay ? <Badge variant="secondary">{tr("含回放")}</Badge> : null}
      {session.errors > 0 ? (
        <Badge variant="destructive">
          {session.errors === 1 ? tr("1 个错误") : session.errors + tr(" 错误")}
        </Badge>
      ) : null}
      {session.apiFailures > 0 ? (
        <Badge variant="warning">
          {session.apiFailures === 1 ? tr("1 次 API 失败") : session.apiFailures + tr(" API 失败")}
        </Badge>
      ) : null}
      {hasSlowApi ? (
        <Badge variant="warning">
          {tr("慢请求")} {formatSlowApi(session.slowestApiMs!)}
        </Badge>
      ) : null}
      {poor && <Badge variant="brand">{tr("体验较差")}</Badge>}
    </div>
  );
}

function formatSlowApi(milliseconds: number) {
  return milliseconds >= 1000
    ? `${(milliseconds / 1000).toFixed(1)}s`
    : `${Math.round(milliseconds)}ms`;
}
