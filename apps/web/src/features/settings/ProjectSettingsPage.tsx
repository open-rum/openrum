import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { tr } from "@/i18n/settings";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { toast } from "sonner";
import { Prohibit, Trash } from "@phosphor-icons/react";
import { AsyncError, AsyncLoading } from "@/components/ui/AsyncState";
import { Button } from "@/components/ui/button";
import { HoldButton } from "@/components/ui/hold-button";
import {
  canManageProjects,
  deleteProject,
  getProject,
  isNativeSDKPlatform,
  updateProject,
  type Project,
  type ProjectUpdate,
  type SDKPlatform,
} from "@/lib/api/projects";
import { ProjectPlatformSelector } from "@/features/projects/ProjectPlatformSelector";
import { REVENUE_CURRENCIES } from "@/lib/currency";
import { SettingsShell } from "./SettingsShell";

export function ProjectSettingsRoute() {
  const { projectId } = useParams({ from: "/protected/settings/project/$projectId/general" });
  const query = useQuery({
    queryKey: ["project", projectId],
    queryFn: ({ signal }) => getProject(projectId, signal),
  });
  return (
    <SettingsShell
      titleId="project-settings-title"
      title={tr("项目设置")}
      description={
        query.data?.system
          ? tr("这是系统内置项目，基本信息由系统管理，无法修改或删除。")
          : tr("管理项目基本信息和允许上报的站点，查看原始数据保留期。")
      }
    >
      {query.isLoading ? (
        <AsyncLoading label={tr("正在加载项目设置…")} />
      ) : query.error ? (
        <AsyncError
          error={query.error}
          title={tr("无法加载项目设置")}
          remediation={tr("项目可能已被删除，或你已不在该组织中。")}
          onRetry={() => void query.refetch()}
        />
      ) : query.data ? (
        <ProjectSettingsForms project={query.data} />
      ) : null}
    </SettingsShell>
  );
}

function ProjectSettingsForms({ project }: { project: Project }) {
  const canManage = canManageProjects(project.role);
  return (
    <div className="grid gap-6">
      {!project.system && !canManage ? (
        <p className="rounded-box border border-base-300 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          {tr("当前角色为 ")}
          {project.role}
          {tr("，只有 Owner 或 Admin 可以修改项目设置。")}
        </p>
      ) : null}
      <GeneralForm project={project} canManage={canManage && !project.system} />
      {!project.system ? <DangerZone project={project} canManage={canManage} /> : null}
    </div>
  );
}

function useProjectMutation(project: Project, onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ProjectUpdate) => updateProject(project.id, input),
    onSuccess: (updated) => {
      queryClient.setQueryData(["project", project.id], updated);
      // The project list caches its own copy, and the sidebar reads from it.
      void queryClient.invalidateQueries({ queryKey: ["projects", project.organizationId] });
      onDone?.();
    },
  });
}

function GeneralForm({ project, canManage }: { project: Project; canManage: boolean }) {
  const [saved, setSaved] = useState(false);
  const [sdkPlatform, setSDKPlatform] = useState<SDKPlatform>(project.sdkPlatform);
  const mutation = useProjectMutation(project, () => setSaved(true));
  const disabled = !canManage || mutation.isPending;
  return (
    <form
      className="card card-border bg-base-100 p-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled) return;
        setSaved(false);
        const form = new FormData(event.currentTarget);
        mutation.mutate({
          name: String(form.get("name") ?? "").trim(),
          description: String(form.get("description") ?? "").trim(),
          sdkPlatform,
          allowedOrigins: parseOrigins(String(form.get("allowedOrigins") ?? "")),
          revenueCurrency: String(form.get("revenueCurrency") ?? ""),
        });
      }}
    >
      <h2 className="card-title text-lg">{tr("常规")}</h2>
      <div className="mt-5 grid items-start gap-5 sm:grid-cols-2">
        <Field label={tr("项目名称")}>
          <Input
            className="mt-2"
            name="name"
            required
            maxLength={120}
            defaultValue={project.name}
            disabled={disabled}
          />
        </Field>
        <ProjectPlatformSelector
          value={sdkPlatform}
          onValueChange={setSDKPlatform}
          disabled={disabled}
        />
      </div>
      <div className="mt-5">
        <Field label={tr("项目描述（可选）")}>
          <Textarea
            autoGrow={false}
            className="mt-2 font-mono"
            name="description"
            rows={2}
            maxLength={500}
            defaultValue={project.description ?? ""}
            disabled={disabled}
          />
        </Field>
      </div>
      <div className="mt-5 grid items-start gap-5 sm:grid-cols-2">
        <Field label={tr("收入币种")} hint={tr("仅用于标注金额，不进行汇率换算")}>
          <NativeSelect
            name="revenueCurrency"
            className="mt-2 w-full font-normal"
            defaultValue={project.revenueCurrency ?? ""}
            disabled={disabled}
          >
            <option value="">{tr("不标注币种")}</option>
            {REVENUE_CURRENCIES.map((currency) => (
              <option key={currency.code} value={currency.code}>
                {currency.name}
                {tr("（")}
                {currency.code}
                {tr("）")}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <dl className="text-sm">
          <dt className="font-medium">{tr("原始数据保留天数")}</dt>
          <dd className="mt-2 font-medium tabular-nums">{tr("{0} 天", project.retentionDays)}</dd>
          <dd className="mt-1 text-xs text-base-content/70">
            {tr("由实例管理员在「数据保留期」中统一配置。")}
          </dd>
        </dl>
      </div>
      <div className="mt-5">
        <Field
          label={tr("允许的 Origin")}
          hint={
            isNativeSDKPlatform(sdkPlatform)
              ? tr("原生应用无需填写；仅在允许浏览器站点同时向该项目上报时配置")
              : tr("每行一个，不含路径；移除后该站点的上报立即被拒绝")
          }
        >
          <Textarea
            autoGrow={false}
            className="mt-2 font-mono"
            name="allowedOrigins"
            disabled={disabled}
            rows={4}
            defaultValue={project.allowedOrigins.join("\n")}
          />
        </Field>
      </div>
      <details className="collapse collapse-arrow mt-5 border border-base-300">
        <summary className="collapse-title text-sm font-medium">
          {tr("了解更多：环境与采样")}
        </summary>
        <div className="collapse-content text-xs leading-5 text-base-content/70">
          <div className="grid gap-2">
            <p>
              {tr("项目自动接收开发 ")}
              <code>development</code>
              {tr("、测试")} <code>test</code>
              {tr("、灰度")} <code>staging</code>
              {tr("、生产")} <code>production</code>
              {tr(" 四个环境的上报，SDK")} <code>init()</code>
              {tr(" 的")} <code>environment</code>
              {tr(" 取其一即可，其他值会被拒绝。")}
            </p>
            <p>
              {tr("Ingest 会按 ")}
              <code>Origin</code>
              {tr(" 请求头逐条比对允许的 Origin。采样率请前往")}
              <Link
                to="/settings/project/$projectId/sampling"
                params={{ projectId: project.id }}
                className="link"
              >
                {tr("数据管理 · 采样配置")}
              </Link>
              {tr("调整，并查看用量预估。")}
            </p>
          </div>
        </div>
      </details>
      {!project.system ? (
        <div className="mt-5 flex flex-row-reverse flex-wrap justify-start items-center gap-3 border-t border-base-300 pt-5">
          <Button type="submit" disabled={disabled}>
            {mutation.isPending ? tr("保存中…") : tr("保存设置")}
          </Button>
          {saved && !mutation.isPending ? (
            <span className="text-sm text-(--ds-success)" role="status">
              {tr("已保存")}
            </span>
          ) : null}
        </div>
      ) : null}
      {mutation.error ? (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {tr("保存失败，项目设置未改变：")}
          {mutation.error.message}
        </p>
      ) : null}
    </form>
  );
}

function DangerZone({ project, canManage }: { project: Project; canManage: boolean }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const mutation = useProjectMutation(project);
  const deletion = useMutation({
    mutationFn: () => deleteProject(project.id),
    onSuccess: async () => {
      toast.success(tr("已删除项目「{0}」", project.name), {
        description: tr("DSN 已吊销，全部数据会在后台永久删除。"),
      });
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      await navigate({ to: "/projects" });
    },
  });
  const isDisabled = project.status === "disabled";
  const canDelete = project.role === "owner";
  return (
    <section
      className="card card-border border-error/40 bg-base-100 p-6"
      aria-labelledby="project-danger-zone"
    >
      <h2 id="project-danger-zone" className="card-title text-lg">
        {tr("危险区域")}
      </h2>
      <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="max-w-2xl">
          <h3 className="text-sm font-medium text-foreground">
            {isDisabled ? tr("项目已停用") : tr("停用项目")}
          </h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {isDisabled
              ? tr("该项目当前拒绝所有上报。已入库的数据仍可查询，并继续按保留策略过期。")
              : tr("停用后 Ingest 会拒绝该项目的全部上报，客户端 DSN 继续有效。")}
          </p>
        </div>
        <Button
          type="button"
          variant={isDisabled ? "outline" : "destructive"}
          disabled={!canManage || mutation.isPending || deletion.isPending}
          onClick={() => {
            const nextStatus = isDisabled ? "active" : "disabled";
            const confirmation = isDisabled
              ? tr("恢复后该项目会重新接收上报。确认继续？")
              : tr("停用后该项目的全部上报都会被拒绝。确认继续？");
            if (window.confirm(confirmation)) mutation.mutate({ status: nextStatus });
          }}
        >
          <Prohibit />
          {isDisabled ? tr("恢复项目") : tr("停用项目")}
        </Button>
      </div>
      {mutation.error ? (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {tr("操作失败，项目状态未改变：")}
          {mutation.error.message}
        </p>
      ) : null}
      <div className="mt-6 border-t border-destructive/20 pt-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-2xl">
            <h3 className="text-sm font-medium text-foreground">{tr("删除项目")}</h3>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              {tr(
                "立即吊销全部 DSN，并在后台永久删除 Event、会话、错误、日志、API、性能、用量、告警、Release 和 Source Map。项目从列表中移除，只保留审计记录，无法恢复。",
              )}
            </p>
            {canDelete ? (
              <p className="mt-2 text-sm text-muted-foreground">{tr("按住按钮 2 秒确认删除。")}</p>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                {tr("只有 Organization Owner 可以删除项目。")}
              </p>
            )}
            {deletion.error ? (
              <p className="mt-2 text-sm text-destructive" role="alert">
                {tr("删除失败，项目未改变：")}
                {deletion.error.message}
              </p>
            ) : null}
          </div>
          <HoldButton
            icon={<Trash />}
            doneIcon={<Trash />}
            doneLabel={deletion.isPending ? tr("正在删除…") : tr("已提交删除")}
            resetAfter={0}
            disabled={!canDelete || deletion.isPending || deletion.isSuccess}
            aria-label={tr("长按删除项目 {0}", project.name)}
            onHold={() => deletion.mutate()}
          >
            {tr("长按删除项目")}
          </HoldButton>
        </div>
      </div>
    </section>
  );
}

// Origins are entered one per line. Blank lines are dropped rather than sent as
// empty strings, which the server would reject for the whole request.
function parseOrigins(value: string) {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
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
    <label className="block text-sm font-medium text-base-content">
      <span className="flex items-baseline justify-between gap-3">
        {label}
        {hint ? <small className="text-xs font-normal text-muted-foreground">{hint}</small> : null}
      </span>
      {children}
    </label>
  );
}
