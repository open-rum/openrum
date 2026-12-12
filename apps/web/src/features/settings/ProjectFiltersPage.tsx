import { formatLocale } from "@/i18n";
import { tr } from "@/i18n/settings";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { Plus, Trash } from "@phosphor-icons/react";
import { AsyncError, AsyncLoading } from "@/components/ui/AsyncState";
import { Button } from "@/components/ui/button";
import {
  builtinLabels,
  filterDraft,
  invalidNetwork,
  getFilterStats,
  type FilterCounts,
  type FilterWindow,
  filterKindLabels,
  filterModeLabels,
  getInboundFilters,
  updateInboundFilters,
  type FilterKind,
  type FilterMode,
  type FilterRule,
  type InboundFilters,
} from "@/lib/api/filters";
import { canManageProjects, getProject } from "@/lib/api/projects";
import { ProjectDataSettingsShell } from "./ProjectDataSettingsShell";

const modes: FilterMode[] = ["off", "dry_run", "enforced"];
const kinds = Object.keys(filterKindLabels) as FilterKind[];
const maxRules = 50;

export function ProjectFiltersRoute() {
  const { projectId } = useParams({ from: "/protected/settings/project/$projectId/filters" });
  const project = useQuery({
    queryKey: ["project", projectId],
    queryFn: ({ signal }) => getProject(projectId, signal),
  });
  const filters = useQuery({
    queryKey: ["project-filters", projectId],
    queryFn: ({ signal }) => getInboundFilters(projectId, signal),
  });
  return (
    <ProjectDataSettingsShell projectId={projectId} section="filters">
      {filters.isLoading ? (
        <AsyncLoading label={tr("正在加载过滤设置…")} />
      ) : filters.error ? (
        <AsyncError
          error={filters.error}
          title={tr("无法加载过滤设置")}
          remediation={tr("项目可能已被删除，或你已不在该组织中。")}
          onRetry={() => void filters.refetch()}
        />
      ) : filters.data ? (
        <FiltersForm
          key={projectId}
          projectId={projectId}
          initial={filters.data}
          canManage={project.data ? canManageProjects(project.data.role) : false}
          role={project.data?.role}
        />
      ) : null}
    </ProjectDataSettingsShell>
  );
}

export function FiltersForm({
  projectId,
  initial,
  canManage,
  role,
}: {
  projectId: string;
  initial: InboundFilters;
  canManage: boolean;
  role?: string;
}) {
  const queryClient = useQueryClient();
  // Seeded once and then owned by this form. A background refetch must not
  // overwrite what someone is in the middle of typing, so the server copy is
  // only adopted again after a save succeeds.
  const [draft, setDraft] = useState(() => filterDraft(initial));
  const [statsWindow, setStatsWindow] = useState<FilterWindow>("24h");
  const stats = useQuery({
    queryKey: ["project-filter-stats", projectId, statsWindow],
    queryFn: ({ signal }) => getFilterStats(projectId, statsWindow, signal),
    refetchInterval: 60_000,
  });
  const data = stats.isError ? undefined : stats.data;
  const invalid = draft.rules.some(invalidNetwork);
  const [saved, setSaved] = useState(false);

  const mutation = useMutation({
    mutationFn: (input: InboundFilters) => updateInboundFilters(projectId, input),
    onSuccess: (updated) => {
      queryClient.setQueryData(["project-filters", projectId], updated);
      setDraft(filterDraft(updated));
      setSaved(true);
    },
  });
  const disabled = !canManage || mutation.isPending;

  const setBuiltin = (reason: string, mode: FilterMode) => {
    setSaved(false);
    setDraft((previous) => ({ ...previous, builtin: { ...previous.builtin, [reason]: mode } }));
  };
  const setRule = (index: number, patch: Partial<FilterRule>) => {
    setSaved(false);
    setDraft((previous) => ({
      ...previous,
      rules: previous.rules.map((rule, position) =>
        position === index ? { ...rule, ...patch } : rule,
      ),
    }));
  };

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && !invalid) mutation.mutate(draft);
      }}
    >
      {!canManage ? (
        <p className="border border-base-300 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          {tr("当前角色为 ")}
          {role ?? tr("未知")}
          {tr("，只有 Owner 或 Admin 可以修改过滤设置。")}
        </p>
      ) : null}

      <section className="card card-border bg-base-100">
        <div className="card-body gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="card-title">{tr("过滤统计")}</h2>
            <select
              className="select select-sm w-auto"
              aria-label={tr("过滤统计时间范围")}
              value={statsWindow}
              onChange={(e) => setStatsWindow(e.target.value as FilterWindow)}
            >
              <option value="24h">{tr("最近 24 小时")}</option>
              <option value="7d">{tr("最近 7 天")}</option>
            </select>
          </div>
          {stats.error ? (
            <AsyncError
              error={stats.error}
              title={tr("无法加载过滤统计")}
              remediation={tr("过滤设置仍可使用。")}
              onRetry={() => void stats.refetch()}
            />
          ) : (
            <div
              className="stats stats-vertical sm:stats-horizontal bg-base-200/60"
              aria-busy={stats.isLoading}
            >
              <div className="stat">
                <div className="stat-title text-base-content/70">{tr("实际丢弃")}</div>
                <div className="stat-value tabular-nums text-2xl">
                  {data?.totals.enforced.toLocaleString(formatLocale) ?? "—"}
                </div>
              </div>
              <div className="stat">
                <div className="stat-title text-base-content/70">{tr("试运行命中")}</div>
                <div className="stat-value tabular-nums text-2xl">
                  {data?.totals.dry_run.toLocaleString(formatLocale) ?? "—"}
                </div>
              </div>
            </div>
          )}
          <p className="text-xs leading-5 text-base-content/70">
            {tr(
              "仅统计服务端收到的事件，不含 SDK 在本地丢弃的事件。同一事件在每种处理方式下只计一次，各规则分别计数。",
            )}
          </p>
        </div>
      </section>

      <section className="card card-border bg-base-100 p-6">
        <h2 className="card-title text-lg">{tr("内置类别")}</h2>
        <p className="mt-2 text-sm leading-6 text-base-content/70">
          {tr("关闭后不再匹配。试运行仅记录命中次数。设为丢弃后，命中的事件将不再入库。")}
        </p>
        <ul className="mt-2 divide-y divide-base-300">
          {Object.entries(draft.builtin).map(([reason, mode]) => (
            <li
              key={reason}
              className="flex flex-col gap-3 py-4 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 sm:pr-6">
                <p className="text-sm font-medium text-foreground">
                  {builtinLabels[reason]?.title ?? reason}
                </p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  {builtinLabels[reason]?.description ?? ""}
                </p>
                {data && <Hits counts={data.builtin[reason]} />}
              </div>
              <ModeSelect
                value={mode}
                disabled={disabled}
                label={tr("{0} 的处理方式", builtinLabels[reason]?.title ?? reason)}
                onChange={(next) => setBuiltin(reason, next)}
              />
            </li>
          ))}
        </ul>
      </section>

      <section className="card card-border bg-base-100 p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="card-title text-lg">{tr("自定义规则")}</h2>
          <span className="text-xs text-muted-foreground">
            {draft.rules.length} / {maxRules}
          </span>
        </div>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {tr(
            "IP 规则支持单个地址或 CIDR 网段。其他规则支持通配符 *，不区分大小写。IP、User-Agent 和页面地址规则仅在服务端执行。",
          )}
        </p>

        <p className="mt-1 text-sm leading-6 text-base-content/70">
          {tr(
            "设为丢弃时，错误标题、堆栈帧地址和版本号的匹配模式会下发给浏览器。请勿在这些模式中填写敏感信息。",
          )}
        </p>
        {draft.rules.length === 0 ? (
          <p className="mt-5 border border-dashed border-base-300 px-4 py-6 text-center text-sm text-muted-foreground">
            {tr("尚未添加自定义规则。")}
          </p>
        ) : (
          <ul className="mt-5 flex flex-col gap-4">
            {draft.rules.map((rule, index) => (
              <li key={rule.id} className="card card-border bg-base-100 p-4">
                <div className="grid gap-3 lg:grid-cols-[11rem_minmax(0,1fr)_9rem_auto] lg:items-end">
                  <Field label={tr("匹配字段")}>
                    <select
                      value={rule.kind}
                      disabled={disabled}
                      aria-label={tr("规则 {0} 的匹配字段", index + 1)}
                      onChange={(event) =>
                        setRule(index, { kind: event.target.value as FilterKind })
                      }
                    >
                      {kinds.map((kind) => (
                        <option key={kind} value={kind}>
                          {filterKindLabels[kind]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={tr("模式")}>
                    <input
                      value={rule.pattern}
                      disabled={disabled}
                      required
                      maxLength={200}
                      aria-label={tr("规则 {0} 的匹配模式", index + 1)}
                      aria-invalid={!!rule.pattern && invalidNetwork(rule)}
                      placeholder={examples[rule.kind]}
                      onChange={(event) => setRule(index, { pattern: event.target.value })}
                    />
                  </Field>
                  <Field label={tr("处理方式")}>
                    <ModeSelect
                      value={rule.mode}
                      disabled={disabled}
                      label={tr("规则 {0} 的处理方式", index + 1)}
                      onChange={(next) => setRule(index, { mode: next })}
                    />
                  </Field>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={disabled}
                    aria-label={tr("删除规则 {0}", index + 1)}
                    onClick={() => {
                      setSaved(false);
                      setDraft((previous) => ({
                        ...previous,
                        rules: previous.rules.filter((_, position) => position !== index),
                      }));
                    }}
                  >
                    <Trash className="size-4" aria-hidden="true" />
                  </Button>
                </div>
                {rule.pattern && invalidNetwork(rule) ? (
                  <p role="alert" className="mt-2 text-sm text-error">
                    {tr(
                      "请输入有效的 IPv4、IPv6 地址或 CIDR 网段，例如 192.0.2.0/24 或 2001:db8::/32。",
                    )}
                  </p>
                ) : null}
                <div className="mt-3">
                  <Field label={tr("备注")} hint={tr("可选。说明规则的用途。")}>
                    <input
                      value={rule.note ?? ""}
                      disabled={disabled}
                      maxLength={200}
                      aria-label={tr("规则 {0} 的备注", index + 1)}
                      onChange={(event) => setRule(index, { note: event.target.value })}
                    />
                  </Field>
                </div>
                {rule.kind === "page_url" ? (
                  <p className="mt-3 text-xs leading-5 text-muted-foreground">
                    {tr("页面地址规则只在服务端执行。匹配的是路径中的 ID 段被替换成 ")}
                    <code>:id</code> {tr("之后的形式，浏览器无法复现，因此不会下发给 SDK。")}
                  </p>
                ) : null}
                {data && <Hits counts={data.rules[rule.id]} />}
              </li>
            ))}
          </ul>
        )}

        <Button
          type="button"
          variant="outline"
          className="mt-5"
          disabled={disabled || draft.rules.length >= maxRules}
          onClick={() => {
            setSaved(false);
            setDraft((previous) => ({
              ...previous,
              rules: [
                ...previous.rules,
                {
                  id: newRuleID(),
                  kind: "error_message",
                  pattern: "",
                  // New rules start by measuring, so adding one cannot lose
                  // data before its author has seen what it matches.
                  mode: "dry_run",
                },
              ],
            }));
          }}
        >
          <Plus className="size-4" aria-hidden="true" />
          {tr("添加规则")}
        </Button>
      </section>

      {mutation.error ? (
        <p role="alert" className="text-sm text-destructive">
          {tr("保存失败：")}
          {mutation.error instanceof Error ? mutation.error.message : tr("未知错误")}
        </p>
      ) : null}

      <div className="flex flex-row-reverse flex-wrap justify-start items-center gap-3">
        <Button type="submit" disabled={disabled || invalid}>
          {mutation.isPending ? tr("保存中…") : tr("保存")}
        </Button>
        {saved ? (
          <span role="status" className="text-sm text-muted-foreground">
            {tr("已保存。浏览器最多约 5 分钟后拿到新配置，Consumer 约 30 秒内生效。")}
          </span>
        ) : null}
      </div>
    </form>
  );
}

const examples: Record<FilterKind, string> = {
  ip: "192.0.2.0/24",
  user_agent: "*UptimeRobot/*",
  release: "preview-*",
  page_url: "https://staging.example.com/*",
  error_message: "*ResizeObserver loop*",
  error_url: "*/vendor/analytics.js*",
};

function Hits({ counts }: { counts?: FilterCounts }) {
  return (
    <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-base-content/70 tabular-nums">
      <span>
        {tr("实际丢弃")}{" "}
        <strong className="text-base-content">
          {(counts?.enforced ?? 0).toLocaleString(formatLocale)}
        </strong>
      </span>
      <span>
        {tr("试运行命中")}{" "}
        <strong className="text-base-content">
          {(counts?.dry_run ?? 0).toLocaleString(formatLocale)}
        </strong>
      </span>
    </div>
  );
}

function ModeSelect({
  value,
  disabled,
  label,
  onChange,
}: {
  value: FilterMode;
  disabled: boolean;
  label: string;
  onChange: (mode: FilterMode) => void;
}) {
  return (
    <select
      value={value}
      disabled={disabled}
      aria-label={label}
      className="select w-full sm:w-36 shrink-0"
      onChange={(event) => onChange(event.target.value as FilterMode)}
    >
      {modes.map((mode) => (
        <option key={mode} value={mode}>
          {filterModeLabels[mode]}
        </option>
      ))}
    </select>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-sm [&_input:not([type=checkbox],[type=radio])]:input [&_input:not([type=checkbox],[type=radio])]:w-full [&_select]:select [&_select]:w-full [&_textarea]:textarea [&_textarea]:w-full">
      <span className="font-medium text-base-content">{label}</span>
      {children}
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

// Readable in the stored document and unique without a round trip, so a rule
// can be added and removed again before anything is saved.
function newRuleID() {
  return `r_${Math.random().toString(36).slice(2, 10)}`;
}
