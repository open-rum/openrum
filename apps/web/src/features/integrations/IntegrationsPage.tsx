import { tr, formatLocale } from "@/i18n";
import SiModelcontextprotocol from "@icons-pack/react-simple-icons/icons/SiModelcontextprotocol";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import {
  BellIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  FilesIcon,
  KeyRoundIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { ConsolePage, ConsolePageHeader } from "@/components/layout/ConsolePage";
import { AsyncError } from "@/components/ui/AsyncState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProjectPlatformIcon, findProjectPlatform } from "@/features/projects/projectPlatforms";
import { getSymbolProfile, supportsDebugArtifacts } from "@/features/releases/symbolProfile";
import { SnippetCode } from "@/features/onboarding/SnippetCode";
import { channelKind } from "@/features/settings/channels/channelKinds";
import { ChannelKindIcon } from "@/features/settings/channels/ChannelKindIcon";
import { getChannels } from "@/lib/api/alerts";
import { getConnectionStatus } from "@/lib/api/client";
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
  artifactState,
  summarizeAuthProviders,
  summarizeChannels,
  type IntegrationState,
} from "./integrations";
import { toast } from "sonner";
import { writeClipboardText } from "@/lib/clipboard";

const stateBadges: Record<
  IntegrationState,
  { label: string; variant: "success" | "warning" | "destructive" | "ghost" | "sky" }
> = {
  preview: { label: tr("仅供预览"), variant: "sky" },
  empty: { label: tr("待上传"), variant: "ghost" },
  incomplete: { label: tr("未全部就绪"), variant: "warning" },
  ready: { label: tr("已就绪"), variant: "success" },
  connected: { label: tr("已接入"), variant: "success" },
  enabled: { label: tr("已启用"), variant: "success" },
  waiting: { label: tr("等待数据"), variant: "warning" },
  disabled: { label: tr("未启用"), variant: "ghost" },
  unconfigured: { label: tr("未配置"), variant: "ghost" },
  unknown: { label: tr("无法确认"), variant: "ghost" },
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
      <ConsolePage width="narrow">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-64 w-full" />
      </ConsolePage>
    );
  if (project.error || !project.data)
    return (
      <ConsolePage width="narrow">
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
    <ConsolePage width="narrow" className="[--page-gap:1rem]">
      <ConsolePageHeader title={tr("集成")} />
      <MCPIntegration />
      <IntegrationGroup title={tr("当前项目")}>
        <SdkIntegration project={project} />
        {supportsDebugArtifacts(project.sdkPlatform) && <ArtifactIntegration project={project} />}
      </IntegrationGroup>
      <IntegrationGroup title={tr("当前组织")}>
        <ChannelsIntegration project={project} />
      </IntegrationGroup>
      {instanceOwner && (
        <IntegrationGroup title={tr("当前实例")}>
          <AuthenticationIntegration />
        </IntegrationGroup>
      )}
    </ConsolePage>
  );
}

function IntegrationGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2">
      <h2 className="text-sm font-medium text-base-content/70">{title}</h2>
      <div className="divide-y divide-base-300 rounded-box border border-base-300 bg-base-100">
        {children}
      </div>
    </section>
  );
}

function IntegrationRow({
  icon,
  heading: Heading = "h3",
  title,
  state,
  description,
  actions,
}: {
  icon: ReactNode;
  heading?: "h2" | "h3";
  title: string;
  state?: IntegrationState;
  description: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:px-5">
      <div className="flex min-w-0 flex-1 basis-72 items-center gap-3">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-field border border-base-300 bg-base-100 [&>svg]:size-5"
        >
          {icon}
        </span>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Heading className="text-sm font-semibold">{title}</Heading>
            {state ? <StateBadge state={state} /> : <Skeleton className="h-4 w-14" />}
          </div>
          <div className="text-sm break-words text-base-content/70">{description}</div>
        </div>
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-x-4 gap-y-2 text-sm">
        {actions}
      </div>
    </div>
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

function MCPIntegration() {
  const availability = useQuery(mcpAvailabilityQueryOptions());
  const state = availability.data;
  const [expanded, setExpanded] = useState(false);
  const preview = state === "preview";
  const configurable = state === "enabled" || preview;
  const title = tr("AI 工具（MCP）");
  const descriptions = {
    enabled: tr("通过 Cursor、Claude Code 等工具只读查询错误、性能和会话。"),
    preview: tr("演示环境仅展示配置示例，请在自己的实例中连接 AI 工具。"),
    disabled: tr("请联系实例管理员开启 MCP 服务。"),
    unknown: tr("暂时无法确认 MCP 服务状态，请重试。"),
  };
  return (
    <section className="rounded-box border border-base-300 bg-base-100" aria-label={title}>
      <IntegrationRow
        icon={<SiModelcontextprotocol />}
        heading="h2"
        title={title}
        state={state}
        description={state ? descriptions[state] : tr("正在加载…")}
        actions={
          <>
            <a
              className="link link-hover text-base-content/70"
              href={docsUrl("product/mcp/")}
              target="_blank"
              rel="noreferrer"
            >
              {tr("查看文档")}
            </a>
            {state === "unknown" && (
              <Button
                variant="outline"
                size="sm"
                disabled={availability.isFetching}
                onClick={() => void availability.refetch()}
              >
                {tr("重试")}
              </Button>
            )}
            {configurable && (
              <Button
                size="sm"
                aria-expanded={expanded}
                aria-controls="mcp-configuration"
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? tr("收起配置") : preview ? tr("预览配置") : tr("查看配置")}
                <ChevronDownIcon className={cn(expanded && "rotate-180")} aria-hidden="true" />
              </Button>
            )}
          </>
        }
      />
      <div id="mcp-configuration" hidden={!configurable || !expanded}>
        {configurable && expanded && <MCPConfiguration preview={preview} />}
      </div>
    </section>
  );
}

function MCPConfiguration({ preview }: { preview: boolean }) {
  const { copied, copy } = useCopy();
  const origin = window.location.origin;
  const endpoint = mcpEndpoint(origin);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 border-t border-base-300 p-4 sm:p-5">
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
        {preview
          ? tr("示例地址不可用，请勿在演示中输入真实令牌。")
          : tr(
              "请将 <YOUR_ACCESS_TOKEN> 替换为个人访问令牌。令牌仅具备只读权限，且不会超过您在组织中的角色。",
            )}
      </p>

      {!preview && (
        <Button asChild variant="outline" size="sm" className="w-fit">
          <Link to="/settings/account/access-tokens">
            <KeyRoundIcon data-icon="inline-start" />
            {tr("管理访问令牌")}
          </Link>
        </Button>
      )}
    </div>
  );
}

function SdkIntegration({ project }: { project: Project }) {
  const canManageKeys = project.role === "owner" || project.role === "admin";
  const connection = useQuery({
    queryKey: ["connection-status", project.id],
    queryFn: ({ signal }) => getConnectionStatus(project.id, signal),
    staleTime: 30_000,
    refetchInterval: 30_000,
  });

  const platform = findProjectPlatform(project.sdkPlatform);
  const lastEventAt = connection.data?.lastEventReceivedAt;
  const state = connection.isPending ? undefined : sdkConnectionState(connection.data);
  function description() {
    if (connection.isPending) return tr("正在加载…");
    if (!connection.data) return tr("暂时无法读取 SDK 状态。");
    if (!lastEventAt) {
      return !canManageKeys && state === "waiting"
        ? tr("请联系 Owner 或 Admin 获取 DSN")
        : tr("尚未收到事件");
    }
    const time = new Intl.DateTimeFormat(formatLocale, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(lastEventAt));
    return tr("最近收到事件 {0}", time);
  }
  return (
    <IntegrationRow
      icon={<ProjectPlatformIcon platform={project.sdkPlatform} />}
      title={platform ? `${platform.label} SDK` : "SDK"}
      state={state}
      description={description()}
      actions={
        <>
          {canManageKeys && (
            <Link
              className="link link-hover text-base-content/70"
              to="/settings/project/$projectId/keys"
              params={{ projectId: project.id }}
            >
              {tr("管理项目密钥")}
            </Link>
          )}
          <Button asChild variant="outline" size="sm">
            <Link to="/projects/$projectId/onboarding" params={{ projectId: project.id }}>
              {tr("接入指引")}
            </Link>
          </Button>
        </>
      }
    />
  );
}

function ArtifactIntegration({ project }: { project: Project }) {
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

  const latest = releases.data ? (releases.data.releases[0] ?? null) : undefined;
  const loading =
    sourceMaps.isPending || (sourceMaps.data?.storage === "ready" && releases.isPending);
  const state = loading ? undefined : artifactState(sourceMaps.data, latest);
  function description() {
    if (loading) return tr("正在加载…");
    if (state === "unconfigured") return tr("请先在实例设置中配置对象存储。");
    if (state === "unavailable") return tr("对象存储暂时不可用。");
    if (state === "unknown") return tr("暂时无法读取文件状态。");
    if (!latest) return tr("上传版本文件，帮助还原错误堆栈。");
    if (!latest.artifactCount) return tr("版本 {0} 尚未上传文件。", latest.version);
    return tr(
      "最新版本 {0} · {1}/{2} 个文件就绪",
      latest.version,
      latest.readyCount,
      latest.artifactCount,
    );
  }
  return (
    <IntegrationRow
      icon={<FilesIcon />}
      title={getSymbolProfile(project.sdkPlatform).artifactLabel}
      state={state}
      description={description()}
      actions={
        <Button asChild variant="outline" size="sm">
          <Link to="/settings/project/$projectId/sourcemaps" params={{ projectId: project.id }}>
            {tr("查看版本")}
          </Link>
        </Button>
      }
    />
  );
}

function ChannelsIntegration({ project }: { project: Project }) {
  const channels = useQuery({
    queryKey: ["channels", project.organizationId],
    queryFn: ({ signal }) => getChannels(project.organizationId, signal),
    retry: false,
  });

  const summary = channels.data && summarizeChannels(channels.data.channels);
  return (
    <IntegrationRow
      icon={<BellIcon />}
      title={tr("通知渠道")}
      state={channels.isPending ? undefined : (summary?.state ?? "unknown")}
      description={
        channels.isPending ? (
          tr("正在加载…")
        ) : !summary ? (
          tr("暂时无法加载通知渠道。")
        ) : !summary.counts.size ? (
          tr("添加通知渠道后，可在告警规则中选择接收渠道。")
        ) : (
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {Array.from(summary.counts, ([kind, count]) => (
              <span key={kind} className="inline-flex items-center gap-1.5">
                <ChannelKindIcon kind={kind} size="sm" />
                {channelKind(kind)?.name ?? kind}{" "}
                {tr("{0}/{1} 个已启用", count.enabled, count.total)}
              </span>
            ))}
          </div>
        )
      }
      actions={
        <>
          <Link
            className="link link-hover text-base-content/70"
            to="/projects/$projectId/alerts"
            params={{ projectId: project.id }}
          >
            {tr("查看告警规则")}
          </Link>
          <Button asChild variant="outline" size="sm">
            <Link to="/settings/org/channels">
              {channels.data?.canManage ? tr("管理通知渠道") : tr("查看通知渠道")}
            </Link>
          </Button>
        </>
      }
    />
  );
}

function AuthenticationIntegration() {
  const authentication = useQuery({
    queryKey: ["admin", "authentication"],
    queryFn: ({ signal }) => getAdminAuthentication(signal),
    retry: false,
  });
  const providers = authentication.data
    ? summarizeAuthProviders(authentication.data.providers)
    : undefined;

  const enabled = providers?.filter((provider) => provider.enabled > 0);
  function providerState(): IntegrationState | undefined {
    if (authentication.isPending) return undefined;
    if (!providers) return "unknown";
    if (enabled?.length) return "enabled";
    return providers.some((provider) => provider.state === "disabled")
      ? "disabled"
      : "unconfigured";
  }
  return (
    <IntegrationRow
      icon={<ShieldCheckIcon />}
      title={tr("身份认证（SSO）")}
      state={providerState()}
      description={
        authentication.isPending
          ? tr("正在加载登录方式…")
          : !enabled
            ? tr("暂时无法加载登录方式。")
            : enabled.length
              ? enabled.map((provider) => provider.label).join(" · ")
              : tr("尚未启用外部登录方式。")
      }
      actions={
        <Button asChild variant="outline" size="sm">
          <Link to="/settings/instance/authentication">{tr("管理登录方式")}</Link>
        </Button>
      }
    />
  );
}
