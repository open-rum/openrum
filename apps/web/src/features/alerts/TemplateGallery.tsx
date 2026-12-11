import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowRightIcon, LayoutTemplateIcon, LoaderCircleIcon, SearchIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { AlertRule, NotificationChannel } from "@/lib/api/alerts";
import { HTTPError } from "@/lib/auth/session";
import { projectEnvironments } from "@/lib/projects/environments";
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

const categories = [{ id: "recommended", label: "推荐起步" }, ...alertDomains] as const;
const templateEnvironment = "__template__";

export default function TemplateGallery({
  projectId,
  defaultEnvironment,
  channels,
  rules,
  starterPack = false,
  focusTarget,
  focusFallback,
  onClose,
  onSelect,
  onBatchSettled,
}: {
  projectId: string;
  defaultEnvironment: string;
  channels: NotificationChannel[];
  rules: AlertRule[];
  starterPack?: boolean;
  focusTarget: HTMLElement;
  focusFallback?: () => void;
  onClose: () => void;
  onSelect: (template: RuleTemplate) => void;
  onBatchSettled?: (created: AlertRule[]) => void;
}) {
  const [templates] = useState(() => ruleTemplates(defaultEnvironment));
  const [category, setCategory] = useState<string>("recommended");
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
  const closingForEditor = useRef(false);
  const enabledChannels = channels.filter((channel) => channel.enabled);
  const activeChannelIds = channelIds.filter((id) =>
    enabledChannels.some((channel) => channel.id === id),
  );
  const existingScopes = new Set(rules.map(ruleScopeKey));
  const needle = search.trim().toLocaleLowerCase();
  const visible = templates.filter((template) => {
    const definition = metricDefinitions[template.rule.metric];
    if (needle) {
      const domain = alertDomains.find((item) => item.id === definition.domain)?.label;
      return `${template.rule.name} ${template.scene} ${template.description} ${definition.label} ${domain}`
        .toLocaleLowerCase()
        .includes(needle);
    }
    return category === "recommended" ? template.recommended : definition.domain === category;
  });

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
              ? "名称冲突，请重试。"
              : error instanceof HTTPError && error.status < 500
                ? "创建失败，请检查规则权限或渠道配置。"
                : "创建结果待确认，请在规则列表核对后重试。";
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
        toast.success(`已创建 ${created.length} 条告警规则。`);
        onClose();
        return;
      }
      setCompleted((current) => new Set([...current, ...created.map((item) => item.id)]));
      // Results without confirmation require explicit reselection after checking the rule list.
      setSelected(new Set(failed.filter((item) => item.retryable).map((item) => item.id)));
      setFailures(failed);
      const message = `已创建 ${created.length} 条规则，${failed.length} 条未能确认创建成功。`;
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

  return (
    <Dialog open onOpenChange={(open) => !open && !batch.isPending && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(90dvh,42rem)] min-h-[min(25rem,85dvh)] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (closingForEditor.current) return;
          if (focusTarget.isConnected) focusTarget.focus();
          else focusFallback?.();
        }}
      >
        <DialogHeader className="shrink-0 gap-1 px-4 pt-5 pr-24 sm:px-6 sm:pr-24">
          <DialogTitle>告警模板</DialogTitle>
          <DialogDescription>
            {onBatchSettled
              ? "选择一个模板编辑，或为多个模板统一配置环境和通知渠道。"
              : "选择模板，将监控条件填入当前草稿。"}
          </DialogDescription>
        </DialogHeader>
        <DialogClose asChild>
          <Button
            className="absolute top-4 right-4"
            variant="ghost"
            size="sm"
            disabled={batch.isPending}
          >
            关闭
          </Button>
        </DialogClose>

        <Tabs
          value={category}
          onValueChange={(next) => {
            setCategory(next);
            setSearch("");
          }}
          className="min-h-0 flex-auto gap-0"
        >
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:px-6">
            <label className="input input-sm w-full sm:max-w-xs">
              <SearchIcon size={16} aria-hidden />
              <input
                type="search"
                aria-label="搜索告警模板"
                placeholder="搜索模板、指标或场景"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            {onBatchSettled ? (
              <Button
                size="sm"
                variant="outline"
                disabled={batch.isPending}
                onClick={() => setBatchMode(!batchMode)}
              >
                <LayoutTemplateIcon data-icon="inline-start" />
                {batchMode ? "返回单条选择" : "批量套用"}
              </Button>
            ) : null}
          </div>
          <TabsList
            variant="line"
            aria-label="模板分类"
            className="h-auto w-full shrink-0 flex-nowrap justify-start overflow-x-auto overflow-y-hidden px-4 py-1 sm:px-6"
          >
            {categories.map((item) => (
              <TabsTrigger key={item.id} value={item.id} className="shrink-0">
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent
            value={category}
            className="min-h-0 overflow-y-auto border-t border-base-300 bg-base-200/50 p-4 sm:p-6"
          >
            {needle ? (
              <p role="status" className="mb-3 text-sm font-medium">
                搜索结果（{visible.length} 条，全部分类）
              </p>
            ) : null}
            <div
              className={
                batchMode ? "grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_15rem]" : ""
              }
            >
              <div className="grid gap-3 sm:grid-cols-2">
                {visible.map((template) => {
                  const { id, rule } = template;
                  const similar = existingScopes.has(
                    ruleScopeKey(
                      batchMode
                        ? { ...rule, environment: environmentOverride ?? rule.environment }
                        : rule,
                    ),
                  );
                  const applied = completed.has(id);
                  const card = (
                    <TemplateCard template={template} similar={similar} applied={applied} />
                  );
                  const cardClass =
                    "card card-sm card-border bg-base-100 text-left transition-colors";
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
                        closingForEditor.current = Boolean(onBatchSettled);
                        onSelect(template);
                      }}
                    >
                      <span className="card-body w-full flex-row items-start gap-3">
                        {card}
                        <ArrowRightIcon
                          className="mt-0.5 size-4 shrink-0 text-base-content/70"
                          aria-hidden
                        />
                      </span>
                    </button>
                  );
                })}
                {!visible.length ? (
                  <p className="p-6 text-base-content/70 sm:col-span-2">没有符合搜索条件的模板。</p>
                ) : null}
              </div>

              {batchMode ? (
                <aside className="card card-sm card-border order-first bg-base-100 lg:order-last">
                  <fieldset disabled={batch.isPending} className="card-body gap-4">
                    <h3 className="font-semibold">批量配置</h3>
                    <label className="grid gap-2">
                      <span>环境</span>
                      <select
                        className="select select-sm w-full"
                        value={environmentOverride ?? templateEnvironment}
                        onChange={(event) =>
                          setEnvironmentOverride(
                            event.target.value === templateEnvironment ? null : event.target.value,
                          )
                        }
                      >
                        <option value={templateEnvironment}>保持模板默认环境</option>
                        <option value="">统一为全部环境</option>
                        {projectEnvironments.map((item) => (
                          <option key={item.id} value={item.id}>
                            统一为{item.label}环境
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="grid gap-2" role="group" aria-label="批量通知渠道">
                      <span>通知渠道</span>
                      {enabledChannels.map((channel) => {
                        const checked = activeChannelIds.includes(channel.id);
                        return (
                          <label key={channel.id} className="flex items-start gap-2">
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
                        <p className="text-xs text-base-content/70">每条规则最多选择 10 个渠道。</p>
                      ) : null}
                      {!activeChannelIds.length ? (
                        <p className="text-xs text-base-content/70">{noChannelReminder}</p>
                      ) : null}
                    </div>
                  </fieldset>
                </aside>
              ) : null}
            </div>
            {failures.length ? (
              <div className="alert alert-soft alert-warning mt-4 items-start" role="status">
                <div>
                  <p className="font-medium">
                    已创建 {completed.size} 条，{failures.length} 条需要处理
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
          </TabsContent>
        </Tabs>

        {batchMode ? (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-base-300 px-4 py-3 sm:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={batch.isPending}
                onClick={() =>
                  setSelected(
                    (current) =>
                      new Set([
                        ...current,
                        ...templates
                          .filter(
                            (item) =>
                              item.recommended &&
                              !completed.has(item.id) &&
                              !failures.some(
                                (failure) => failure.id === item.id && !failure.retryable,
                              ),
                          )
                          .map((item) => item.id),
                      ]),
                  )
                }
              >
                选中推荐基线
              </Button>
              <span className="text-sm text-base-content/70" role="status">
                已选 {selected.size} 条
              </span>
            </div>
            <Button disabled={!selected.size || batch.isPending} onClick={() => batch.mutate()}>
              {batch.isPending ? <LoaderCircleIcon className="animate-spin" /> : null}
              {batch.isPending ? "正在创建…" : `创建 ${selected.size} 条规则`}
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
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
      <span className="font-semibold">{rule.name}</span>
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="badge badge-sm badge-outline">{template.scene}</span>
        <span className="badge badge-sm badge-soft badge-neutral h-auto whitespace-normal">
          {comparatorLabels[rule.comparator]} {value}
          {rule.metric === "page_view_count" || rule.metric === "error_count" ? " 次" : ""} ·{" "}
          {formatDuration(rule.windowMinutes)}
        </span>
      </span>
      <span className="text-xs leading-relaxed text-base-content/70">{template.description}</span>
      {applied || similar ? (
        <span className={`text-xs ${applied ? "text-success" : "text-base-content/70"}`}>
          {applied ? "已创建" : "已有同类规则"}
        </span>
      ) : null}
    </span>
  );
}
