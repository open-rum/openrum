import { capacityDetail, dependencyDetail } from "./serverLabels";
import { tr } from "@/i18n/admin";
import { formatLocale } from "@/i18n";
import { useQuery } from "@tanstack/react-query";
import {
  ActivityIcon,
  BoxIcon,
  CheckCircle2Icon,
  CheckIcon,
  CircleHelpIcon,
  Clock3Icon,
  CopyIcon,
  DatabaseIcon,
  HardDriveIcon,
  RefreshCwIcon,
  ServerCogIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";
import { AsyncError, AsyncLoading } from "@/components/ui/AsyncState";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeMockup } from "@/components/ui/code-mockup";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { adminOverviewQueryOptions, type AdminOverview } from "@/lib/api/admin";
import { dismissUpdateVersion, formatDisplayVersion, isUpdateDismissed } from "@/lib/api/version";
import { docsUrl } from "@/lib/docs";
import { upgradeCommand, type UpgradeCommand } from "@/lib/upgradeCommand";
import { cn } from "@/lib/utils";
import { AdminPageLayout } from "./AdminPageLayout";
import { writeClipboardText } from "@/lib/clipboard";

const dependencyIcons: Record<string, typeof DatabaseIcon> = {
  api: ServerCogIcon,
  postgres: DatabaseIcon,
  clickhouse: DatabaseIcon,
  redis: DatabaseIcon,
  kafka: ActivityIcon,
  "object-storage": HardDriveIcon,
  worker: ServerCogIcon,
};

export function AdminOverviewPage() {
  const query = useQuery(adminOverviewQueryOptions());

  return (
    <AdminPageLayout
      title={tr("实例运行概览")}
      description={tr("检查 OpenRUM 控制面、数据链路和依赖状态。页面不会显示连接串或凭证。")}
    >
      {query.isLoading ? <AdminOverviewSkeleton /> : null}
      {query.error ? (
        <AsyncError
          error={query.error}
          title={tr("无法加载实例状态")}
          remediation={tr("确认当前账号拥有实例管理员权限，并检查 API 服务。")}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {query.data ? <AdminOverviewContent overview={query.data} /> : null}
    </AdminPageLayout>
  );
}

function AdminOverviewContent({ overview }: { overview: AdminOverview }) {
  const healthy = overview.dependencies.filter((item) => item.status === "healthy").length;
  const unhealthy = overview.dependencies.filter((item) => item.status === "unhealthy").length;
  const unknown = overview.dependencies.filter((item) => item.status === "unknown").length;
  const [dismissedVersion, setDismissedVersion] = useState(() =>
    overview.update?.latestVersion && isUpdateDismissed(overview.update.latestVersion)
      ? overview.update.latestVersion
      : null,
  );
  const update = overview.update;
  const showUpdateAlert =
    Boolean(update?.updateAvailable && update.latestVersion) &&
    update?.latestVersion !== dismissedVersion;
  return (
    <div className="flex flex-col gap-5">
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label={tr("实例摘要")}>
        <SummaryCard
          icon={BoxIcon}
          label={tr("版本")}
          value={formatDisplayVersion(overview.version)}
          detail={versionCardDetail(overview)}
        />
        <SummaryCard
          icon={ServerCogIcon}
          label={tr("部署模式")}
          value={overview.deploymentMode === "kubernetes" ? "Kubernetes" : tr("单机 / Compose")}
          detail={tr("启动于 {0}", formatDateTime(overview.startedAt))}
        />
        <SummaryCard
          icon={Clock3Icon}
          label={tr("运行时间")}
          value={formatDuration(overview.uptimeSeconds)}
          detail={
            overview.lastMigrationAt
              ? tr("最近迁移 {0}", formatDateTime(overview.lastMigrationAt))
              : tr("迁移时间未知")
          }
        />
        <SummaryCard
          icon={ActivityIcon}
          label={tr("依赖健康")}
          value={
            unhealthy
              ? tr("{0} 项异常", unhealthy)
              : unknown
                ? tr("{0} 项待确认", unknown)
                : tr("{0} 项正常", healthy)
          }
          detail={tr("{0} 项正常 · {1} 项异常 · {2} 项待确认", healthy, unhealthy, unknown)}
          danger={unhealthy > 0}
        />
      </section>

      {showUpdateAlert && update ? (
        <Alert variant="info" role="status">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>
            {tr("发现新版本")} {formatDisplayVersion(update.latestVersion ?? "")}
          </AlertTitle>
          <AlertDescription className="flex flex-col gap-3">
            <p>
              {tr("当前运行 ")}
              {formatDisplayVersion(overview.version)}
              {update.publishedAt ? tr("，发布于 {0}", formatDateTime(update.publishedAt)) : ""}
              {tr("。可查看发布说明并按升级指南操作。")}
            </p>
            <UpgradeCommandBlock
              command={upgradeCommand(overview.version, update.latestVersion, overview.deployment)}
            />
            <div className="flex flex-wrap items-center gap-2">
              {update.releaseUrl ? (
                <a
                  className="link link-hover text-sm"
                  href={update.releaseUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {tr("查看 Release Notes")}
                </a>
              ) : null}
              <a
                className="link link-hover text-sm"
                href={docsUrl("self-hosting/upgrades/")}
                target="_blank"
                rel="noreferrer"
              >
                {tr("升级指南")}
              </a>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (!update.latestVersion) return;
                  dismissUpdateVersion(update.latestVersion);
                  setDismissedVersion(update.latestVersion);
                }}
              >
                {tr("忽略此版本")}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(340px,0.75fr)]">
        <Card>
          <CardHeader className="border-b">
            <CardTitle>{tr("依赖与服务")}</CardTitle>
            <CardDescription>{tr("状态检查失败不会暴露内部地址或认证信息。")}</CardDescription>
            <CardAction>
              <Badge variant={unhealthy ? "destructive" : unknown ? "secondary" : "success"}>
                {unhealthy ? tr("需要处理") : unknown ? tr("部分待确认") : tr("运行正常")}
              </Badge>
            </CardAction>
          </CardHeader>
          <CardContent className="-mb-(--card-spacing) divide-y px-0">
            {overview.dependencies.map((dependency) => {
              const Icon = dependencyIcons[dependency.id] ?? DatabaseIcon;
              return (
                <div
                  key={dependency.id}
                  className="grid gap-2 px-4 py-3 sm:grid-cols-[170px_110px_1fr_auto] sm:items-center"
                >
                  <div className="flex items-center gap-2 font-medium">
                    <Icon className="size-4 text-muted-foreground" />
                    {dependency.id === "object-storage" ? tr("对象存储") : dependency.label}
                  </div>
                  <StatusBadge status={dependency.status} />
                  <p className="text-sm text-muted-foreground">{dependencyDetail(dependency)}</p>
                  {dependency.latencyMs !== null ? (
                    <span className="font-mono text-xs text-muted-foreground">
                      {dependency.latencyMs} ms
                    </span>
                  ) : null}
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b">
            <CardTitle>{tr("数据链路")}</CardTitle>
            <CardDescription>{tr("用于判断数据是否仍在持续进入和落盘。")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <PipelineMetric
              icon={ActivityIcon}
              label={tr("最新事件")}
              value={
                overview.pipeline.latestEventAt
                  ? formatDateTime(overview.pipeline.latestEventAt)
                  : tr("暂无可用数据")
              }
            />
            <PipelineMetric
              icon={RefreshCwIcon}
              label={tr("Kafka 消费延迟")}
              value={
                overview.pipeline.kafkaLag === null
                  ? tr("尚未接入")
                  : tr("{0} 条", overview.pipeline.kafkaLag.toLocaleString(formatLocale))
              }
            />
            <PipelineMetric
              icon={TriangleAlertIcon}
              label={tr("失败维护任务")}
              value={
                overview.pipeline.failedJobs === null
                  ? tr("尚未接入")
                  : tr("{0} 个", overview.pipeline.failedJobs)
              }
            />
            <Capacity capacity={overview.pipeline.capacity} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function UpgradeCommandBlock({ command }: { command: UpgradeCommand | null }) {
  const [copied, setCopied] = useState(false);
  if (!command) return null;

  async function copyCommand(text: string) {
    try {
      await writeClipboardText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in insecure contexts; the command stays selectable.
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          {command.kind === "script"
            ? tr("在宿主机的 OpenRUM 部署目录（包含 .env.production 的目录）中执行：")
            : tr(
                "当前版本尚无升级脚本。请在宿主机的 OpenRUM 部署目录（包含 .env.production 的目录）中执行：",
              )}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void copyCommand(command.command)}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? tr("已复制") : tr("复制命令")}
        </Button>
      </div>
      <CodeMockup code={command.command} mode="shell" />
      <p className="text-xs text-base-content/70">
        {tr("升级前将检查版本兼容性与配置，并在线备份 PostgreSQL；检查未通过时不会更改现有部署。")}
      </p>
    </div>
  );
}

function versionCardDetail(overview: AdminOverview): string {
  const update = overview.update;
  if (!update || !update.checkEnabled || update.checkStatus === "disabled") {
    return tr("{0} · 已关闭自动检查", overview.environment);
  }
  if (update.checkStatus === "unavailable") {
    return tr("{0} · 暂时无法检查更新", overview.environment);
  }
  if (update.updateAvailable && update.latestVersion) {
    const latest = formatDisplayVersion(update.latestVersion);
    if (isUpdateDismissed(update.latestVersion)) {
      return tr("{0} · 已忽略 {1}", overview.environment, latest);
    }
    return tr("{0} · 发现新版本 {1}", overview.environment, latest);
  }
  if (update.latestVersion) {
    return tr("{0} · 已是最新", overview.environment);
  }
  return overview.environment;
}

function SummaryCard({
  icon: Icon,
  label,
  value,
  detail,
  danger = false,
}: {
  icon: typeof BoxIcon;
  label: string;
  value: string;
  detail: string;
  danger?: boolean;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription className="flex items-center gap-2">
          <Icon className="size-4" />
          {label}
        </CardDescription>
        <CardTitle className={cn("text-xl", danger && "text-destructive")}>{value}</CardTitle>
      </CardHeader>
      <CardContent className="text-xs text-muted-foreground">{detail}</CardContent>
    </Card>
  );
}

function StatusBadge({ status }: { status: AdminOverview["dependencies"][number]["status"] }) {
  if (status === "healthy")
    return (
      <Badge variant="success">
        <CheckCircle2Icon />
        {tr("正常")}
      </Badge>
    );
  if (status === "unhealthy")
    return (
      <Badge variant="destructive">
        <TriangleAlertIcon />
        {tr("异常")}
      </Badge>
    );
  if (status === "configured")
    return (
      <Badge variant="secondary">
        <CheckCircle2Icon />
        {tr("已配置")}
      </Badge>
    );
  return (
    <Badge variant="secondary">
      <CircleHelpIcon />
      {status === "not_configured" ? tr("未配置") : tr("待确认")}
    </Badge>
  );
}

function PipelineMetric({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof ActivityIcon;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="rounded-field bg-muted p-2">
        <Icon className="size-4" />
      </div>
      <div>
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-1 text-sm font-medium">{value}</p>
      </div>
    </div>
  );
}

const pressureVariant = {
  normal: "success",
  warning: "warning",
  critical: "destructive",
  unknown: "secondary",
} as const;

function Capacity({ capacity }: { capacity: AdminOverview["pipeline"]["capacity"] }) {
  const percent = capacity.usedPercent;
  const pressureLabel = {
    normal: tr("容量正常"),
    warning: tr("容量偏低"),
    critical: tr("容量紧急"),
    unknown: tr("状态未知"),
  }[capacity.pressure];
  return (
    <div className="flex flex-col gap-3">
      <Separator />
      <div className="flex items-start justify-between gap-3">
        <PipelineMetric
          icon={HardDriveIcon}
          label={tr("ClickHouse 所在磁盘")}
          value={
            percent === null
              ? tr("容量暂不可用")
              : tr(
                  "可用 {0} / 总量 {1}",
                  formatBytes(capacity.freeBytes!),
                  formatBytes(capacity.capacityBytes!),
                )
          }
        />
        <Badge variant={pressureVariant[capacity.pressure]}>{pressureLabel}</Badge>
      </div>
      {percent !== null ? (
        <>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                "h-full",
                capacity.pressure === "critical" ? "bg-destructive" : "bg-primary",
              )}
              style={{ width: `${percent}%` }}
            />
          </div>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>
              {tr("不可用")} {percent.toFixed(1)}%
            </span>
            <span>
              {tr("占用及预留")} {formatBytes(capacity.usedBytes!)}
            </span>
          </div>
        </>
      ) : null}
      {capacity.automaticSamplingActive ? (
        <Alert variant={capacity.ingestBlocked ? "destructive" : "warning"}>
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>
            {capacity.ingestBlocked ? tr("数据接入已暂停") : tr("自动降采样已启用")}
          </AlertTitle>
          <AlertDescription>
            {capacity.ingestBlocked
              ? tr("Ingest 正在丢弃新上报，ClickHouse 降回 90% 以下后自动恢复。")
              : tr(
                  "Browser SDK 采样率临时限制为 {0}%，达到 95% 后暂停数据接入。",
                  Math.round((capacity.automaticSamplingRate ?? 0) * 100),
                )}
          </AlertDescription>
        </Alert>
      ) : null}
      <p className="text-xs text-muted-foreground">{capacityDetail(capacity)}</p>
    </div>
  );
}

function AdminOverviewSkeleton() {
  return (
    <AsyncLoading>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-28" />
        ))}
      </div>
      <div className="grid gap-5 xl:grid-cols-[1.45fr_0.75fr]">
        <Skeleton className="h-96" />
        <Skeleton className="h-96" />
      </div>
    </AsyncLoading>
  );
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat(formatLocale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}
function formatDuration(seconds: number) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  return days ? tr("{0} 天 {1} 小时", days, hours) : tr("{0} 小时", hours);
}
function formatBytes(value: number) {
  return `${new Intl.NumberFormat(formatLocale, { maximumFractionDigits: 1 }).format(value / 1024 ** 3)} GiB`;
}
