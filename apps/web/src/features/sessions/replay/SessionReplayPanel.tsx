import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDownIcon, ChevronUpIcon, PlayCircleIcon } from "lucide-react";
import { tr } from "@/i18n/sessions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getSessionReplay } from "@/lib/api/replays";
import type { ReplayTimelineMarker } from "./ReplayPlayerCore";
import { formatReplayTime } from "./replaySync";
import { cn } from "@/lib/utils";

const LazyReplayPlayerCore = lazy(() => import("./ReplayPlayerCore"));

class ReplayErrorBoundary extends Component<
  { children: ReactNode; fallbackTitle: string; fallbackDescription: string },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <Alert variant="warning">
          <AlertTitle>{this.props.fallbackTitle}</AlertTitle>
          <AlertDescription>{this.props.fallbackDescription}</AlertDescription>
        </Alert>
      );
    }
    return this.props.children;
  }
}

export interface SessionReplayPanelProps {
  projectId: string;
  sessionId: string;
  defaultOpen?: boolean;
  embedded?: boolean;
  className?: string;
  initialSeekEpochMs?: number | null;
  seekEpochMs?: number | null;
  seekNonce?: number;
  errorTimestampsMs?: number[];
  markers?: ReplayTimelineMarker[];
  onTimeUpdate?: (epochMs: number) => void;
}

export function SessionReplayPanel({
  projectId,
  sessionId,
  defaultOpen = true,
  embedded = false,
  className,
  initialSeekEpochMs,
  seekEpochMs,
  seekNonce,
  errorTimestampsMs,
  markers,
  onTimeUpdate,
}: SessionReplayPanelProps) {
  const [open, setOpen] = useState(defaultOpen);
  const replayQuery = useQuery({
    queryKey: ["session-replay", projectId, sessionId],
    queryFn: ({ signal }) => getSessionReplay(projectId, sessionId, signal),
    enabled: Boolean(projectId && sessionId),
    staleTime: 60_000,
  });

  const replay = replayQuery.data;
  const durationMs = replay
    ? Math.max(0, Date.parse(replay.endedAt) - Date.parse(replay.startedAt))
    : 0;

  const content = (
    <div className={embedded ? "flex flex-col gap-3" : "mt-3"}>
      {embedded && replay ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="secondary">
            {replay.triggerKind === "manual" ? tr("手动触发") : tr("报错触发")}
          </Badge>
          <Badge variant="secondary">
            {replay.privacyMode === "strict" ? tr("严格脱敏") : tr("平衡脱敏")}
          </Badge>
          <span className="text-base-content/70">
            {tr("时长 {0} · {1} 个分片", formatReplayTime(durationMs), replay.segmentCount)}
          </span>
        </div>
      ) : null}
      {replayQuery.isLoading ? (
        <Skeleton className="h-72 w-full rounded-field" />
      ) : replayQuery.error ? (
        <Alert variant="warning">
          <AlertTitle>{tr("回放信息加载失败")}</AlertTitle>
          <AlertDescription>{tr("请稍后重试，事件时间线仍可正常查看。")}</AlertDescription>
        </Alert>
      ) : replay && replay.storageState !== "ready" ? (
        <Alert variant="warning">
          <AlertTitle>{tr("对象存储当前不可用")}</AlertTitle>
          <AlertDescription>
            {tr("回放元数据已记录，但对象存储未配置或暂时不可访问，无法读取回放分片。")}
          </AlertDescription>
        </Alert>
      ) : replay ? (
        <ReplayErrorBoundary
          fallbackTitle={tr("回放暂时无法播放")}
          fallbackDescription={tr("请刷新页面后重试，事件时间线仍可正常查看。")}
        >
          <Suspense fallback={<Skeleton className="h-72 w-full rounded-field" />}>
            <LazyReplayPlayerCore
              projectId={projectId}
              replay={replay}
              initialSeekEpochMs={initialSeekEpochMs}
              seekEpochMs={seekEpochMs}
              seekNonce={seekNonce}
              errorTimestampsMs={errorTimestampsMs}
              markers={markers}
              onTimeUpdate={onTimeUpdate}
            />
          </Suspense>
        </ReplayErrorBoundary>
      ) : null}
    </div>
  );

  if (embedded) {
    return content;
  }

  return (
    <section
      className={cn("min-w-0 rounded-box border border-base-300 bg-base-100 p-4", className)}
      aria-labelledby="session-replay-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <PlayCircleIcon className="size-4 text-base-content/70" aria-hidden="true" />
          <h2 id="session-replay-heading" className="text-sm font-semibold text-base-content">
            {tr("会话回放")}
          </h2>
          {replay ? (
            <>
              <Badge variant="secondary">
                {replay.triggerKind === "manual" ? tr("手动触发") : tr("报错触发")}
              </Badge>
              <Badge variant="secondary">
                {replay.privacyMode === "strict" ? tr("严格脱敏") : tr("平衡脱敏")}
              </Badge>
              <span className="text-xs text-base-content/70">
                {tr("时长 {0} · {1} 个分片", formatReplayTime(durationMs), replay.segmentCount)}
              </span>
            </>
          ) : null}
        </div>
        <Button size="sm" variant="ghost" onClick={() => setOpen((value) => !value)}>
          {open ? (
            <>
              <ChevronUpIcon className="size-4" />
              {tr("收起播放器")}
            </>
          ) : (
            <>
              <ChevronDownIcon className="size-4" />
              {tr("展开播放器")}
            </>
          )}
        </Button>
      </div>

      {open ? content : null}
    </section>
  );
}
