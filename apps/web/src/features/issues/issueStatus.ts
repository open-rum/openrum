import { tr } from "@/i18n/issues";
import type { IssueStatus } from "@/lib/api/issues";

export const issueStatusLabel: Record<IssueStatus, string> = {
  unresolved: tr("待处理"),
  regressed: tr("已回归"),
  resolved: tr("已解决"),
  ignored: tr("已忽略"),
};
