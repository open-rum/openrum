import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import { tr } from "@/i18n/alerts";
import { useState } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  LayoutTemplateIcon,
  CopyIcon,
  EllipsisIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { AlertNotification, AlertRule, NotificationChannel } from "@/lib/api/alerts";
import { environmentLabel } from "@/lib/projects/environments";
import { conditionText, deliveryStateLabels, formatDuration, ruleStatusLabels } from "./alertRules";
import {
  filterRules,
  formatRelativeTime,
  groupAlertRules,
  latestRuleNotification,
  notificationTargets,
  rankRules,
  ruleAttentions,
  type RuleFilter,
  type RuleGrouping,
} from "./alertPresentation";
import { StatusBadge } from "./StatusBadge";
import { EvaluationBars } from "./EvaluationBars";

const filterOptions: { value: RuleFilter; label: string }[] = [
  { value: "all", label: tr("全部") },
  { value: "breached", label: tr("超阈值") },
  { value: "attention", label: tr("需处理") },
  { value: "disabled", label: tr("已停用") },
];

const toneText = {
  ok: "text-success",
  danger: "text-error",
  warning: "text-warning",
  muted: "text-base-content/70",
} as const;

export function RulesTable({
  rules,
  channels,
  notifications = [],
  canManage,
  toggling,
  filter,
  onFilterChange,
  onCreate,
  onOpenTemplates,
  onInspect,
  onEdit,
  onDuplicate,
  onToggle,
  onDelete,
  channelsAvailable = true,
  canCreate = canManage,
}: {
  rules: AlertRule[];
  channels: NotificationChannel[];
  notifications?: AlertNotification[];
  canManage: boolean;
  toggling: boolean;
  filter: RuleFilter;
  onFilterChange: (filter: RuleFilter) => void;
  onCreate: () => void;
  onOpenTemplates: (trigger: HTMLElement, starterPack?: boolean) => void;
  onInspect: (rule: AlertRule) => void;
  onEdit: (rule: AlertRule) => void;
  onDuplicate: (rule: AlertRule) => void;
  onToggle: (rule: AlertRule) => void;
  onDelete: (rule: AlertRule) => void;
  channelsAvailable?: boolean;
  canCreate?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [grouping, setGrouping] = useState<RuleGrouping>("urgency");
  const [collapsed, setCollapsed] = useState(new Set<string>());
  if (!rules.length)
    return (
      <FirstRun
        canManage={canManage}
        canCreate={canCreate}
        channels={channels}
        channelsAvailable={channelsAvailable}
        onCreate={onCreate}
        onOpenTemplates={onOpenTemplates}
      />
    );
  const attention = ruleAttentions(rules, notifications, channels, channelsAvailable);
  const visible = rankRules(filterRules(rules, search, filter, attention), attention);
  const groups = groupAlertRules(visible, grouping);
  const enabledCount = rules.filter((rule) => rule.enabled).length;
  return (
    <div className="flex flex-col gap-4">
      <div
        className="flex flex-wrap items-center gap-3"
        role="search"
        aria-label={tr("筛选告警规则")}
      >
        <Input
          className="input-sm sm:w-56 sm:min-w-44 sm:max-w-xs sm:flex-1"
          aria-label={tr("搜索规则")}
          placeholder={tr("搜索规则名称或环境")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div className="join" role="group" aria-label={tr("按状态筛选")}>
          {filterOptions.map((option) => {
            const count = filterRules(rules, "", option.value, attention).length;
            const active = filter === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                disabled={!active && option.value !== "all" && count === 0}
                className={cn("btn btn-sm join-item", active && "btn-active")}
                onClick={() => onFilterChange(option.value)}
              >
                {option.label}
                <span className="text-base-content/70">{count}</span>
              </button>
            );
          })}
        </div>
        <span className="text-sm text-base-content/70" role="status">
          {tr(
            "{0} / {1} 条规则 · {2} 条已启用 · 每 30 秒更新",
            visible.length,
            rules.length,
            enabledCount,
          )}
        </span>
        <NativeSelect
          className="select-sm ml-auto w-auto"
          aria-label={tr("规则分组")}
          value={grouping}
          onChange={(event) => setGrouping(event.target.value as RuleGrouping)}
        >
          <option value="urgency">{tr("按紧急度")}</option>
          <option value="domain">{tr("按指标领域")}</option>
          <option value="environment">{tr("按环境")}</option>
        </NativeSelect>
      </div>
      <div className="card card-border overflow-hidden bg-base-100">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tr("规则与条件")}</TableHead>
              <TableHead>{tr("当前状态 · 最近 24 次评估")}</TableHead>
              <TableHead>{tr("最近触发")}</TableHead>
              <TableHead>{tr("通知去向")}</TableHead>
              <TableHead>{tr("启用")}</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">{tr("操作")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          {groups.map((group) => {
            const key = `${grouping}:${group.id}`;
            const expanded = !collapsed.has(key);
            return (
              <TableBody key={key}>
                {group.label ? (
                  <TableRow className="border-y border-base-300 bg-base-200/60 hover:bg-base-200/60">
                    <TableHead scope="rowgroup" colSpan={6} className="p-0">
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost h-auto min-h-10 w-full justify-start rounded-none px-4 py-2.5 text-left"
                        aria-expanded={expanded}
                        onClick={() =>
                          setCollapsed((current) => {
                            const next = new Set(current);
                            if (next.has(key)) next.delete(key);
                            else next.add(key);
                            return next;
                          })
                        }
                      >
                        <ChevronDownIcon aria-hidden className={cn(!expanded && "-rotate-90")} />
                        {group.label}
                        <span className="font-normal text-base-content/70">
                          {tr("{0} 条", group.rules.length)}
                        </span>
                      </button>
                    </TableHead>
                  </TableRow>
                ) : null}
                {expanded
                  ? group.rules.map((rule) => {
                      const status = ruleStatusLabels[rule.lastStatus];
                      const targets = notificationTargets(rule, channels, channelsAvailable);
                      const last = latestRuleNotification(notifications, rule.id);
                      const lastState = last ? lastTriggerState(last) : null;
                      return (
                        <TableRow
                          key={rule.id}
                          className="cursor-pointer hover:bg-base-200/50"
                          onClick={(event) => {
                            // Portaled menu clicks still bubble through the React row.
                            if (!event.currentTarget.contains(event.target as Node)) return;
                            if (
                              (event.target as HTMLElement).closest("button,a,input,[role=switch]")
                            )
                              return;
                            onInspect(rule);
                          }}
                        >
                          <TableCell className="min-w-64 max-w-96 whitespace-normal">
                            <button
                              type="button"
                              className="link link-hover text-left font-semibold break-words"
                              onClick={() => onInspect(rule)}
                            >
                              {rule.name}
                            </button>
                            <p className="mt-1 text-sm text-base-content/70">
                              {conditionText(rule)}
                            </p>
                            <p className="mt-1 text-xs text-base-content/70">
                              {environmentLabel(rule.environment) || tr("全部环境")}
                              {tr(" · 通知间隔")} {formatDuration(rule.cooldownMinutes)}
                            </p>
                          </TableCell>
                          <TableCell className="min-w-56">
                            <StatusBadge
                              tone={rule.enabled ? status.tone : "muted"}
                              label={rule.enabled ? status.label : tr("已停用")}
                            />
                            {rule.enabled ? (
                              <EvaluationBars statuses={rule.recentStatuses} />
                            ) : (
                              <p className="mt-2 text-xs text-base-content/70">{tr("不再评估")}</p>
                            )}
                          </TableCell>
                          <TableCell className="min-w-40 whitespace-normal">
                            {last && lastState ? (
                              <>
                                <p className="text-sm">{formatRelativeTime(last.occurredAt)}</p>
                                <p className={cn("mt-1 text-xs", toneText[lastState.tone])}>
                                  {lastState.label}
                                </p>
                              </>
                            ) : (
                              <span className="text-sm text-base-content/70">{tr("尚未触发")}</span>
                            )}
                          </TableCell>
                          <TableCell className="max-w-64 whitespace-normal">
                            <span
                              className={targets.warning ? "text-warning" : "text-base-content/70"}
                            >
                              {targets.label}
                            </span>
                            {targets.warning ? (
                              <p className="mt-1 text-xs text-base-content/70">
                                <Link to="/settings/org/channels" className="link">
                                  {tr("检查组织渠道配置")}
                                </Link>
                              </p>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <Switch
                              checked={rule.enabled}
                              disabled={!canManage || toggling}
                              onCheckedChange={() => onToggle(rule)}
                              aria-label={tr(
                                "{0}规则 {1}",
                                rule.enabled ? tr("停用") : tr("启用"),
                                rule.name,
                              )}
                            />
                          </TableCell>
                          <TableCell>
                            {canManage ? (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={tr("{0} 的操作", rule.name)}
                                  >
                                    <EllipsisIcon />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuItem
                                    disabled={!channelsAvailable}
                                    onSelect={() => onEdit(rule)}
                                  >
                                    <PencilIcon />
                                    {tr("编辑")}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={!channelsAvailable}
                                    onSelect={() => onDuplicate(rule)}
                                  >
                                    <CopyIcon />
                                    {tr("复制")}
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    variant="destructive"
                                    onSelect={() => onDelete(rule)}
                                  >
                                    <Trash2Icon />
                                    {tr("删除")}
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  : null}
              </TableBody>
            );
          })}
        </Table>
        {!visible.length ? (
          <div className="flex flex-col items-center gap-3 p-8">
            <p>{tr("没有符合条件的规则")}</p>
            <Button
              variant="outline"
              onClick={() => {
                setSearch("");
                onFilterChange("all");
              }}
            >
              {tr("清除筛选")}
            </Button>
          </div>
        ) : null}
      </div>
      <p className="text-xs text-base-content/70">
        {tr("状态来自最近一次固定窗口评估，不代表持续故障或恢复状态。规则每分钟检查一次。")}
      </p>
    </div>
  );
}

function lastTriggerState(item: AlertNotification) {
  const state = deliveryStateLabels[item.delivery];
  const failedChannel = item.deliveries.find((delivery) => delivery.status === "failed");
  const failing = item.delivery === "failed" || item.delivery === "partial";
  return {
    tone: state.tone,
    label: failing && failedChannel ? tr("{0} 发送失败", failedChannel.channelName) : state.label,
  };
}

function FirstRun({
  canManage,
  canCreate,
  channels,
  channelsAvailable,
  onCreate,
  onOpenTemplates,
}: {
  canManage: boolean;
  canCreate: boolean;
  channels: NotificationChannel[];
  channelsAvailable: boolean;
  onCreate: () => void;
  onOpenTemplates: (trigger: HTMLElement, starterPack?: boolean) => void;
}) {
  const channelCount = channels.filter((channel) => channel.enabled).length;
  const done = channelsAvailable && channelCount > 0 ? 1 : 0;
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <section aria-labelledby="alert-templates-title" className="card card-border bg-base-100">
        <div className="card-body gap-4">
          <h2 id="alert-templates-title" className="card-title">
            {tr("创建第一条告警规则")}
          </h2>
          <p className="text-sm text-base-content/70">
            {canManage
              ? tr("可为错误、API、页面性能和静态资源套用推荐基线，也可按项目需要配置监控条件。")
              : tr("这个项目还没有告警规则。由具有告警管理权限的组织成员创建。")}
          </p>
          {canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                disabled={!canCreate}
                onClick={(event) => onOpenTemplates(event.currentTarget)}
              >
                <LayoutTemplateIcon data-icon="inline-start" />
                {tr("浏览告警模板")}
              </Button>
              <Button
                variant="outline"
                disabled={!canCreate}
                onClick={(event) => onOpenTemplates(event.currentTarget, true)}
              >
                {tr("套用推荐基线")}
              </Button>
              <Button variant="ghost" disabled={!canCreate} onClick={onCreate}>
                {tr("从空白规则开始")}
              </Button>
            </div>
          ) : null}
        </div>
      </section>
      <section aria-labelledby="alert-steps-title" className="card card-border bg-base-100">
        <div className="card-body gap-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="alert-steps-title" className="card-title text-base">
              {tr("开始前的 3 步")}
            </h2>
            <span className="text-sm text-base-content/70">
              {tr("已完成")} {done} / 3
            </span>
          </div>
          <progress
            className="progress progress-primary"
            value={done}
            max={3}
            aria-label={tr("完成进度")}
          />
          <ol className="flex flex-col gap-5" aria-label={tr("配置步骤")}>
            <Step
              state={done ? "done" : "todo"}
              index={1}
              title={tr("连接通知渠道")}
              badge={
                !channelsAvailable ? null : done ? (
                  <span className="badge badge-sm badge-soft badge-success">
                    {tr("已连接 ")}
                    {channelCount}
                    {tr(" 个")}
                  </span>
                ) : (
                  <span className="badge badge-sm badge-soft badge-warning">{tr("未配置")}</span>
                )
              }
            >
              <p className="text-sm text-base-content/70">
                {tr("支持飞书和 Webhook。可以先跳过，触发时只会记录在控制台。")}
              </p>
              {!done ? (
                <Button asChild variant="outline" size="sm" className="self-start">
                  <Link to="/settings/org/channels">{tr("去配置渠道")}</Link>
                </Button>
              ) : null}
            </Step>
            <Step state="current" index={2} title={tr("创建第一条规则")}>
              <p className="text-sm text-base-content/70">
                {tr("选择模板或配置监控条件，保存后开始评估。")}
              </p>
            </Step>
            <Step state="todo" index={3} title={tr("确认送达")}>
              <p className="text-sm text-base-content/70">
                {tr("规则触发后，在「触发记录」查看每个渠道的结果并进入诊断。")}
              </p>
            </Step>
          </ol>
        </div>
      </section>
    </div>
  );
}

function Step({
  state,
  index,
  title,
  badge,
  children,
}: {
  state: "done" | "current" | "todo";
  index: number;
  title: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden="true"
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold",
          state === "done" && "bg-success text-success-content",
          state === "current" && "border-2 border-primary",
          state === "todo" && "border border-base-300 text-base-content/70",
        )}
      >
        {state === "done" ? <CheckIcon className="size-3.5" /> : index}
      </span>
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="font-semibold">{title}</strong>
          {badge}
        </div>
        {children}
      </div>
    </li>
  );
}
