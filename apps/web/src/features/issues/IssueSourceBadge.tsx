import { tr } from "@/i18n/issues";
import type { IssueDetailResponse } from "@/lib/api/issues";

export function IssueSourceBadge({
  source,
}: {
  source: IssueDetailResponse["issue"]["errorSource"];
}) {
  if (!source) return null;
  const mixed = source === "mixed";
  return (
    <span
      className="badge badge-sm issue-source-badge shrink-0"
      title={mixed ? tr("包含自定义和其他来源的错误") : tr("由业务代码主动上报")}
    >
      {mixed ? tr("含自定义") : tr("自定义")}
    </span>
  );
}
