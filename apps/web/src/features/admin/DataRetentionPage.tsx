import { useSetupDraft } from "@/features/auth/useSetupDraft";
import { tr } from "@/i18n/admin";
import { formatLocale } from "@/i18n";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArchiveIcon,
  DatabaseZapIcon,
  HardDriveIcon,
  LockKeyholeIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AsyncError, AsyncLoading } from "@/components/ui/AsyncState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  adminConfigurationQueryOptions,
  createRetentionJob,
  maintenanceJobsQueryOptions,
  previewRetention,
  updateAdminSetting,
  type AdminSetting,
  type RetentionPreview,
} from "@/lib/api/admin";
import { listOrganizations, listProjects, type Project } from "@/lib/api/projects";
import { AdminPageLayout } from "./AdminPageLayout";
import { EmergencyStorageRecovery } from "./EmergencyStorageRecovery";
import { ReauthenticationDialog } from "./ReauthenticationDialog";
import { ReauthenticationFields } from "./ReauthenticationFields";
import { retentionErrorMessage } from "./retentionErrors";
import {
  reauthenticationErrorMessage,
  useReauthenticationCredentials,
} from "./useReauthenticationCredentials";

const definitions = {
  rawDays: {
    label: tr("原始事件"),
    description: tr("行为、错误、性能与 API 请求的逐条事件。"),
    min: 1,
    max: 90,
    icon: DatabaseZapIcon,
  },
  aggregateDays: {
    label: tr("聚合指标"),
    description: tr("趋势、分布、Issue 和 API 的分钟级聚合。"),
    min: 1,
    max: 730,
    icon: ArchiveIcon,
  },
  sourceMapDays: {
    label: "Source Map",
    description: tr("0 表示跟随 Release 生命周期，不自动删除。"),
    min: 0,
    max: 3650,
    icon: HardDriveIcon,
  },
  replayDays: {
    label: tr("会话回放"),
    description: tr("存储在对象存储 replays/ 前缀下的脱敏回放分片。"),
    min: 1,
    max: 90,
    icon: HardDriveIcon,
  },
} as const;

type RetentionKey = keyof typeof definitions;
const retentionKeys = Object.keys(definitions) as RetentionKey[];

export function DataRetentionPage() {
  const queryClient = useQueryClient();
  const configuration = useQuery(adminConfigurationQueryOptions());
  const projects = useQuery({
    queryKey: ["admin", "retention-projects"],
    queryFn: async () => {
      const organizations = await listOrganizations();
      const groups = await Promise.all(
        organizations.organizations.map((item) => listProjects(item.id)),
      );
      return groups
        .flatMap((group) => group.projects)
        .filter((project) => project.status === "active");
    },
  });
  const jobs = useQuery(maintenanceJobsQueryOptions());
  const settings = useMemo(
    () =>
      new Map(
        configuration.data?.settings
          .filter((item) => item.namespace === "retention")
          .map((item) => [item.key, item]),
      ),
    [configuration.data],
  );
  const [drafts, setDrafts] = useState<Partial<Record<RetentionKey, number>>>({});
  const values = Object.fromEntries(
    retentionKeys.map((key) => [
      key,
      drafts[key] ??
        settings.get(key)?.effectiveValue ??
        (key === "rawDays" || key === "replayDays" ? 14 : key === "aggregateDays" ? 90 : 0),
    ]),
  ) as Record<RetentionKey, number>;
  const [projectSelection, setProjectSelection] = useState("");
  const selectedProjectId = projectSelection || projects.data?.[0]?.id || "";
  const [preview, setPreview] = useState<RetentionPreview | null>(null);
  const verification = useReauthenticationCredentials(Boolean(preview));
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const hasInvalidValue = retentionKeys.some(
    (key) => values[key] < definitions[key].min || values[key] > definitions[key].max,
  );
  const hasChanges = retentionKeys.some((key) => {
    const setting = settings.get(key);
    return setting && !setting.locked && setting.effectiveValue !== values[key];
  });

  const save = useMutation({
    mutationFn: async () => {
      for (const key of retentionKeys) {
        const setting = settings.get(key);
        if (setting && !setting.locked && setting.effectiveValue !== values[key]) {
          await updateAdminSetting({
            namespace: "retention",
            key,
            value: values[key],
            expectedVersion: setting.version,
          });
        }
      }
    },
    onSuccess: async () => {
      setDrafts({});
      await queryClient.invalidateQueries({ queryKey: ["admin", "configuration"] });
    },
  });
  const previewMutation = useMutation({
    mutationFn: () => {
      const project = projects.data?.find((item) => item.id === selectedProjectId);
      if (!project) throw new Error(tr("请先选择一个 Project。"));
      return previewRetention({
        projectId: project.id,
        rawDays: project.retentionDays,
        aggregateDays: values.aggregateDays,
      });
    },
    onSuccess: setPreview,
  });
  const runJob = useMutation({
    mutationFn: createRetentionJob,
    onSuccess: async () => {
      setPreview(null);
      verification.reset();
      await queryClient.invalidateQueries({ queryKey: ["admin", "maintenance-jobs"] });
    },
  });

  const loadError = configuration.error ?? projects.error;
  return (
    <AdminPageLayout
      title={tr("数据生命周期")}
      description={tr("统一管理 Instance 默认保留期，并在确认影响后逐月处理历史数据。")}
    >
      <EmergencyStorageRecovery />
      {configuration.isLoading || projects.isLoading ? <AsyncLoading /> : null}
      {loadError ? (
        <AsyncError
          error={loadError}
          title={tr("无法读取数据生命周期配置")}
          remediation={tr("检查实例管理员权限和数据库连接。")}
          onRetry={() => void Promise.all([configuration.refetch(), projects.refetch()])}
        />
      ) : null}
      {configuration.data ? (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
          <div className="space-y-5">
            <RetentionDefaultPolicyCard
              settings={settings}
              values={values}
              saving={save.isPending}
              disabled={save.isPending || hasInvalidValue || !hasChanges}
              onChange={(key, value) =>
                setDrafts((current) => ({
                  ...current,
                  [key]: value,
                }))
              }
              onSave={() => setSaveDialogOpen(true)}
            />

            <Card>
              <CardHeader className="border-b">
                <CardTitle>{tr("Project 策略与历史数据")}</CardTitle>
                <CardDescription>
                  {tr("新项目采用创建时的实例默认保留期。已有项目的原始事件保留期保持不变。")}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5 pt-5">
                <Field>
                  <FieldLabel htmlFor="retention-project">{tr("选择 Project")}</FieldLabel>
                  <Select value={selectedProjectId} onValueChange={setProjectSelection}>
                    <SelectTrigger id="retention-project">
                      <SelectValue placeholder={tr("选择 Project")} />
                    </SelectTrigger>
                    <SelectContent>
                      {projects.data?.map((project) => (
                        <SelectItem key={project.id} value={project.id}>
                          {project.name} · {project.environment}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>{tr("预览只读取统计信息，不修改事件。")}</FieldDescription>
                </Field>
                <ProjectPolicy
                  project={projects.data?.find((item) => item.id === selectedProjectId)}
                  aggregateDays={values.aggregateDays}
                  sourceMapDays={values.sourceMapDays}
                  replayDays={values.replayDays}
                />
                <Alert>
                  <TriangleAlertIcon />
                  <AlertTitle>{tr("先保存策略，再决定是否处理历史数据")}</AlertTitle>
                  <AlertDescription>
                    {tr(
                      "延长保留期无法恢复已删除的数据；缩短保留期会产生不可逆删除。历史清理按 Project、月份串行执行，并限制全局并发。",
                    )}
                  </AlertDescription>
                </Alert>
                <Button
                  variant="outline"
                  onClick={() => previewMutation.mutate()}
                  disabled={!selectedProjectId || previewMutation.isPending}
                >
                  {previewMutation.isPending ? tr("估算中…") : tr("生成历史影响预览")}
                </Button>
                {previewMutation.error ? (
                  <p className="text-sm text-destructive" role="alert">
                    {retentionErrorMessage(previewMutation.error) ?? previewMutation.error.message}
                  </p>
                ) : null}
              </CardContent>
            </Card>
          </div>
          <MaintenanceJobs
            jobs={jobs.data?.jobs ?? []}
            loading={jobs.isLoading}
            error={jobs.error}
          />
        </div>
      ) : null}
      <RetentionDialog
        preview={preview}
        verification={verification}
        running={runJob.isPending}
        error={runJob.error}
        onOpenChange={(open) => {
          if (!open && !runJob.isPending) {
            setPreview(null);
            verification.reset();
            runJob.reset();
          }
        }}
        onConfirm={() => {
          if (preview && verification.credentials) {
            runJob.mutate({ previewToken: preview.previewToken, ...verification.credentials });
          }
        }}
      />
      <ReauthenticationDialog
        open={saveDialogOpen}
        onOpenChange={setSaveDialogOpen}
        onConfirmed={() => save.mutateAsync()}
        title={tr("确认修改数据生命周期")}
        description={tr("该修改影响整个 Instance 的新数据。请重新验证 Instance Owner 身份。")}
        confirmLabel={tr("验证并保存")}
      />
    </AdminPageLayout>
  );
}

export function RetentionDefaultPolicySection({ onSaved }: { onSaved: () => void }) {
  const queryClient = useQueryClient();
  const configuration = useQuery(adminConfigurationQueryOptions());
  const settings = useMemo(
    () =>
      new Map(
        configuration.data?.settings
          .filter((item) => item.namespace === "retention")
          .map((item) => [item.key, item]),
      ),
    [configuration.data],
  );
  const [drafts, setDrafts] = useState<Partial<Record<RetentionKey, number>>>({});
  const values = Object.fromEntries(
    retentionKeys.map((key) => [
      key,
      drafts[key] ??
        settings.get(key)?.effectiveValue ??
        (key === "rawDays" || key === "replayDays" ? 14 : key === "aggregateDays" ? 90 : 0),
    ]),
  ) as Record<RetentionKey, number>;
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);

  const hasInvalidValue = retentionKeys.some(
    (key) => values[key] < definitions[key].min || values[key] > definitions[key].max,
  );
  const hasChanges = retentionKeys.some((key) => {
    const setting = settings.get(key);
    return setting && !setting.locked && setting.effectiveValue !== values[key];
  });

  const save = useMutation({
    mutationFn: async () => {
      for (const key of retentionKeys) {
        const setting = settings.get(key);
        if (setting && !setting.locked && setting.effectiveValue !== values[key]) {
          await updateAdminSetting({
            namespace: "retention",
            key,
            value: values[key],
            expectedVersion: setting.version,
          });
        }
      }
    },
    onSuccess: async () => {
      setDrafts({});
      toast.success(tr("默认数据保留策略已保存"));
      await queryClient.invalidateQueries({ queryKey: ["admin", "configuration"] });
      onSaved();
    },
  });
  useSetupDraft(hasChanges);

  return (
    <>
      {configuration.isLoading ? <AsyncLoading /> : null}
      {configuration.error ? (
        <AsyncError
          error={configuration.error}
          title={tr("无法读取数据生命周期配置")}
          remediation={tr("检查实例管理员权限和数据库连接。")}
          onRetry={() => void configuration.refetch()}
        />
      ) : null}
      {configuration.data ? (
        <RetentionDefaultPolicyCard
          settings={settings}
          values={values}
          saving={save.isPending}
          setup
          disabled={save.isPending || hasInvalidValue || !hasChanges}
          onChange={(key, value) =>
            setDrafts((current) => ({
              ...current,
              [key]: value,
            }))
          }
          onSave={() => setSaveDialogOpen(true)}
        />
      ) : null}
      <ReauthenticationDialog
        open={saveDialogOpen}
        onOpenChange={setSaveDialogOpen}
        onConfirmed={() => save.mutateAsync()}
        title={tr("确认修改数据生命周期")}
        description={tr("该修改影响整个 Instance 的新数据。请重新验证 Instance Owner 身份。")}
        confirmLabel={tr("验证并保存")}
      />
    </>
  );
}

function RetentionDefaultPolicyCard({
  settings,
  values,
  saving,
  disabled,
  onChange,
  onSave,
  setup = false,
}: {
  setup?: boolean;
  settings: Map<string, AdminSetting>;
  values: Record<RetentionKey, number>;
  saving: boolean;
  disabled: boolean;
  onChange: (key: RetentionKey, value: number) => void;
  onSave: () => void;
}) {
  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle>{tr("Instance 默认策略")}</CardTitle>
        <CardDescription>
          {tr("Deployment 锁定的字段需修改环境变量；其余字段保存后只影响新数据。")}
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-5">
        <FieldGroup>
          {retentionKeys.map((key) => {
            const definition = definitions[key];
            const setting = settings.get(key);
            const Icon = definition.icon;
            return (
              <Field
                key={key}
                orientation="responsive"
                data-disabled={setting?.locked || undefined}
              >
                <div className="flex min-w-56 items-start gap-3">
                  <span className="rounded-field border bg-muted p-2">
                    <Icon className="size-4" />
                  </span>
                  <div>
                    <FieldLabel htmlFor={key}>{definition.label}</FieldLabel>
                    <FieldDescription>{definition.description}</FieldDescription>
                  </div>
                </div>
                <div
                  className={
                    setup
                      ? "ml-auto flex flex-wrap items-center gap-2"
                      : "ml-auto flex items-center gap-2"
                  }
                >
                  <Input
                    id={key}
                    className="w-28"
                    type="number"
                    min={definition.min}
                    max={definition.max}
                    value={values[key]}
                    disabled={setting?.locked}
                    aria-invalid={values[key] < definition.min || values[key] > definition.max}
                    onChange={(event) => onChange(key, Number(event.target.value))}
                  />
                  <span className="text-sm text-muted-foreground">{tr("天")}</span>
                  <SourceBadge setting={setting} />
                </div>
              </Field>
            );
          })}
        </FieldGroup>
        <div
          className={
            setup
              ? "mt-6 flex flex-col gap-4 border-t pt-4 sm:flex-row sm:items-center sm:justify-between"
              : "mt-6 flex items-center justify-between gap-4 border-t pt-4"
          }
        >
          <p className="text-xs text-muted-foreground">
            {tr("缩短保留期不会自动删除历史数据，后续可在系统设置中预览并清理。")}
          </p>
          <Button onClick={onSave} disabled={disabled}>
            {saving ? tr("保存中…") : setup ? tr("保存并进入项目列表") : tr("保存默认策略")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function SourceBadge({ setting }: { setting?: AdminSetting }) {
  if (!setting) return null;
  const labels = {
    default: tr("内置默认"),
    instance: "Instance",
    project: "Project",
    deployment: "Deployment",
  };
  return (
    <Badge variant="outline">
      {setting.locked ? <LockKeyholeIcon className="size-3" /> : null}
      {labels[setting.source]}
    </Badge>
  );
}

function ProjectPolicy({
  project,
  aggregateDays,
  sourceMapDays,
  replayDays,
}: {
  project?: Project;
  aggregateDays: number;
  sourceMapDays: number;
  replayDays: number;
}) {
  if (!project) return <p className="text-sm text-muted-foreground">{tr("暂无可用 Project。")}</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {[
        [tr("原始事件"), tr("{0} 天", project.retentionDays), "Project override"],
        [tr("聚合指标"), tr("{0} 天", aggregateDays), tr("继承 Instance")],
        [
          "Source Map",
          sourceMapDays === 0 ? tr("跟随 Release") : tr("{0} 天", sourceMapDays),
          tr("继承 Instance"),
        ],
        [tr("会话回放"), tr("{0} 天", replayDays), tr("继承 Instance")],
      ].map(([label, value, source]) => (
        <div key={label} className="card bg-base-200 p-4">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
          <p className="mt-1 text-xs text-muted-foreground">{source}</p>
        </div>
      ))}
    </div>
  );
}

function MaintenanceJobs({
  jobs,
  loading,
  error,
}: {
  jobs: import("@/lib/api/admin").MaintenanceJob[];
  loading: boolean;
  error: Error | null;
}) {
  return (
    <Card className="h-fit">
      <CardHeader className="border-b">
        <CardTitle>{tr("后台维护任务")}</CardTitle>
        <CardDescription>{tr("正在运行的任务每 3 秒刷新。")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 pt-5">
        {loading ? <AsyncLoading /> : null}
        {error ? (
          <AsyncError
            error={error}
            title={tr("无法读取维护任务")}
            remediation={tr("确认 API 与 PostgreSQL 可用后重试。")}
          />
        ) : null}
        {!loading && jobs.length === 0 ? (
          <p className="text-sm text-muted-foreground">{tr("尚无历史数据维护任务。")}</p>
        ) : null}
        {jobs.map((job) => {
          const progress = job.totalSteps
            ? Math.round((job.completedSteps / job.totalSteps) * 100)
            : 0;
          return (
            <div key={job.id} className="card card-border space-y-2 bg-base-100 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">Project {job.projectId.slice(0, 8)}</p>
                  <p className="text-xs text-muted-foreground">
                    {tr("原始 ")}
                    {job.rawDays}
                    {tr(" 天 · 聚合")} {job.aggregateDays}
                    {tr(" 天")}
                  </p>
                </div>
                <Badge variant={job.status === "failed" ? "destructive" : "outline"}>
                  {job.status}
                </Badge>
              </div>
              <Progress value={progress} aria-label={tr("任务进度 {0}%", progress)} />
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>
                  {job.completedSteps}/{job.totalSteps}
                  {tr(" 批")}
                </span>
                <span>{progress}%</span>
              </div>
              {job.lastError ? <p className="text-xs text-destructive">{job.lastError}</p> : null}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function RetentionDialog({
  preview,
  verification,
  running,
  error,
  onOpenChange,
  onConfirm,
}: {
  preview: RetentionPreview | null;
  verification: ReturnType<typeof useReauthenticationCredentials>;
  running: boolean;
  error: Error | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={Boolean(preview)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{tr("确认处理历史数据")}</DialogTitle>
          <DialogDescription>
            {tr("预览令牌在 ")}
            {preview ? new Date(preview.expiresAt).toLocaleTimeString(formatLocale) : "—"}{" "}
            {tr("前有效，只能使用一次。")}
          </DialogDescription>
        </DialogHeader>
        {preview ? (
          <div className="space-y-4">
            <Alert variant={preview.cannotRestoreDeletedData ? "destructive" : "default"}>
              <TriangleAlertIcon />
              <AlertTitle>
                {preview.cannotRestoreDeletedData ? tr("包含不可逆删除") : tr("只更新数据到期时间")}
              </AlertTitle>
              <AlertDescription>
                {tr("影响 ")}
                {preview.affectedRows.toLocaleString(formatLocale)}
                {tr(" 行，其中预计删除")} {preview.deleteRows.toLocaleString(formatLocale)}
                {tr(" 行，共")} {preview.steps.length} {tr("个按月步骤。")}
              </AlertDescription>
            </Alert>
            <ReauthenticationFields
              fields={verification.fields}
              invalid={error ? !retentionErrorMessage(error) : false}
              disabled={running}
              description={tr("请重新验证 Instance Owner 身份。")}
            />
            {error ? (
              <p className="text-sm text-destructive" role="alert">
                {retentionErrorMessage(error) ??
                  reauthenticationErrorMessage(error, verification.fields.ldap)}
              </p>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tr("取消")}
          </Button>
          <Button
            variant="destructive"
            disabled={!verification.credentials || running}
            onClick={onConfirm}
          >
            {running ? tr("正在创建…") : tr("确认并创建任务")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
