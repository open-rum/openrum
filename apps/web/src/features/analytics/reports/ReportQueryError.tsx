import { HTTPError } from "@/lib/auth/session";
import { zh } from "./reportLabels";

type Props = {
  error: unknown;
  retry?: () => void;
  scope?: "fields" | "catalog" | "trend" | "report";
  days?: number;
  shorten?: (preset: "24h" | "1h") => void;
};

function errorMessage(code: string, scope: Props["scope"] = "report") {
  if (code === "QUERY_BUSY")
    return zh ? "当前查询较多，请稍后重试" : "Too many queries. Try again shortly.";
  if (code === "QUERY_TOO_EXPENSIVE") {
    if (scope === "catalog")
      return zh
        ? "事件列表查询超限，请从事件详情进入分析"
        : "Event list query limit reached. Open analysis from an event.";
    if (scope === "fields")
      return zh
        ? "字段查询超限，请缩短时间范围"
        : "Field query limit reached. Select a shorter range.";
    return zh
      ? "查询超限，请缩短时间范围或减少分组"
      : "Query limit reached. Select a shorter range or fewer groups.";
  }
  const name = {
    report: zh ? "报表" : "Report",
    trend: zh ? "分组趋势" : "Group trend",
    fields: zh ? "可选字段" : "Field list",
    catalog: zh ? "事件列表" : "Event list",
  }[scope];
  return zh ? name + "加载失败" : name + " unavailable";
}

export function ReportQueryError({ error, retry, scope = "report", days = 0, shorten }: Props) {
  const code = error instanceof HTTPError ? error.code : "";
  const limited = code === "QUERY_TOO_EXPENSIVE";
  const message = errorMessage(code, scope);
  const preset = days > 1 ? "24h" : days > 1 / 24 ? "1h" : undefined;
  // A pinned card is already a link to the full report.
  if (!retry) return <span className="block text-sm font-normal">{message}</span>;
  return (
    <div role="status" className="alert alert-warning flex flex-wrap gap-2 text-sm">
      <span className="flex-auto">{message}</span>
      {limited && preset && shorten ? (
        <button type="button" className="btn btn-sm" onClick={() => shorten(preset)}>
          {preset === "24h"
            ? zh
              ? "切换到最近 24 小时"
              : "Switch to last 24 hours"
            : zh
              ? "切换到最近 1 小时"
              : "Switch to last hour"}
        </button>
      ) : (
        <button type="button" className="btn btn-sm" onClick={retry}>
          {zh ? "重试" : "Retry"}
        </button>
      )}
    </div>
  );
}
