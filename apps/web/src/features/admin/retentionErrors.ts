import { tr } from "@/i18n/admin";
import { HTTPError } from "@/lib/auth/session";

const retentionErrorMessages: Record<string, string> = {
  NO_RETENTION_CHANGES: tr("现有历史数据已符合当前保留策略，无需调整。"),
  RETENTION_PREVIEW_EXPIRED: tr("当前概览已过期或已使用，请重新生成历史影响概览。"),
  RETENTION_POLICY_CHANGED: tr("保留策略已发生变化，请刷新后重新生成概览。"),
};

/** The Chinese message for a retention preview or job error, or null for any other error. */
export function retentionErrorMessage(error: Error): string | null {
  if (error instanceof HTTPError) return retentionErrorMessages[error.code] ?? null;
  return null;
}
