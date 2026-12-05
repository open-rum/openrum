import { useQuery } from "@tanstack/react-query";
import { ArrowUpRightIcon, CopyIcon, InfoIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { AsyncError } from "@/components/ui/AsyncState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { BehaviorTimeline } from "@/features/events/BehaviorTimeline";
import { getSessionTimelinePage, sessionRange, type SessionSummary } from "@/lib/api/sessions";
import { SessionClientMeta } from "./SessionClientMeta";
import { sessionDetailHrefFromList } from "./sessionNavigation";
import { sessionPreviewEvents } from "./sessionPreviewEvents";

const previewEventLimit = 50;

export function SessionPreviewDrawer({
  projectId,
  session,
  open,
  onOpenChange,
}: {
  projectId: string;
  session?: SessionSummary;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const range = session ? sessionRange(session) : undefined;
  const timeline = useQuery({
    queryKey: [
      "session-preview",
      projectId,
      session?.sessionId,
      range?.from,
      range?.to,
      previewEventLimit,
    ],
    queryFn: ({ signal }) =>
      getSessionTimelinePage(
        {
          projectId,
          sessionId: session!.sessionId,
          from: range!.from,
          to: range!.to,
          limit: previewEventLimit,
        },
        signal,
      ),
    enabled: open && Boolean(session && range),
  });
  const summary = timeline.data?.session ?? session;
  const scopeDiffers = Boolean(
    session &&
    summary &&
    (session.events !== summary.events || session.durationSeconds !== summary.durationSeconds),
  );
  const routeHeading = summary
    ? summary.exitRoute && summary.exitRoute !== summary.entryRoute
      ? `${summary.entryRoute || "未知入口"} → ${summary.exitRoute}`
      : summary.entryRoute || "会话预览"
    : "会话预览";

  return (
    <Drawer open={open} onOpenChange={onOpenChange} direction="right">
      <DrawerContent className="session-preview-drawer sm:max-w-[520px]">
        <DrawerHeader className="session-preview-drawer__header">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <DrawerTitle className="truncate" title={routeHeading}>
                {routeHeading}
              </DrawerTitle>
              <DrawerDescription className="truncate font-mono">
                会话 ID：{summary?.sessionId ?? "正在读取会话"}
              </DrawerDescription>
            </div>
            <DrawerClose asChild>
              <Button variant="ghost" size="icon" aria-label="关闭会话预览">
                <XIcon />
              </Button>
            </DrawerClose>
          </div>
        </DrawerHeader>

        <div className="session-preview-drawer__body">
          {summary ? (
            <>
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline">{summary.environment || "未知环境"}</Badge>
                {summary.release ? <Badge variant="outline">{summary.release}</Badge> : null}
                {summary.errors ? <Badge variant="destructive">{summary.errors} 错误</Badge> : null}
                {summary.apiFailures ? (
                  <Badge variant="warning">{summary.apiFailures} API 失败</Badge>
                ) : null}
                {summary.slowestApiMs >= 1000 ? (
                  <Badge variant="warning">
                    慢请求 {(summary.slowestApiMs / 1000).toFixed(1)}s
                  </Badge>
                ) : null}
              </div>

              {scopeDiffers ? (
                <p role="status" className="alert alert-soft alert-info py-2 text-xs">
                  当前可查询 {summary.events} 个事件（{formatDuration(summary.durationSeconds)}
                  ），与列表统计略有差异。
                </p>
              ) : null}

              <dl className="session-preview-facts">
                <Fact
                  label="用户 ID"
                  value={<span className="break-all font-mono">{summary.userId || "未设置"}</span>}
                />
                <Fact
                  label="访客 ID"
                  value={
                    <span className="break-all font-mono">{summary.visitorId || "未采集"}</span>
                  }
                />
                <Fact
                  label="访问时间"
                  value={`${formatDateTime(summary.startedAt)} – ${formatTime(summary.endedAt)}`}
                />
                <Fact label="会话时长" value={formatDuration(summary.durationSeconds)} />
                <Fact
                  label="客户端"
                  value={
                    <SessionClientMeta
                      country={summary.country}
                      deviceType={summary.deviceType}
                      browser={summary.browser}
                      os={summary.os}
                    />
                  }
                />
                <Fact
                  label="事件构成"
                  value={`${summary.pageViews} 页面 · ${summary.customEvents} 自定义 · ${summary.events} 总事件`}
                />
              </dl>
            </>
          ) : null}

          <section
            className="session-preview-timeline"
            aria-labelledby="session-preview-timeline-title"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <h3 id="session-preview-timeline-title" className="!m-0">
                  行为与异常预览
                </h3>
                <TooltipProvider delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className="inline-flex text-base-content/55 hover:text-base-content"
                        aria-label="预览范围说明"
                      >
                        <InfoIcon className="size-3.5" aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-72">
                      优先展示前 50 条已保留事件中的最多 6
                      条行为与异常；点击事件标题可直接定位到完整详情。
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>
              <span className="text-xs text-base-content/60">点击事件可查看详情</span>
            </div>
            {timeline.isLoading ? (
              <div className="grid gap-2">
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </div>
            ) : null}
            {timeline.error ? (
              <AsyncError
                error={timeline.error}
                title="预览加载失败"
                remediation="会话摘要仍然可用，可打开完整详情后重试。"
                onRetry={() => void timeline.refetch()}
              />
            ) : null}
            {timeline.data && summary ? (
              <BehaviorTimeline
                breadcrumbs={[]}
                sessionTimeline={{
                  ...timeline.data,
                  events: sessionPreviewEvents(timeline.data.events),
                  truncated: false,
                }}
                projectId={projectId}
                from={timeline.data.from}
                to={timeline.data.to}
                eventHref={(event) => sessionDetailHrefFromList(projectId, summary, event.eventId)}
              />
            ) : null}
          </section>
        </div>

        <DrawerFooter className="session-preview-drawer__footer flex-row gap-2">
          {summary ? (
            <>
              <Button asChild className="flex-1">
                <a href={sessionDetailHrefFromList(projectId, summary)}>
                  查看完整详情
                  <ArrowUpRightIcon data-icon="inline-end" />
                </a>
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(summary.sessionId)
                    .then(() => toast.success("已复制会话 ID"));
                }}
              >
                <CopyIcon data-icon="inline-start" />
                复制 ID
              </Button>
            </>
          ) : null}
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

function formatDuration(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}m ${seconds % 60}s`
    : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
