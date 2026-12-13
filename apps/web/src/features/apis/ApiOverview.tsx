import { tr } from "@/i18n/network";
import { formatLocale } from "@/i18n";
import { MinusIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  apiFailureRate,
  formatAPIFailureRate,
  formatAPIDuration,
  sampledNote,
  type APISummary,
  type APITrendPoint,
} from "@/lib/api/apis";
import { ApiCharts } from "./ApiCharts";
import type { ApiTrendRange } from "./plotData";

/** Whether a rising value should read as a regression or as neutral growth. */
type Direction = "inverse" | "neutral";

export function ApiOverview({
  summary,
  previous,
  trend,
  range,
}: {
  summary: APISummary;
  previous?: APISummary;
  trend: readonly APITrendPoint[];
  range: ApiTrendRange;
}) {
  const failureRate = apiFailureRate(summary);
  const previousFailureRate = previous ? apiFailureRate(previous) : undefined;
  return (
    <section className="api-overview api-health" aria-label={tr("API 健康概览")}>
      <div className="api-summary-grid">
        <SummaryCard
          label={tr("请求量")}
          value={Math.round(summary.estimated).toLocaleString(formatLocale)}
          note={
            summary.requests ? (sampledNote(summary) ?? tr("按全部请求计数")) : tr("暂无请求样本")
          }
          change={relativeChange(summary.estimated, previous?.estimated)}
          direction="neutral"
        />
        <SummaryCard
          label={tr("失败率")}
          value={formatAPIFailureRate(summary)}
          note={
            failureRate === null
              ? tr("暂无请求样本，无法计算失败率")
              : tr(
                  "5xx 与网络错误 · 不含 {0} 次 4xx",
                  summary.clientErrors.toLocaleString(formatLocale),
                )
          }
          change={pointChange(failureRate, previousFailureRate)}
          direction="inverse"
        />
        <SummaryCard
          label={tr("P95 延迟")}
          value={formatAPIDuration(summary.p95)}
          note={`P50 ${formatAPIDuration(summary.p50)} · P75 ${formatAPIDuration(summary.p75)}`}
          change={
            summary.requests > 0 && previous && previous.requests > 0
              ? relativeChange(summary.p95, previous.p95)
              : undefined
          }
          direction="inverse"
        />
        <SummaryCard
          label={tr("失败请求")}
          value={summary.failures.toLocaleString(formatLocale)}
          note={tr(
            "{0} 次 5xx · {1} 次网络错误",
            summary.serverErrors.toLocaleString(formatLocale),
            summary.networkErrors.toLocaleString(formatLocale),
          )}
          change={relativeChange(summary.failures, previous?.failures)}
          direction="inverse"
        />
      </div>
      {summary.requests > 0 ? (
        <ApiCharts trend={trend} range={range} scope={tr("全部 endpoint")} />
      ) : null}
    </section>
  );
}

type Change = { text: string; sign: -1 | 0 | 1 } | undefined;

function SummaryCard({
  label,
  value,
  note,
  change,
  direction,
}: {
  label: string;
  value: string;
  note: string;
  change: Change;
  direction: Direction;
}) {
  return (
    <Card className="api-summary-card" size="sm">
      <CardHeader>
        <CardTitle>{label}</CardTitle>
        {change ? <ChangeBadge change={change} direction={direction} /> : null}
      </CardHeader>
      <CardContent>
        <strong>{value}</strong>
        <span className="text-pretty">{note}</span>
      </CardContent>
    </Card>
  );
}

function ChangeBadge({ change, direction }: { change: NonNullable<Change>; direction: Direction }) {
  const Icon = change.sign > 0 ? TrendingUpIcon : change.sign < 0 ? TrendingDownIcon : MinusIcon;
  const tone =
    change.sign === 0 || direction === "neutral"
      ? "flat"
      : change.sign > 0
        ? "regression"
        : "improvement";
  return (
    <span className="api-summary-change" data-tone={tone} title={tr("对比上一个等长周期")}>
      <Icon />
      {change.text}
    </span>
  );
}

function relativeChange(current: number | null, previous: number | null | undefined): Change {
  if (current === null || previous === null || previous === undefined || previous === 0) {
    return undefined;
  }
  const ratio = Number((((current - previous) / previous) * 100).toFixed(1));
  return { text: `${ratio > 0 ? "+" : ""}${ratio.toFixed(1)}%`, sign: sign(ratio) };
}

function pointChange(current: number | null, previous: number | null | undefined): Change {
  if (current === null || previous === null || previous === undefined) return undefined;
  const difference = Number((current - previous).toFixed(2));
  return {
    text: `${difference > 0 ? "+" : ""}${difference.toFixed(2)}pp`,
    sign: sign(difference),
  };
}

function sign(value: number): -1 | 0 | 1 {
  if (value === 0) return 0;
  return value > 0 ? 1 : -1;
}
