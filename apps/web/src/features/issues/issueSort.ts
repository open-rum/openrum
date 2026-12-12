import { tr } from "@/i18n/issues";
import type { IssueFilters } from "@/lib/api/issues";

/** The list's orders, each with the line that says what it puts first. */
export const issueSorts: Array<{ value: IssueFilters["sort"]; label: string; hint: string }> = [
  { value: "last_seen", label: tr("最近发生"), hint: tr("最近一次发生的时间") },
  { value: "first_seen", label: tr("首次发生"), hint: tr("第一次发生的时间，新问题在前") },
  { value: "trend", label: tr("趋势"), hint: tr("时间范围后半段比前半段增加最多") },
  { value: "events", label: tr("事件数"), hint: tr("错误事件的数量") },
  { value: "users", label: tr("影响用户"), hint: tr("受影响的用户数") },
];
