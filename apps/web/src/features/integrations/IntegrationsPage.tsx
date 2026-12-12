import { tr, formatLocale } from "@/i18n";
import { devMockMode } from "@/demo/mode";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { CheckIcon, CopyIcon, KeyRoundIcon, TriangleAlertIcon } from "lucide-react";
import { ConsolePage, ConsolePageHeader } from "@/components/layout/ConsolePage";
import { AsyncError } from "@/components/ui/AsyncState";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProviderIcon } from "@/features/auth/ProviderIcon";
import { SnippetCode } from "@/features/onboarding/SnippetCode";
import { cdnSnippet, integrationSnippet } from "@/features/onboarding/sdkSnippets";
import { ChannelKindIcon } from "@/features/settings/channels/ChannelKindIcon";
import { getChannels } from "@/lib/api/alerts";
import { getConnectionStatus, listProjectKeys } from "@/lib/api/client";
import { mcpAvailabilityQueryOptions } from "@/lib/api/mcp";
import { getProject, type Project } from "@/lib/api/projects";
import { getSourceMapStatus, listReleases } from "@/lib/api/releases";
import { getAdminAuthentication } from "@/lib/auth/providers";
import { sessionQueryOptions } from "@/lib/auth/session";
import { docsUrl } from "@/lib/docs";
import { cn } from "@/lib/utils";
import {
  claudeCodeMCPCommand,
  cursorMCPConfig,
  mcpEndpoint,
  sdkConnectionState,
  sourceMapState,
  summarizeAuthProviders,
  summarizeChannels,
  type ChannelSummary,
  type IntegrationState,
} from "./integrations";
import { toast } from "sonner";
import { writeClipboardText } from "@/lib/clipboard";

const stateBadges: Record<
  IntegrationState,
  { label: string; variant: "success" | "warning" | "destructive" | "secondary" }
> = {
  connected: { label: tr("已接入"), variant: "success" },
  enabled: { label: tr("已启用"), variant: "success" },
  waiting: { label: tr("等待数据"), variant: "warning" },
  disabled: { label: tr("未启用"), variant: "secondary" },
  unconfigured: { label: tr("未配置"), variant: "secondary" },
  unknown: { label: tr("无法确认"), variant: "secondary" },
  unavailable: { label: tr("不可用"), variant: "destructive" },
};

function StateBadge({ state }: { state: IntegrationState }) {
  const badge = stateBadges[state];
  return <Badge variant={badge.variant}>{badge.label}</Badge>;
}

export function IntegrationsPage() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const project = useQuery({
    queryKey: ["project", projectId],
    queryFn: ({ signal }) => getProject(projectId!, signal),
    enabled: Boolean(projectId),
  });
  if (project.isPending)
    return (
      <ConsolePage width="wide">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-6 h-64 w-full" />
      </ConsolePage>
    );
  if (project.error || !project.data)
    return (
      <ConsolePage width="wide">
        <AsyncError
          error={project.error}
          title={tr("无法加载项目")}
          remediation={tr("请确认您仍是该项目所在组织的成员。")}
          onRetry={() => void project.refetch()}
        />
      </ConsolePage>
    );
  return <ProjectIntegrations key={project.data.id} project={project.data} />;
}

export function ProjectIntegrations({ project }: { project: Project }) {
  const session = useQuery(sessionQueryOptions());
  const instanceOwner = session.data?.instanceRole === "instance_owner";
  return (
    <ConsolePage width="wide">
      <ConsolePageHeader
        title={tr("集成")}
        description={tr("查看当前项目可用的集成方式及其接入状态，并前往对应页面完成配置。")}
      />
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <MCPCard className="lg:col-span-2" />
        <SdkCard className="lg:col-span-2" project={project} />
        <ChannelsCard className={instanceOwner ? undefined : "lg:col-span-2"} project={project} />
        {instanceOwner ? <AuthenticationCard /> : null}
      </div>
    </ConsolePage>
  );
}

function IntegrationCard({
  title,
  description,
  state,
  actions,
  className,
  children,
}: {
  title: string;
  description: string;
  state?: IntegrationState;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("card card-border min-w-0 bg-base-100", className)} aria-label={title}>
      <div className="card-body gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="card-title text-base">{title}</h2>
              {state ? <StateBadge state={state} /> : null}
            </div>
            <p className="mt-1 text-sm text-base-content/70">{description}</p>
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
        {children}
      </div>
    </section>
  );
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  return {
    copied,
    copy: (key: string, value: string) => {
      void writeClipboardText(value).then(
        () => {
          setCopied(key);
          window.setTimeout(() => setCopied((current) => (current === key ? null : current)), 1800);
        },
        () => toast.error(tr("复制失败，请手动复制")),
      );
    },
  };
}

function CodeBlock({
  label,
  value,
  copyLabel,
  copied,
  onCopy,
}: {
  label: string;
  value: string;
  copyLabel: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="min-w-0 overflow-hidden rounded-box border border-base-300 bg-base-200">
      <div className="flex items-center justify-between gap-3 border-b border-base-300 px-4 py-2">
        <span className="min-w-0 font-mono text-xs break-all text-base-content/70">{label}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onCopy}
          aria-label={copied ? tr("已复制") : copyLabel}
          title={copied ? tr("已复制") : copyLabel}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </Button>
      </div>
      <pre className="overflow-x-auto p-4 text-sm leading-6" tabIndex={0} aria-label={label}>
        <SnippetCode value={value} command={label === tr("终端")} />
      </pre>
    </div>
  );
}

function MCPCard({ className }: { className?: string }) {
  const availability = useQuery(mcpAvailabilityQueryOptions());
  const { copied, copy } = useCopy();
  const origin = window.location.origin;
  const endpoint = mcpEndpoint(origin);
  const state: IntegrationState | undefined = availability.data
    ? availability.data === "disabled"
      ? "disabled"
      : availability.data === "enabled"
        ? "enabled"
        : "unknown"
    : undefined;
  return (
    <IntegrationCard
      className={className}
      title={tr("AI 工具（MCP）")}
      description={tr(
        "Cursor、Claude Code 等 AI 编程工具可通过 MCP 使用个人访问令牌读取 OpenRUM 中的错误、性能与会话数据。",
      )}
      state={state}
      actions={
        <>
          <Button asChild variant="outline" size="sm">
            <a href={docsUrl("product/mcp/")} target="_blank" rel="noreferrer">
              {tr("查看文档")}
            </a>
          </Button>
          <Button asChild size="sm">
            <Link to="/settings/account/access-tokens">
              <KeyRoundIcon data-icon="inline-start" />
              {tr("管理访问令牌")}
            </Link>
          </Button>
        </>
      }
    >
      {availability.data === "disabled" ? (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertTitle>{tr("当前实例未启用 MCP 服务")}</AlertTitle>
          <AlertDescription>
            {tr("启用后才能通过以下地址接入 AI 工具，请联系实例管理员开启 MCP 服务。")}
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="text-sm text-base-content/70">{tr("端点地址")}</span>
        <code className="min-w-0 rounded-field border border-base-300 bg-base-200 px-2 py-1 font-mono text-sm break-all">
          {endpoint}
        </code>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={copied === "endpoint" ? tr("已复制") : tr("复制端点地址")}
          title={copied === "endpoint" ? tr("已复制") : tr("复制端点地址")}
          onClick={() => copy("endpoint", endpoint)}
        >
          {copied === "endpoint" ? <CheckIcon /> : <CopyIcon />}
        </Button>
      </div>
      <Tabs defaultValue="claude-code" className="gap-3">
        <TabsList aria-label={tr("AI 工具")}>
          <TabsTrigger value="claude-code">Claude Code</TabsTrigger>
          <TabsTrigger value="cursor">Cursor</TabsTrigger>
        </TabsList>
        <TabsContent value="claude-code">
          <CodeBlock
            label={tr("终端")}
            value={claudeCodeMCPCommand(origin)}
            copyLabel={tr("复制命令")}
            copied={copied === "claude-code"}
            onCopy={() => copy("claude-code", claudeCodeMCPCommand(origin))}
          />
        </TabsContent>
        <TabsContent value="cursor">
          <CodeBlock
            label=".cursor/mcp.json"
            value={cursorMCPConfig(origin)}
            copyLabel={tr("复制配置")}
            copied={copied === "cursor"}
            onCopy={() => copy("cursor", cursorMCPConfig(origin))}
          />
        </TabsContent>
      </Tabs>
      <p className="text-sm text-base-content/70">
        {import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode)
          ? tr("示例地址不可用，请勿在演示中输入真实令牌。")
          : tr(
              "请将 <YOUR_ACCESS_TOKEN> 替换为个人访问令牌。令牌仅具备只读权限，且不会超过您在组织中的角色。",
            )}
      </p>
    </IntegrationCard>
  );
}

type SnippetPlatform = "react" | "vue" | "nextjs" | "script";

const snippetPlatforms: Array<{ value: SnippetPlatform; label: string; file: string }> = [
  { value: "react", label: "React", file: "src/main.tsx" },
  { value: "vue", label: "Vue", file: "src/main.ts" },
  { value: "nextjs", label: "Next.js", file: "app/openrum.tsx" },
  { value: "script", label: "<script>", file: "HTML" },
];

function defaultSnippetPlatform(project: Project): SnippetPlatform {
  return project.sdkPlatform === "react" ||
    project.sdkPlatform === "vue" ||
    project.sdkPlatform === "nextjs"
    ? project.sdkPlatform
    : project.sdkPlatform === "javascript"
      ? "script"
      : "react";
}

function SdkCard({ project, className }: { project: Project; className?: string }) {
  const canManageKeys = project.role === "owner" || project.role === "admin";
  const connection = useQuery({
    queryKey: ["connection-status", project.id],
    queryFn: ({ signal }) => getConnectionStatus(project.id, signal),
    staleTime: 30_000,
    refetchInterval: 30_000,
  });
  const keys = useQuery({
    queryKey: ["project-keys", project.id],
    queryFn: ({ signal }) => listProjectKeys(project.id, signal),
    enabled: canManageKeys,
  });
  const sourceMaps = useQuery({
    queryKey: ["sourcemap-status", project.id],
    queryFn: ({ signal }) => getSourceMapStatus(project.id, signal),
    retry: false,
  });
  const releases = useQuery({
    queryKey: ["releases", project.id, "latest"],
    queryFn: ({ signal }) => listReleases(project.id, { limit: 1 }, signal),
    retry: false,
  });
  const dsn = keys.data?.keys.find((key) => key.isDefault && !key.revokedAt)?.dsn ?? null;
  const [platform, setPlatform] = useState<SnippetPlatform>(() => defaultSnippetPlatform(project));
  const { copied, copy } = useCopy();
  const snippet =
    platform === "script"
      ? cdnSnippet(dsn, project.environment, "async")
      : integrationSnippet(platform, dsn, project.environment);
  const latestRelease = releases.data?.releases[0];
  const lastEventAt = connection.data?.lastEventReceivedAt;
  return (
    <IntegrationCard
      className={className}
      title={tr("前端接入（SDK 与 Source Map）")}
      description={tr("查看 Browser SDK 的接入状态，获取初始化代码，并管理 Source Map 与版本。")}
      state={connection.isPending ? undefined : sdkConnectionState(connection.data)}
      actions={
        <Button asChild variant="outline" size="sm">
          <Link to="/projects/$projectId/onboarding" params={{ projectId: project.id }}>
            {tr("接入指引")}
          </Link>
        </Button>
      }
    >
      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <StatusRow label={tr("最近收到事件")}>
            {connection.isPending
              ? tr("正在加载…")
              : lastEventAt
                ? new Intl.DateTimeFormat(formatLocale, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(lastEventAt))
                : tr("尚未收到事件")}
          </StatusRow>
          <StatusRow label="Project Key / DSN">
            {canManageKeys ? (
              <Link
                className="link"
                to="/settings/project/$projectId/keys"
                params={{ projectId: project.id }}
              >
                {tr("管理项目密钥")}
              </Link>
            ) : (
              tr("请联系 Owner 或 Admin 获取 DSN")
            )}
          </StatusRow>
          <div className="flex flex-col gap-2 border-t border-base-300 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-medium">Source Map</h3>
              {sourceMaps.isPending ? null : (
                <StateBadge
                  state={sourceMapState(
                    sourceMaps.data,
                    releases.isSuccess ? Boolean(latestRelease) : undefined,
                  )}
                />
              )}
            </div>
            <p className="text-sm text-base-content/70">
              {latestRelease
                ? tr(
                    "最近版本 {0}，已就绪 {1}/{2} 个文件。",
                    latestRelease.version,
                    latestRelease.readyCount,
                    latestRelease.artifactCount,
                  )
                : sourceMaps.data?.storage === "not_configured"
                  ? tr("实例尚未配置对象存储，暂时无法上传 Source Map。")
                  : tr("上传 Source Map 后，错误堆栈将还原为源代码位置。")}
            </p>
            <Link
              className="link w-fit text-sm"
              to="/settings/project/$projectId/sourcemaps"
              params={{ projectId: project.id }}
            >
              {tr("管理 Source Map 与版本")}
            </Link>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <Tabs value={platform} onValueChange={(value) => setPlatform(value as SnippetPlatform)}>
            <TabsList aria-label={tr("接入方式")}>
              {snippetPlatforms.map((option) => (
                <TabsTrigger key={option.value} value={option.value}>
                  {option.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <CodeBlock
            label={snippetPlatforms.find((option) => option.value === platform)!.file}
            value={snippet}
            copyLabel={tr("复制代码")}
            copied={copied === "sdk"}
            onCopy={() => copy("sdk", snippet)}
          />
          <p className="text-sm text-base-content/70">
            {tr(
              "推荐通过 npm 安装 @openrum/browser；使用 <script> 方式时，建议将 SDK 脚本托管至自有 CDN。",
            )}
          </p>
        </div>
      </div>
    </IntegrationCard>
  );
}

function StatusRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
      <span className="text-base-content/70">{label}</span>
      <span className="min-w-0 text-right">{children}</span>
    </div>
  );
}

function ChannelsCard({ project, className }: { project: Project; className?: string }) {
  const channels = useQuery({
    queryKey: ["channels", project.organizationId],
    queryFn: ({ signal }) => getChannels(project.organizationId, signal),
    retry: false,
  });
  const summary = channels.data ? summarizeChannels(channels.data.channels) : undefined;
  return (
    <IntegrationCard
      className={className}
      title={tr("通知与告警渠道")}
      description={tr("告警规则触发后，将通过组织内已启用的渠道发送通知。")}
      actions={
        <Button asChild variant="outline" size="sm">
          <Link to="/settings/org/channels">{tr("管理通知渠道")}</Link>
        </Button>
      }
    >
      {channels.error ? (
        <p className="text-sm text-base-content/70">{tr("暂时无法加载通知渠道。")}</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          <ChannelTile kind="feishu" name={tr("飞书机器人")} summary={summary?.feishu} />
          <ChannelTile kind="webhook" name={tr("自定义 Webhook")} summary={summary?.webhook} />
        </ul>
      )}
      <Link
        className="link w-fit text-sm"
        to="/projects/$projectId/alerts"
        params={{ projectId: project.id }}
      >
        {tr("查看告警规则")}
      </Link>
    </IntegrationCard>
  );
}

function ChannelTile({
  kind,
  name,
  summary,
}: {
  kind: string;
  name: string;
  summary?: ChannelSummary;
}) {
  return (
    <li>
      <Link
        to="/settings/org/channels"
        className="flex items-center gap-3 rounded-box border border-base-300 p-3 transition-colors hover:bg-base-200"
      >
        <ChannelKindIcon kind={kind} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{name}</span>
          <span className="block text-xs text-base-content/70">
            {summary
              ? summary.total > 0
                ? tr("{0}/{1} 个已启用", summary.enabled, summary.total)
                : tr("尚未添加")
              : tr("正在加载…")}
          </span>
        </span>
        {summary ? <StateBadge state={summary.state} /> : null}
      </Link>
    </li>
  );
}

function AuthenticationCard({ className }: { className?: string }) {
  const authentication = useQuery({
    queryKey: ["admin", "authentication"],
    queryFn: ({ signal }) => getAdminAuthentication(signal),
    retry: false,
  });
  const providers = authentication.data
    ? summarizeAuthProviders(authentication.data.providers)
    : undefined;
  return (
    <IntegrationCard
      className={className}
      title={tr("身份认证（SSO）")}
      description={tr("控制台登录方式对整个实例生效，仅 Instance Owner 可查看和修改。")}
      actions={
        <Button asChild variant="outline" size="sm">
          <Link to="/settings/instance/authentication">{tr("管理登录方式")}</Link>
        </Button>
      }
    >
      {authentication.error ? (
        <p className="text-sm text-base-content/70">{tr("暂时无法加载登录方式。")}</p>
      ) : !providers ? (
        <p className="text-sm text-base-content/70">{tr("正在加载登录方式…")}</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {providers.map((provider) => (
            <li key={provider.kind}>
              <Link
                to="/settings/instance/authentication"
                className="flex items-center gap-3 rounded-box border border-base-300 p-3 transition-colors hover:bg-base-200"
              >
                <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-field border border-base-300">
                  <ProviderIcon kind={provider.kind} />
                </span>
                <span className="min-w-0 flex-1 text-sm font-medium">{provider.label}</span>
                <StateBadge state={provider.state} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </IntegrationCard>
  );
}
