import { NativeSetup } from "./NativeSetup";
import { locale } from "@/i18n";
import { commerceNames } from "@/features/events/eventMetadata";
import { tr } from "@/i18n/onboarding";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  ChevronRightIcon,
  ChevronDownIcon,
  SendIcon,
  TriangleAlertIcon as AlertTriangleIcon,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { docsUrl } from "@/lib/docs";
import { devMockMode } from "@/demo/mode";
import { Skeleton } from "@/components/ui/skeleton";
import { ConsoleLink, ConsolePage, ConsolePageHeader } from "@/components/layout/ConsolePage";
import { getConnectionStatus, sendTestEvent } from "@/lib/api/client";
import {
  getProject,
  listOrganizations,
  isNativeSDKPlatform,
  type SDKPlatform,
} from "@/lib/api/projects";
import { recordProductEvent } from "@/lib/telemetry/productEvents";
import { ProjectCreatePage } from "@/features/projects/ProjectCreatePage";
import { getSymbolProfile, supportsDebugArtifacts } from "@/features/releases/symbolProfile";
import { uploadTokensPath } from "@/features/releases/releaseLinks";
import { ConnectionHealth } from "./ConnectionHealth";
import { SdkSetupCard } from "./SdkSetupCard";

export function OnboardingPage() {
  const { projectId: routeProjectId } = useParams({ strict: false }) as { projectId?: string };
  const organizations = useQuery({ queryKey: ["organizations"], queryFn: listOrganizations });
  const project = useQuery({
    queryKey: ["project", routeProjectId],
    queryFn: ({ signal }) => getProject(routeProjectId!, signal),
    enabled: Boolean(routeProjectId),
  });

  if (organizations.isLoading || project.isLoading) return <OnboardingLoading />;
  if (!organizations.data?.organizations.length || !routeProjectId) return <ProjectCreatePage />;
  if (!project.data) return <ProjectCreatePage />;
  return <ProjectOnboarding key={project.data.id} project={project.data} />;
}

function ProjectOnboarding({
  project,
}: {
  project: NonNullable<Awaited<ReturnType<typeof getProject>>>;
}) {
  const statusQuery = useQuery({
    queryKey: ["connection-status", project.id],
    queryFn: ({ signal }) => getConnectionStatus(project.id, signal),
    refetchInterval: (query) => {
      const current = query.state.data;
      if (current?.lastEventQueryableAt && current.sdkConnected !== false) return 30_000;
      if (current?.lastEventReceivedAt) return 5_000;
      if (current?.lastSdkSeenAt) return 3_000;
      return Math.min(10_000, 2_000 * 2 ** Math.min(query.state.fetchFailureCount, 2));
    },
  });
  const testMutation = useMutation({
    mutationFn: () => sendTestEvent(project.id),
    onSuccess: () => void statusQuery.refetch(),
  });
  const status = statusQuery.data;
  const queryableAt = status?.lastEventQueryableAt;
  const seen = status?.sdkConnected ?? Boolean(status?.lastSdkSeenAt);
  const hasData = seen && Boolean(queryableAt);
  const recentRejection =
    status?.lastRejectReason &&
    (!status.lastRejectAt ||
      !status.lastEventReceivedAt ||
      Date.parse(status.lastRejectAt) >= Date.parse(status.lastEventReceivedAt));
  useEffect(() => {
    if (hasData) recordProductEvent("first_event_queryable", project.id);
  }, [project.id, hasData]);
  const canSendTest =
    project.role !== "viewer" &&
    import.meta.env.VITE_DEMO_MODE !== "true" &&
    !(import.meta.env.DEV && devMockMode);
  const platform = project.sdkPlatform;
  const mobile = isNativeSDKPlatform(platform);
  const guide = mobile
    ? `sdk/${platform}/`
    : ["react", "vue", "nextjs"].includes(platform)
      ? "sdk/browser/" + platform + "/"
      : "sdk/browser/";

  return (
    <ConsolePage width="narrow">
      <ConsolePageHeader
        className="[&>div]:flex-row [&>div]:justify-between"
        title={tr("接入指引")}
        titleId="onboarding-title"
        actions={
          <Button variant="outline" size="sm" asChild>
            <a href={docsUrl(guide)} target="_blank" rel="noreferrer">
              {tr("接入文档")}
              <ArrowUpRightIcon />
            </a>
          </Button>
        }
      />

      {status ? <ConnectionHealth status={status} /> : null}
      {statusQuery.error ? (
        <Alert variant="destructive">
          <AlertTriangleIcon />
          <AlertTitle>{tr("无法读取连接状态")}</AlertTitle>
          <AlertDescription>
            {statusQuery.error.message}
            {tr(" 请确认 API 与 Redis 正常后重试。")}
          </AlertDescription>
        </Alert>
      ) : null}

      {statusQuery.isLoading ? (
        <Skeleton className="h-24" aria-label={tr("正在检查 SDK 接入状态")} />
      ) : (
        <SdkSetupCard
          project={project}
          initiallyCollapsed={hasData && !!status?.keyConfigured && !recentRejection}
        />
      )}

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="text-base font-semibold">{tr("验证接入")}</h2>
            <p role="status" className="mt-1 text-sm text-base-content/70">
              {statusQuery.error
                ? tr("暂时无法确认接入状态。")
                : !status
                  ? tr("正在检查 SDK 接入状态")
                  : recentRejection
                    ? mobile
                      ? tr("请检查拒收原因，修正配置后重新启动应用。")
                      : tr("请先检查上方的拒收原因，再刷新接入页面。")
                    : !seen
                      ? mobile
                        ? tr("在真机或模拟器上运行应用并切换页面，接收状态会自动更新。")
                        : tr("打开已安装 SDK 的页面并操作一次，这里会自动更新。")
                      : !queryableAt
                        ? tr("已检测到 SDK 请求，等待数据可查询。")
                        : tr("已检测到 SDK 请求，可前往仪表盘查看数据。")}
            </p>
          </div>
          {hasData ? (
            <Button asChild>
              <Link to="/projects/$projectId/overview" params={{ projectId: project.id }}>
                {tr("进入仪表盘")}
                <ChevronRightIcon />
              </Link>
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={statusQuery.isFetching}
              onClick={() => void statusQuery.refetch()}
            >
              {tr("刷新状态")}
            </Button>
          )}
        </CardContent>
      </Card>

      {platform === "react-native" && <NativeSetup projectId={project.id} />}
      {(supportsDebugArtifacts(platform) || canSendTest) && (
        <section className="space-y-2" aria-labelledby="onboarding-advanced">
          <h2 id="onboarding-advanced" className="text-sm font-medium text-base-content/70">
            {tr("进阶配置")}
          </h2>
          <div className="divide-y divide-base-300 rounded-box border border-base-300 bg-base-100">
            {(!mobile || platform === "react-native" || platform === "wechat-miniprogram") && (
              <EventNamingGuide platform={platform} />
            )}
            {supportsDebugArtifacts(platform) && (
              <ConsoleLink
                href={uploadTokensPath(project.id)}
                className="flex items-center gap-3 px-5 py-4 text-sm hover:bg-base-200/50"
              >
                <span className="flex flex-1 flex-wrap items-baseline gap-x-3 gap-y-1">
                  <strong className="font-medium">
                    {getSymbolProfile(platform).artifactLabel}
                  </strong>
                  <span className="text-base-content/65">{tr("管理上传令牌，还原错误堆栈。")}</span>
                </span>
                <ChevronRightIcon className="size-4" />
              </ConsoleLink>
            )}
            {canSendTest && (
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-sm font-medium hover:bg-base-200/50 [&::-webkit-details-marker]:hidden">
                  {tr("服务端诊断")}
                  <ChevronDownIcon className="size-4 group-open:rotate-180" />
                </summary>
                <div className="space-y-3 px-5 pb-4 text-sm">
                  <p className="text-base-content/70">
                    {tr("测试事件只检查服务端接收能力，不验证客户端 SDK，也不计入仪表盘指标。")}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => testMutation.mutate()}
                    disabled={testMutation.isPending}
                  >
                    <SendIcon />
                    {testMutation.isPending ? tr("发送中…") : tr("发送测试事件")}
                  </Button>
                  {testMutation.data && (
                    <p role="status">
                      {tr("服务端已接收测试事件。")}{" "}
                      <code className="break-all">{testMutation.data.eventId}</code>
                    </p>
                  )}
                  {testMutation.error && (
                    <p className="text-destructive" role="alert">
                      {testMutation.error.message}
                    </p>
                  )}
                </div>
              </details>
            )}
          </div>
        </section>
      )}
    </ConsolePage>
  );
}

function OnboardingLoading() {
  return (
    <ConsolePage width="narrow">
      <Skeleton className="h-24" />
      <Skeleton className="h-96" aria-label={tr("正在加载 SDK 配置")} />
    </ConsolePage>
  );
}

function EventNamingGuide({ platform }: { platform: SDKPlatform }) {
  const [expanded, setExpanded] = useState(false);
  const zh = locale === "zh";
  const sdkPkg =
    platform === "react-native"
      ? "@openrum/react-native"
      : platform === "wechat-miniprogram"
        ? "@openrum/wechat-miniprogram"
        : "@openrum/browser";
  const samplePlatform =
    platform === "react-native"
      ? "React Native"
      : platform === "wechat-miniprogram"
        ? "WeChat Mini Program"
        : "H5";
  return (
    <details className="group" onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-sm font-medium hover:bg-base-200/50 [&::-webkit-details-marker]:hidden">
        {zh ? "自定义事件命名指南" : "Custom event naming guide"}
        <ChevronDownIcon className="size-4 group-open:rotate-180" />
      </summary>
      {expanded && (
        <div className="space-y-3 px-5 pb-5 text-sm">
          <p>
            {zh
              ? "用固定的小写英文名称，单词用下划线分隔。订单号、支付渠道等变化的值放在 attributes，金额等数值放在 measurements。"
              : "Use stable snake_case names. Put changing values in attributes and numeric values in measurements."}
          </p>
          <p className="text-base-content/70">
            {zh
              ? "内置电商仪表盘按以下名称统计，收入读取 purchase 的 amount 数值。"
              : "The built-in commerce dashboard uses these names and reads revenue from the amount measurement on purchase."}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {Object.entries(commerceNames).map(([name, titles]) => (
              <div
                key={name}
                className="flex justify-between gap-3 rounded-field bg-base-200/60 px-3 py-2"
              >
                <code>{name}</code>
                <span>{titles[zh ? 0 : 1]}</span>
              </div>
            ))}
          </div>
          <p>
            {zh
              ? "其他业务可自行命名，例如支付失败用 payment_failed。无需预先创建，首次上报后即可在事件页分析。"
              : "Choose your own names for other actions, such as payment_failed. Events appear after the first report."}
          </p>
          <pre className="overflow-auto rounded-box bg-base-200 p-4 text-xs">
            <code>{`import { captureEvent } from "${sdkPkg}";

captureEvent("payment_failed", {
  attributes: { platform: "${samplePlatform}", psp: "Airwallex", payment_method: "Apple Pay", reason: "Timeout" },
  measurements: { amount: 29.99, duration_ms: 30000 }
});`}</code>
          </pre>
          <p className="text-base-content/70">
            {zh
              ? "事件名长度为 1–80 个字符。请避开 openrum. 前缀和自动点击事件 ui.click。"
              : "Use 1–80 characters. Avoid the openrum. prefix and the reserved ui.click event."}
          </p>
        </div>
      )}
    </details>
  );
}
