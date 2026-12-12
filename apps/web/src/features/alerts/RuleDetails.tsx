import { tr } from "@/i18n/alerts";
import { formatLocale } from "@/i18n";
import type { ReactNode } from "react";
import { CopyIcon, PauseIcon, PencilIcon, PlayIcon, Trash2Icon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  StackedDrawer,
  StackedDrawerContent,
} from "@/components/ui/drawer";
import { useDrawerExit } from "@/components/ui/use-drawer-exit";
import type { AlertNotification, AlertRule, NotificationChannel } from "@/lib/api/alerts";
import { environmentLabel } from "@/lib/projects/environments";
import { conditionText, formatDuration, ruleStatusLabels } from "./alertRules";
import { notificationTargets, recentRuleNotifications } from "./alertPresentation";
import { DeliveryLog } from "./DeliveryLog";
import { EvaluationBars } from "./EvaluationBars";
import { StatusBadge } from "./StatusBadge";

export function RuleDetails({
  rule,
  channels,
  notifications,
  canManage,
  canEdit,
  toggling,
  toggleFailed,
  channelsAvailable,
  onClose,
  onEdit,
  onDuplicate,
  onToggle,
  onDelete,
  onHistory,
  children,
}: {
  rule: AlertRule;
  channels: NotificationChannel[];
  notifications: AlertNotification[];
  canManage: boolean;
  canEdit: boolean;
  toggling: boolean;
  toggleFailed: boolean;
  channelsAvailable: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onToggle: () => void;
  onDelete: () => void;
  onHistory: () => void;
  /** A drawer opened from the details, such as the editor, stacked on top of them. */
  children?: ReactNode;
}) {
  const { open, close } = useDrawerExit(onClose);
  const status = ruleStatusLabels[rule.lastStatus];
  const targets = notificationTargets(rule, channels, channelsAvailable);
  const history = recentRuleNotifications(notifications, rule.id);
  return (
    <StackedDrawer width={860} open={open} onOpenChange={(next) => !next && close()}>
      <StackedDrawerContent className="gap-4">
        <DrawerHeader className="pr-14">
          <DrawerTitle className="break-words">{rule.name}</DrawerTitle>
          <DrawerDescription>
            {tr("规则详情 · ")}
            {environmentLabel(rule.environment) || tr("全部环境")}
          </DrawerDescription>
        </DrawerHeader>
        <Button
          variant="ghost"
          size="icon-sm"
          className="absolute top-4 right-4"
          aria-label={tr("关闭规则详情")}
          onClick={close}
        >
          <XIcon />
        </Button>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 pb-6">
          <div className="card card-border bg-base-200">
            <div className="card-body gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <StatusBadge
                  tone={rule.enabled ? status.tone : "muted"}
                  label={rule.enabled ? status.label : tr("已停用")}
                />
                <span className="text-sm text-base-content/70">
                  {rule.lastEvaluatedAt
                    ? tr(
                        "最近评估：{0}",
                        new Date(rule.lastEvaluatedAt).toLocaleString(formatLocale),
                      )
                    : tr("等待首次评估")}
                </span>
              </div>
              <h2 className="text-lg font-semibold">{conditionText(rule)}</h2>
              <div>
                <h3 className="text-sm font-medium">{tr("最近 24 次评估")}</h3>
                <EvaluationBars statuses={rule.recentStatuses} />
              </div>
              <dl className="grid gap-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-base-content/70">{tr("通知去向")}</dt>
                  <dd className={`mt-1 ${targets.warning ? "text-warning" : ""}`}>
                    {targets.label}
                  </dd>
                </div>
                <div>
                  <dt className="text-base-content/70">{tr("重复通知间隔")}</dt>
                  <dd className="mt-1">{formatDuration(rule.cooldownMinutes)}</dd>
                </div>
              </dl>
              <p className="text-xs text-base-content/70">
                {tr(
                  "每分钟检查最近完成的固定统计窗口；此处是最近一次评估结果，不代表故障恢复状态。",
                )}
              </p>
            </div>
          </div>
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{tr("最近触发")}</h2>
              <Button variant="ghost" size="sm" onClick={onHistory}>
                {tr("查看该规则的记录")}
              </Button>
            </div>
            <DeliveryLog notifications={history.slice(0, 5)} rules={[rule]} compact />
            <p className="text-xs text-base-content/70">
              {tr("从项目最近 100 条触发记录中选取，最多展示 5 条。")}
            </p>
          </section>
          {toggleFailed ? (
            <div className="alert alert-soft alert-error" role="alert">
              {tr("规则状态更新失败，请重试。")}
            </div>
          ) : null}
        </div>
        <DrawerFooter className="grid shrink-0 grid-cols-6 border-t border-base-300 sm:flex sm:flex-row sm:flex-wrap sm:justify-end">
          <Button
            className={canManage ? "col-span-2" : "col-span-full"}
            variant="outline"
            onClick={close}
          >
            {tr("关闭")}
          </Button>
          {canManage ? (
            <>
              <Button
                className="col-span-2"
                variant="outline"
                disabled={toggling}
                onClick={onToggle}
              >
                {rule.enabled ? (
                  <PauseIcon data-icon="inline-start" />
                ) : (
                  <PlayIcon data-icon="inline-start" />
                )}
                {rule.enabled ? tr("停用") : tr("启用")}
              </Button>
              <Button
                className="col-span-2"
                variant="outline"
                disabled={!canEdit}
                onClick={onDuplicate}
              >
                <CopyIcon data-icon="inline-start" />
                {tr("复制")}
              </Button>
              <Button className="col-span-2" variant="destructive" onClick={onDelete}>
                <Trash2Icon data-icon="inline-start" />
                {tr("删除")}
              </Button>
              <Button className="col-span-4" disabled={!canEdit} onClick={onEdit}>
                <PencilIcon data-icon="inline-start" />
                {tr("编辑规则")}
              </Button>
            </>
          ) : null}
        </DrawerFooter>
      </StackedDrawerContent>
      {children}
    </StackedDrawer>
  );
}
