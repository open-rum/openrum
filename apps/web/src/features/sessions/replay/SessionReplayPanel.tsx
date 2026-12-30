import { Component, lazy, Suspense, type ReactNode } from "react";
import { useSessionReplay } from "./useSessionReplay";
import { tr } from "@/i18n/sessions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { ReplayTimelineMarker } from "./ReplayPlayerCore";
import { formatReplayTime } from "./replaySync";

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
  initialSeekEpochMs?: number | null;
  errorTimestampsMs?: number[];
  markers?: ReplayTimelineMarker[];
}

export function SessionReplayPanel({
  projectId,
  sessionId,
  initialSeekEpochMs,
  errorTimestampsMs,
  markers,
}: SessionReplayPanelProps) {
  const replayQuery = useSessionReplay(projectId, sessionId);
  const replay = replayQuery.data;
  const durationMs = replay
    ? Math.max(0, Date.parse(replay.endedAt) - Date.parse(replay.startedAt))
    : 0;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {replay ? (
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
              errorTimestampsMs={errorTimestampsMs}
              markers={markers}
            />
          </Suspense>
        </ReplayErrorBoundary>
      ) : null}
    </div>
  );
}
