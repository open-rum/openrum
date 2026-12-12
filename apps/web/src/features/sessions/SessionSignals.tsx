import { tr } from "@/i18n/sessions";
import { Badge } from "@/components/ui/badge";
import type { SessionSummary } from "@/lib/api/sessions";

const SLOW_API_THRESHOLD_MS = 1000;

export function SessionSignals({
  session,
}: {
  session: Pick<SessionSummary, "errors" | "apiFailures"> & {
    slowestApiMs?: number;
    lcp?: number;
  };
}) {
  const hasSlowApi = (session.slowestApiMs ?? 0) >= SLOW_API_THRESHOLD_MS;
  const hasAnomaly = session.errors > 0 || session.apiFailures > 0 || hasSlowApi;

  if (!hasAnomaly) {
    return <span className="text-sm text-base-content/50">{tr("无异常")}</span>;
  }

  return (
    <div className="session-signals">
      {session.errors > 0 ? (
        <Badge variant="destructive">
          {session.errors}
          {tr(" 错误")}
        </Badge>
      ) : null}
      {session.apiFailures > 0 ? (
        <Badge variant="warning">
          {session.apiFailures}
          {tr(" API 失败")}
        </Badge>
      ) : null}
      {hasSlowApi ? (
        <Badge variant="warning">
          {tr("慢请求")} {formatSlowApi(session.slowestApiMs!)}
        </Badge>
      ) : null}
    </div>
  );
}

function formatSlowApi(milliseconds: number) {
  return milliseconds >= 1000
    ? `${(milliseconds / 1000).toFixed(1)}s`
    : `${Math.round(milliseconds)}ms`;
}
