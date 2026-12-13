import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import { tr } from "@/i18n/alerts";
import { useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  LayoutTemplateIcon,
  ListChecksIcon,
  LoaderCircleIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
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
import type { AlertRule, NotificationChannel } from "@/lib/api/alerts";
import { HTTPError } from "@/lib/auth/session";
import { projectEnvironments } from "@/lib/projects/environments";
import { cn } from "@/lib/utils";
import {
  alertDomains,
  comparatorLabels,
  defaultRuleChannelIds,
  formatDuration,
  formatMetricValue,
  maxRuleChannels,
  metricDefinitions,
  noChannelReminder,
  ruleScopeKey,
  ruleTemplates,
  uniqueRuleName,
  type RuleTemplate,
} from "./alertRules";
import { createAlertFromTemplate } from "./templateApplication";

const templateEnvironment = "__template__";

export default function TemplateGallery({
  projectId,
  defaultEnvironment,
  channels,
  rules,
  starterPack = false,
  focusTarget,
  focusFallback,
  closeOnSelect = false,
  onClose,
  onSelect,
  onBatchSettled,
  children,
}: {
  projectId: string;
  defaultEnvironment: string;
  channels: NotificationChannel[];
  rules: AlertRule[];
  starterPack?: boolean;
  focusTarget: HTMLElement;
  focusFallback?: () => void;
  /** Close after a pick; otherwise the gallery stays open beneath what the pick opens. */
  closeOnSelect?: boolean;
  onClose: () => void;
  onSelect: (template: RuleTemplate) => void;
  onBatchSettled?: (created: AlertRule[]) => void;
  /** A drawer opened from the gallery, stacked on top of it. */
  children?: ReactNode;
}) {
  const { open, close } = useDrawerExit(onClose);
  const [templates] = useState(() => ruleTemplates(defaultEnvironment));
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [search, setSearch] = useState("");
  const [batchMode, setBatchMode] = useState(starterPack);
  const [environmentOverride, setEnvironmentOverride] = useState<string | null>(null);
  const [channelIds, setChannelIds] = useState(() => defaultRuleChannelIds(channels));
  const [selected, setSelected] = useState(
    () =>
      new Set(
        starterPack ? templates.filter((item) => item.recommended).map((item) => item.id) : [],
      ),
  );
  const [completed, setCompleted] = useState(new Set<string>());
  const [failures, setFailures] = useState<
    { id: string; name: string; message: string; retryable: boolean }[]
  >([]);
  const enabledChannels = channels.filter((channel) => channel.enabled);
  const activeChannelIds = channelIds.filter((id) =>
    enabledChannels.some((channel) => channel.id === id),
  );
  const existingScopes = new Set(rules.map(ruleScopeKey));
  const needle = search.trim().toLocaleLowerCase();
  const visible = needle
    ? templates.filter((template) => {
        const definition = metricDefinitions[template.rule.metric];
        const domain = alertDomains.find((item) => item.id === definition.domain)?.label;
        return `${template.rule.name} ${template.scene} ${template.description} ${definition.label} ${domain}`
          .toLocaleLowerCase()
          .includes(needle);
      })
    : templates;
  // Every domain is laid out in one scrolling list; a search hides only the empty groups.
  const groups = alertDomains
    .map((domain) => ({
      ...domain,
      templates: visible.filter(
        (template) => metricDefinitions[template.rule.metric].domain === domain.id,
      ),
    }))
    .filter((group) => group.templates.length);
  const recommendedIds = templates.filter((item) => item.recommended).map((item) => item.id);

  const batch = useMutation({
    mutationFn: async () => {
      const names = new Set(rules.map((rule) => rule.name));
      const created: { id: string; rule: AlertRule }[] = [];
      const failed: typeof failures = [];
      // Reserve each generated name within the batch, even if an earlier response is lost.
      for (const { id, rule } of templates.filter((template) => selected.has(template.id))) {
        const name = uniqueRuleName(rule.name, names);
        names.add(name);
        try {
          const saved = await createAlertFromTemplate(
            projectId,
            {
              ...rule,
              name,
              environment: environmentOverride ?? rule.environment,
              channelIds: activeChannelIds,
            },
            rule.name,
          );
          names.add(saved.name);
          created.push({ id, rule: saved });
        } catch (error) {
          const message =
            error instanceof HTTPError && error.status === 409
              ? tr("名称冲突，请重试。")
              : error instanceof HTTPError && error.status < 500
                ? tr("创建失败，请检查规则权限或渠道配置。")
                : tr("创建结果待确认，请在规则列表核对后重试。");
          failed.push({
            id,
            name,
            message,
            retryable: error instanceof HTTPError && error.status < 500,
          });
        }
      }
      return { created, failed };
    },
    onSuccess: ({ created, failed }) => {
      onBatchSettled?.(created.map((item) => item.rule));
      if (!failed.length) {
        toast.success(tr("已创建 {0} 条告警规则。", created.length));
        close();
        return;
      }
      setCompleted((current) => new Set([...current, ...created.map((item) => item.id)]));
      // Results without confirmation require explicit reselection after checking the rule list.
      setSelected(new Set(failed.filter((item) => item.retryable).map((item) => item.id)));
      setFailures(failed);
      const message = tr(
        "已创建 {0} 条规则，{1} 条未能确认创建成功。",
        created.length,
        failed.length,
      );
      if (created.length) toast.warning(message);
      else toast.error(message);
    },
  });

  function selectTemplate(id: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function selectRecommended() {
    setSelected(
      (current) =>
        new Set([
          ...current,
          ...recommendedIds.filter(
            (id) =>
              !completed.has(id) &&
              !failures.some((failure) => failure.id === id && !failure.retryable),
          ),
        ]),
    );
  }

  function toggleGroup(id: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function renderTemplate(template: RuleTemplate) {
    const { id, rule } = template;
    const similar = existingScopes.has(
      ruleScopeKey(
        batchMode ? { ...rule, environment: environmentOverride ?? rule.environment } : rule,
      ),
    );
    const applied = completed.has(id);
    const card = <TemplateCard template={template} similar={similar} applied={applied} />;
    const cardClass = "card card-sm card-border bg-base-100 text-left transition-colors";
    return batchMode ? (
      <label
        key={id}
        className={`${cardClass} has-checked:border-primary has-checked:bg-primary/5`}
      >
        <div className="card-body flex-row items-start gap-3">
          <input
            type="checkbox"
            className="checkbox checkbox-sm checkbox-primary mt-0.5"
            aria-label={rule.name}
            checked={selected.has(id) || applied}
            disabled={batch.isPending || applied}
            onChange={(event) => selectTemplate(id, event.target.checked)}
          />
          {card}
        </div>
      </label>
    ) : (
      <button
        key={id}
        type="button"
        className={`${cardClass} group cursor-pointer hover:border-base-content/40 focus-visible:outline-2 focus-visible:outline-primary`}
        onClick={() => {
          onSelect(template);
          if (closeOnSelect) close();
        }}
      >
        <span className="card-body w-full flex-row items-start gap-3">
          {card}
          <ArrowRightIcon className="mt-0.5 size-4 shrink-0 text-base-content/70" aria-hidden />
        </span>
      </button>
    );
  }

  return (
    <StackedDrawer
      width={880}
      open={open}
      onOpenChange={(next) => !next && !batch.isPending && close()}
    >
      <StackedDrawerContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (focusTarget.isConnected) focusTarget.focus();
          else focusFallback?.();
        }}
      >
        <DrawerHeader className="shrink-0 gap-3 border-b border-base-300 px-4 pt-4 pb-3 sm:px-6">
          <div className="pr-10">
            <DrawerTitle>{tr("告警模板")}</DrawerTitle>
            <DrawerDescription>
              {onBatchSettled
                ? tr("选择一个模板编辑，或为多个模板统一配置环境和通知渠道。")
                : tr("选择模板，将监控条件填入当前草稿。")}
            </DrawerDescription>
          </div>
          <Button
            className="absolute top-3 right-3"
            variant="ghost"
            size="icon-sm"
            aria-label={tr("关闭")}
            disabled={batch.isPending}
            onClick={close}
          >
            <XIcon />
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="input-sm sm:w-auto sm:max-w-xs sm:flex-1"
              leading={<SearchIcon size={16} aria-hidden />}
              type="search"
              aria-label={tr("搜索告警模板")}
              placeholder={tr("搜索模板、指标或场景")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {onBatchSettled ? (
              <div className="ml-auto flex items-center gap-2">
                {batchMode ? null : (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setBatchMode(true);
                      selectRecommended();
                    }}
                  >
                    <ListChecksIcon data-icon="inline-start" />
                    {tr("推荐基线（")}
                    {recommendedIds.length}
                    {tr("）")}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={batch.isPending}
                  onClick={() => setBatchMode(!batchMode)}
                >
                  <LayoutTemplateIcon data-icon="inline-start" />
                  {batchMode ? tr("返回单条选择") : tr("批量套用")}
                </Button>
              </div>
            ) : null}
          </div>
        </DrawerHeader>
        {batchMode ? (
          <fieldset
            disabled={batch.isPending}
            aria-label={tr("批量配置")}
            className="flex shrink-0 flex-col gap-3 border-b border-base-300 bg-base-200/60 px-4 py-3 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6 sm:px-6"
          >
            <label className="flex items-center gap-2">
              <span className="shrink-0 text-base-content/70">{tr("环境")}</span>
              <NativeSelect
                className="select-sm w-full sm:w-44"
                value={environmentOverride ?? templateEnvironment}
                onChange={(event) =>
                  setEnvironmentOverride(
                    event.target.value === templateEnvironment ? null : event.target.value,
                  )
                }
              >
                <option value={templateEnvironment}>{tr("保持模板默认环境")}</option>
                <option value="">{tr("统一为全部环境")}</option>
                {projectEnvironments.map((item) => (
                  <option key={item.id} value={item.id}>
                    {tr("统一为{0}环境", item.label)}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <div
              className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2"
              role="group"
              aria-label={tr("批量通知渠道")}
            >
              <span className="shrink-0 text-base-content/70">{tr("通知渠道")}</span>
              {enabledChannels.map((channel) => {
                const checked = activeChannelIds.includes(channel.id);
                return (
                  <label key={channel.id} className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      className="checkbox checkbox-sm"
                      checked={checked}
                      disabled={!checked && activeChannelIds.length >= maxRuleChannels}
                      onChange={() =>
                        setChannelIds(
                          checked
                            ? activeChannelIds.filter((id) => id !== channel.id)
                            : [...activeChannelIds, channel.id],
                        )
                      }
                    />
                    <span className="min-w-0 break-words">{channel.name}</span>
                  </label>
                );
              })}
              {activeChannelIds.length === maxRuleChannels ? (
                <span className="text-xs text-base-content/70">
                  {tr("每条规则最多选择 10 个渠道。")}
                </span>
              ) : null}
              {!activeChannelIds.length ? (
                <span className="text-xs text-base-content/70">{noChannelReminder}</span>
              ) : null}
            </div>
          </fieldset>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto bg-base-200/50 px-4 py-4 sm:px-6">
          {failures.length ? (
            <div className="alert alert-soft alert-warning mb-4 items-start" role="status">
              <div>
                <p className="font-medium">
                  {tr("已创建 ")}
                  {completed.size}
                  {tr(" 条，")}
                  {failures.length}
                  {tr(" 条需要处理")}
                </p>
                <ul className="mt-1 space-y-1">
                  {failures.map(({ id, name, message }) => (
                    <li key={id}>
                      {name} · {message}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}
          {needle ? (
            <p role="status" className="mb-3 text-sm font-medium">
              {tr("搜索结果（")}
              {visible.length}
              {tr(" 条）")}
            </p>
          ) : null}
          <div className="flex flex-col gap-5">
            {groups.map((group) => {
              const expanded = Boolean(needle) || !collapsed.has(group.id);
              const panelId = `alert-template-group-${group.id}`;
              const heading = (
                <>
                  <span className="font-semibold">{group.label}</span>
                  <span className="badge badge-sm badge-ghost">
                    {needle ? tr("{0} 条匹配", group.templates.length) : group.templates.length}
                  </span>
                  <span className="h-px flex-1 bg-base-300" aria-hidden />
                </>
              );
              return (
                <section key={group.id} aria-labelledby={`${panelId}-title`}>
                  <h3 id={`${panelId}-title`} className="mb-2.5 text-sm">
                    {needle ? (
                      <span className="flex items-center gap-2">{heading}</span>
                    ) : (
                      <GroupToggle
                        expanded={expanded}
                        controls={panelId}
                        onToggle={() => toggleGroup(group.id)}
                      >
                        {heading}
                      </GroupToggle>
                    )}
                  </h3>
                  {expanded ? (
                    <div id={panelId} className="grid gap-3 sm:grid-cols-2">
                      {group.templates.map(renderTemplate)}
                    </div>
                  ) : null}
                </section>
              );
            })}
            {!groups.length ? (
              <p className="p-6 text-center text-base-content/70">
                {tr("没有符合搜索条件的模板。")}
              </p>
            ) : null}
          </div>
        </div>

        {batchMode ? (
          <DrawerFooter className="mt-0 shrink-0 flex-row flex-wrap items-center justify-between gap-2 border-t border-base-300 px-4 py-3 sm:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={batch.isPending}
                onClick={selectRecommended}
              >
                {tr("选中推荐基线")}
              </Button>
              <span className="text-sm text-base-content/70" role="status">
                {tr("已选 {0} 条", selected.size)}
              </span>
            </div>
            <Button disabled={!selected.size || batch.isPending} onClick={() => batch.mutate()}>
              {batch.isPending ? <LoaderCircleIcon className="animate-spin" /> : null}
              {batch.isPending ? tr("正在创建…") : tr("创建 {0} 条规则", selected.size)}
            </Button>
          </DrawerFooter>
        ) : null}
      </StackedDrawerContent>
      {children}
    </StackedDrawer>
  );
}

function GroupToggle({
  expanded,
  controls,
  onToggle,
  children,
}: {
  expanded: boolean;
  controls: string;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="flex w-full cursor-pointer items-center gap-2 rounded-field py-1 text-left hover:text-base-content focus-visible:outline-2 focus-visible:outline-primary"
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={onToggle}
    >
      <ChevronDownIcon
        aria-hidden
        className={cn(
          "size-4 shrink-0 text-base-content/70 transition-transform",
          !expanded && "-rotate-90",
        )}
      />
      {children}
    </button>
  );
}

function TemplateCard({
  template,
  similar,
  applied,
}: {
  template: RuleTemplate;
  similar: boolean;
  applied: boolean;
}) {
  const { rule } = template;
  const value = formatMetricValue(rule.metric, rule.threshold);
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-2">
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold">{rule.name}</span>
        {template.recommended ? (
          <span className="badge badge-sm badge-soft badge-primary">{tr("推荐")}</span>
        ) : null}
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="badge badge-sm badge-ghost">{template.scene}</span>
        <span className="badge badge-sm badge-soft badge-neutral h-auto whitespace-normal">
          {comparatorLabels[rule.comparator]} {value}
          {rule.metric === "page_view_count" || rule.metric === "error_count"
            ? tr(" 次")
            : ""} · {formatDuration(rule.windowMinutes)}
        </span>
      </span>
      <span className="text-xs leading-relaxed text-base-content/70">{template.description}</span>
      {applied || similar ? (
        <span className={`text-xs ${applied ? "text-success" : "text-base-content/70"}`}>
          {applied ? tr("已创建") : tr("已有同类规则")}
        </span>
      ) : null}
    </span>
  );
}
