import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { tr } from "@/i18n";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Check, Copy, Key, Warning } from "@phosphor-icons/react";
import { ConsolePage, ConsolePageHeader } from "@/components/layout/ConsolePage";
import { Button } from "@/components/ui/button";
import {
  canManageProjects,
  createProject,
  isNativeSDKPlatform,
  listOrganizations,
  type Project,
  type SDKPlatform,
} from "@/lib/api/projects";
import {
  useCurrentOrganization,
  useOrganizationSelector,
} from "@/lib/projects/currentOrganization";
import { recordProductEvent } from "@/lib/telemetry/productEvents";
import { ResourceSamplingNotice } from "@/features/usage/ResourceSamplingNotice";
import { DEFAULT_RESOURCE_SAMPLE_RATE } from "@/lib/api/resources";
import { SliderField } from "@/components/ui/slider-field";
import { ProjectPlatformSelector } from "./ProjectPlatformSelector";
import { validateProjectOrigins } from "./projectOrigins";
import { toast } from "sonner";
import { writeClipboardText } from "@/lib/clipboard";

const DEFAULT_ALLOWED_ORIGINS = "http://localhost:4173";

export function ProjectCreatePage() {
  const currentOrganization = useCurrentOrganization();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [eventRate, setEventRate] = useState(1);
  const [resourceRate, setResourceRate] = useState(DEFAULT_RESOURCE_SAMPLE_RATE);
  const [originsValue, setOriginsValue] = useState(DEFAULT_ALLOWED_ORIGINS);
  const [showOriginIssues, setShowOriginIssues] = useState(false);
  const originsRef = useRef<HTMLTextAreaElement>(null);
  const originValidation = validateProjectOrigins(originsValue);
  const originIssues = showOriginIssues ? originValidation.issues : [];
  const [createdProject, setCreatedProject] = useState<Project | null>(null);
  const [copied, setCopied] = useState(false);
  const [sdkPlatform, setSDKPlatform] = useState<SDKPlatform>("javascript");
  const isNativePlatform = isNativeSDKPlatform(sdkPlatform);
  const organizationsQuery = useQuery({
    queryKey: ["organizations"],
    queryFn: listOrganizations,
  });
  const organizations = useMemo(
    () => organizationsQuery.data?.organizations.filter((item) => !item.system) ?? [],
    [organizationsQuery.data],
  );

  const [activeOrganizationId, setOrganizationId] = useOrganizationSelector(organizations);
  const organization = organizations.find((item) => item.id === activeOrganizationId);
  const canCreate = organization ? canManageProjects(organization.role) : false;
  const projectMutation = useMutation({
    mutationFn: ({
      organizationId,
      input,
    }: {
      organizationId: string;
      input: Parameters<typeof createProject>[1];
    }) => createProject(organizationId, input),
    onSuccess: async (project, { organizationId }) => {
      recordProductEvent("project_created", project.id);
      setCopied(false);
      setCreatedProject(project);
      await queryClient.invalidateQueries({ queryKey: ["projects", organizationId] });
      void queryClient.invalidateQueries({
        queryKey: ["project-list-summaries", organizationId],
        refetchType: "none",
      });
      await navigate({ to: "/projects/$projectId/onboarding", params: { projectId: project.id } });
    },
  });
  const organizationError = organizationsQuery.error ? (
    <div className="mt-2 flex items-center justify-between gap-3">
      <p className="text-sm text-error" role="alert">
        {tr("组织加载失败，请重试。")}
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void organizationsQuery.refetch()}
      >
        {tr("重试")}
      </Button>
    </div>
  ) : null;

  if (organizationsQuery.data && !organization) {
    return (
      <ConsolePage width="narrow">
        <ConsolePageHeader
          title={tr("创建项目")}
          description={
            currentOrganization?.organization?.system
              ? tr("系统组织只能保留内置的控制台监控项目。请切换到其他组织或创建组织。")
              : tr("创建组织后即可添加项目。")
          }
          actions={
            <Button
              onClick={(event) => currentOrganization?.openCreateOrganization(event.currentTarget)}
            >
              {tr("创建组织")}
            </Button>
          }
        />
        {organizationError}
      </ConsolePage>
    );
  }

  return (
    <ConsolePage width="narrow" className="mx-auto max-w-[744px]">
      <ConsolePageHeader
        title={tr("创建项目")}
        description={tr("填写项目信息，下一步接入 SDK。")}
      />

      {createdProject?.dsn ? (
        <OneTimeProjectKey
          project={createdProject}
          copied={copied}
          onCopy={async () => {
            try {
              await writeClipboardText(createdProject.dsn ?? "");
              setCopied(true);
            } catch {
              toast.error(tr("复制失败，请手动复制 DSN"));
            }
          }}
          onDismiss={() => setCreatedProject(null)}
        />
      ) : null}

      <div className="card card-border bg-base-100">
        <div className="card-body gap-6">
          <section
            aria-labelledby="project-organization-label"
            className="border-b border-base-300 pb-6"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 id="project-organization-label" className="text-sm font-medium">
                {tr("所属组织")}
              </h2>
              {organization ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={projectMutation.isPending}
                  onClick={(event) =>
                    currentOrganization?.openCreateOrganization(event.currentTarget)
                  }
                >
                  {tr("新建组织")}
                </Button>
              ) : null}
            </div>
            {organizationsQuery.isLoading ? (
              <p className="mt-2 text-sm text-base-content/70" role="status">
                {tr("正在加载组织…")}
              </p>
            ) : organizations.length > 1 ? (
              <NativeSelect
                className="mt-2 w-full"
                aria-labelledby="project-organization-label"
                value={activeOrganizationId}
                disabled={projectMutation.isPending}
                onChange={(event) => setOrganizationId(event.target.value)}
              >
                {organizations.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </NativeSelect>
            ) : organization ? (
              <p className="mt-2 text-sm text-base-content/85">{organization.name}</p>
            ) : null}
            {organizationError}
          </section>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!organization || !canCreate || projectMutation.isPending) return;
              if (!isNativePlatform) {
                setShowOriginIssues(true);
                if (originValidation.issues.length) {
                  originsRef.current?.focus();
                  return;
                }
              }
              const form = new FormData(event.currentTarget);
              projectMutation.mutate({
                organizationId: organization.id,
                input: {
                  name: String(form.get("name") ?? "").trim(),
                  description: String(form.get("description") ?? "").trim() || undefined,
                  sdkPlatform,
                  allowedOrigins: isNativePlatform ? [] : originValidation.origins,
                  eventSampleRate: eventRate,
                  resourceSampleRate: resourceRate,
                  apiSampleRate: Number(form.get("apiSampleRate") ?? 0.2),
                  errorSampleRate: Number(form.get("errorSampleRate") ?? 1),
                },
              });
            }}
          >
            <fieldset disabled={!canCreate || projectMutation.isPending} className="space-y-5">
              <FormField label={tr("项目名称")}>
                <Input
                  className="mt-2"
                  name="name"
                  required
                  maxLength={120}
                  placeholder={tr("例如：商城 H5")}
                />
              </FormField>
              <FormField label={tr("项目描述（可选）")}>
                <Textarea
                  autoGrow={false}
                  name="description"
                  className="mt-2 font-mono"
                  maxLength={500}
                  rows={2}
                />
              </FormField>
              <ProjectPlatformSelector
                value={sdkPlatform}
                onValueChange={setSDKPlatform}
                disabled={projectMutation.isPending}
                description={tr("创建后提供对应平台的接入指引。")}
              />
              {isNativePlatform ? (
                <div className="rounded-box border border-base-300 bg-base-200/60 px-4 py-3 text-sm text-base-content/75">
                  {tr("原生 Android 应用请求不携带 Origin 头，创建时无需配置允许上报的站点。")}
                </div>
              ) : (
                <div>
                  <label htmlFor="project-origins" className="block text-sm font-medium">
                    {tr("允许上报的站点")}
                  </label>
                  <Textarea
                    autoGrow={false}
                    id="project-origins"
                    ref={originsRef}
                    name="allowedOrigins"
                    required
                    rows={3}
                    className="mt-2 font-mono"
                    value={originsValue}
                    onChange={(event) => setOriginsValue(event.target.value)}
                    onBlur={() => setShowOriginIssues(true)}
                    onInvalid={() => setShowOriginIssues(true)}
                    aria-invalid={originIssues.length > 0}
                    aria-describedby={`project-origins-hint${originIssues.length ? " project-origins-errors" : ""}`}
                    placeholder={"https://www.example.com\nhttp://localhost:4173"}
                  />
                  <p id="project-origins-hint" className="mt-2 text-xs text-base-content/70">
                    {tr("每行一个，包含协议和端口（如有），不含路径或结尾斜杠。")}
                  </p>
                  {originIssues.length ? (
                    <ul
                      id="project-origins-errors"
                      className="mt-2 space-y-2 text-sm"
                      aria-live="polite"
                    >
                      {originIssues.map((issue) => (
                        <li key={issue.line}>
                          <p className="text-error">
                            {issue.line ? tr("第 {0} 行：", issue.line) : ""}
                            {issue.message}
                          </p>
                          {issue.suggestion ? (
                            <button
                              type="button"
                              className="btn btn-link mt-1 h-auto min-h-0 justify-start p-0 text-left font-normal whitespace-normal text-base-content underline-offset-4 break-all"
                              onClick={() => {
                                setOriginsValue((current) =>
                                  current
                                    .split("\n")
                                    .map((line, index) =>
                                      index === issue.line - 1 ? issue.suggestion! : line,
                                    )
                                    .join("\n"),
                                );
                                originsRef.current?.focus();
                              }}
                            >
                              {tr("改为 ")}
                              {issue.suggestion}
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              )}
              <details className="collapse collapse-arrow mt-5 border border-base-300">
                <summary className="collapse-title text-sm font-medium">
                  {tr("采样设置 · 可选")}
                </summary>
                <div className="collapse-content">
                  <p className="text-sm text-base-content/70">
                    {tr(
                      "默认事件与错误采样 100%，API 采样 20%，静态资源采样 10%（失败资源按错误采样率 100% 上报）。创建后可在数据管理中调整。",
                    )}
                  </p>
                  <div className="mt-5 grid gap-5 sm:grid-cols-2">
                    <SliderField
                      name="eventSampleRate"
                      label={tr("事件采样率")}
                      min={0}
                      max={1}
                      scale={100}
                      step={10}
                      defaultValue={1}
                      onValueChange={setEventRate}
                      format={(value) => `${Math.round(value * 100)}%`}
                    />
                    <SliderField
                      name="apiSampleRate"
                      label={tr("API 采样率")}
                      min={0}
                      max={1}
                      scale={100}
                      step={10}
                      defaultValue={0.2}
                      format={(value) => `${Math.round(value * 100)}%`}
                    />
                    <SliderField
                      name="errorSampleRate"
                      label={tr("错误采样率")}
                      hint={tr("建议保持 100%")}
                      min={0}
                      max={1}
                      scale={100}
                      step={10}
                      defaultValue={1}
                      format={(value) => `${Math.round(value * 100)}%`}
                    />
                    <SliderField
                      name="resourceSampleRate"
                      label={tr("静态资源采样率")}
                      min={0}
                      max={1}
                      scale={100}
                      step={5}
                      defaultValue={DEFAULT_RESOURCE_SAMPLE_RATE}
                      onValueChange={setResourceRate}
                      format={(value) => `${Math.round(value * 100)}%`}
                    />
                  </div>
                  <ResourceSamplingNotice resourceRate={resourceRate} eventRate={eventRate} />
                </div>
              </details>
            </fieldset>
            {!canCreate && organization ? (
              <p role="status" className="alert alert-warning alert-soft mt-5 text-sm">
                {tr("只有组织 Owner 或 Admin 可以创建项目。")}
              </p>
            ) : null}
            {projectMutation.error ? (
              <p className="mt-5 text-sm text-error" role="alert">
                {projectMutation.error.message}
              </p>
            ) : null}
            <div className="mt-6 flex items-center justify-end gap-3 border-t border-base-300 pt-5">
              {projectMutation.isPending ? (
                <Button variant="ghost" disabled>
                  {tr("取消")}
                </Button>
              ) : (
                <Button asChild variant="ghost">
                  <Link to="/projects">{tr("取消")}</Link>
                </Button>
              )}
              <Button type="submit" disabled={!canCreate || projectMutation.isPending}>
                {projectMutation.isPending ? tr("正在创建…") : tr("创建并接入")}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </ConsolePage>
  );
}

function FormField({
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
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        {label}
        {hint ? <small className="text-xs font-normal text-muted-foreground">{hint}</small> : null}
      </span>
      {children}
    </label>
  );
}

function OneTimeProjectKey({
  project,
  copied,
  onCopy,
  onDismiss,
}: {
  project: Project;
  copied: boolean;
  onCopy: () => void;
  onDismiss: () => void;
}) {
  const dsn = project.dsn ?? "";
  const snippet = `import { init } from "@openrum/browser";\n\ninit({\n  dsn: "${dsn}"\n});`;
  return (
    <section
      className="mt-6 rounded-box border border-warning/40 bg-warning/10 p-6 text-base-content"
      aria-labelledby="dsn-created"
    >
      <div className="flex items-start gap-3">
        <Warning className="mt-0.5 size-5 shrink-0" weight="fill" />
        <div className="min-w-0 flex-1">
          <h2 id="dsn-created" className="text-base font-semibold">
            {project.name}
            {tr(" 已创建")}
          </h2>
          <p className="mt-1 text-sm leading-6 opacity-80">
            {tr("DSN 是浏览器公开的只写连接串，之后也可以在项目设置中查看和复制。")}
          </p>
          <code className="mt-4 block overflow-x-auto rounded-field border border-warning/30 bg-base-100 px-3 py-2.5 font-mono text-sm whitespace-nowrap text-base-content">
            {dsn}
          </code>
          <pre className="mt-3 overflow-x-auto rounded-field border border-warning/30 bg-base-100 p-3 font-mono text-xs leading-5 text-base-content/85">
            {snippet}
          </pre>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={onCopy}>
              {copied ? <Check weight="bold" /> : <Copy />}
              {copied ? tr("已复制") : tr("复制 DSN")}
            </Button>
            <Button type="button" variant="ghost" onClick={onDismiss}>
              <Key />
              {tr(" 关闭")}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
