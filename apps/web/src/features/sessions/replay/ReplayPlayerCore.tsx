import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Replayer } from "virtual:dom-playback";
import "virtual:dom-playback.css";
import {
  AlertCircleIcon,
  Maximize2Icon,
  Minimize2Icon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  RotateCwIcon,
} from "lucide-react";
import { tr } from "@/i18n/sessions";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getSessionReplaySegment, type SessionReplay } from "@/lib/api/replays";
import { formatReplayTime } from "./replaySync";

interface RRWebEvent {
  type: number;
  timestamp: number;
  data: unknown;
}

export interface ReplayTimelineMarker {
  timestampMs: number;
  kind: "error" | "api_failure";
  label?: string;
}

const SPEED_OPTIONS = [1, 2, 4, 8] as const;
const STEP_MS = 5_000;

export interface ReplayPlayerCoreProps {
  projectId: string;
  replay: SessionReplay;
  initialSeekEpochMs?: number | null;
  seekEpochMs?: number | null;
  seekNonce?: number;
  errorTimestampsMs?: number[];
  markers?: ReplayTimelineMarker[];
  onTimeUpdate?: (epochMs: number) => void;
}

function formatWallClock(epochMs: number): string {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return "";
  const d = new Date(epochMs);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

function extractRouteLabel(events: RRWebEvent[] | null, fallbackRoute?: string): string {
  if (events) {
    const meta = events.find((e) => e.type === 4) as
      | { data?: { href?: string } }
      | undefined;
    const href = meta?.data?.href;
    if (href) {
      try {
        const url = new URL(href);
        return url.pathname + url.search || "/";
      } catch {
        return href;
      }
    }
  }
  return fallbackRoute || "/";
}

function extractViewportSize(events: RRWebEvent[] | null): { width: number; height: number } {
  if (events) {
    const meta = events.find((e) => e.type === 4) as
      | { data?: { width?: number; height?: number } }
      | undefined;
    const w = meta?.data?.width;
    const h = meta?.data?.height;
    if (typeof w === "number" && w > 0 && typeof h === "number" && h > 0) {
      return { width: Math.round(w), height: Math.round(h) };
    }
  }
  return { width: 1280, height: 720 };
}

export default function ReplayPlayerCore({
  projectId,
  replay,
  initialSeekEpochMs,
  seekEpochMs,
  seekNonce = 0,
  errorTimestampsMs = [],
  markers,
  onTimeUpdate,
}: ReplayPlayerCoreProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const replayerRef = useRef<Replayer | null>(null);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  const flashedErrorsRef = useRef<Set<number>>(new Set());
  const toastTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    onTimeUpdateRef.current = onTimeUpdate;
  }, [onTimeUpdate]);

  const segmentSeqsKey = useMemo(
    () =>
      [...replay.segments]
        .map((seg) => seg.seq)
        .sort((a, b) => a - b)
        .join(","),
    [replay.segments],
  );

  const segmentsQuery = useQuery({
    queryKey: ["session-replay-segments", projectId, replay.sessionId, segmentSeqsKey],
    queryFn: async ({ signal }) => {
      const sortedSegments = [...replay.segments].sort((a, b) => a.seq - b.seq);
      const batches = await Promise.all(
        sortedSegments.map((seg) =>
          getSessionReplaySegment(projectId, replay.sessionId, seg.seq, signal),
        ),
      );
      const merged = batches
        .flat()
        .filter(
          (item): item is RRWebEvent =>
            Boolean(item) &&
            typeof item === "object" &&
            typeof (item as RRWebEvent).timestamp === "number",
        )
        .sort((a, b) => a.timestamp - b.timestamp);
      if (merged.length < 2) {
        throw new Error(tr("当前回放事件数量不足，无法重建画面。"));
      }
      const hasFullSnapshot = merged.some((event) => event.type === 2);
      if (!hasFullSnapshot) {
        throw new Error(tr("当前回放缺少初始页面快照，无法重建画面。"));
      }
      const hasMeta = merged.some((event) => event.type === 4);
      if (!hasMeta) {
        return [
          {
            type: 4,
            timestamp: merged[0]!.timestamp,
            data: {
              href: replay.initialRoute || "",
              width: 1280,
              height: 720,
            },
          },
          ...merged,
        ];
      }
      return merged;
    },
    staleTime: 5 * 60_000,
    retry: 1,
  });

  const events = segmentsQuery.data ?? null;
  const startMs = events && events.length > 0 ? events[0]!.timestamp : 0;
  const durationMs =
    events && events.length > 1 ? Math.max(0, events[events.length - 1]!.timestamp - startMs) : 0;
  const routeLabel = useMemo(
    () => extractRouteLabel(events, replay.initialRoute),
    [events, replay.initialRoute],
  );
  const viewportSize = useMemo(() => extractViewportSize(events), [events]);

  const normalizedMarkers = useMemo<ReplayTimelineMarker[]>(() => {
    if (markers && markers.length > 0) return markers;
    return errorTimestampsMs.map((ts) => ({
      timestampMs: ts,
      kind: "error" as const,
      label: tr("错误发生时刻"),
    }));
  }, [markers, errorTimestampsMs]);

  const positionedMarkers = useMemo(() => {
    if (durationMs <= 0 || startMs <= 0) return [];
    return normalizedMarkers
      .map((marker) => ({
        ...marker,
        offsetMs: Math.max(0, Math.min(durationMs, marker.timestampMs - startMs)),
        pct: ((marker.timestampMs - startMs) / durationMs) * 100,
      }))
      .filter((item) => item.pct >= 0 && item.pct <= 100);
  }, [normalizedMarkers, startMs, durationMs]);

  const firstErrorMarker = useMemo(
    () => positionedMarkers.find((item) => item.kind === "error"),
    [positionedMarkers],
  );

  const initialOffsetMs = useMemo(() => {
    if (!initialSeekEpochMs || !Number.isFinite(initialSeekEpochMs) || startMs <= 0) return 0;
    return Math.max(0, Math.min(durationMs, initialSeekEpochMs - startMs));
  }, [initialSeekEpochMs, startMs, durationMs]);

  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEED_OPTIONS)[number]>(1);
  const [skipInactive, setSkipInactive] = useState(true);
  const [currentMs, setCurrentMs] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<{ pct: number; ms: number; label?: string } | null>(
    null,
  );
  const [dragging, setDragging] = useState(false);
  const [statusPill, setStatusPill] = useState<{
    tone: "info" | "error";
    text: string;
  } | null>(null);

  const displayMs = currentMs ?? initialOffsetMs;
  const progressPct = durationMs > 0 ? Math.max(0, Math.min(100, (displayMs / durationMs) * 100)) : 0;

  const showStatusPill = useCallback((tone: "info" | "error", text: string, ttlMs = 1800) => {
    setStatusPill({ tone, text });
    if (toastTimerRef.current !== undefined) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setStatusPill(null);
      toastTimerRef.current = undefined;
    }, ttlMs);
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === rootRef.current);
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      if (toastTimerRef.current !== undefined) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Mount sandboxed rrweb Replayer whenever events are ready.
  useEffect(() => {
    if (!events || !hostRef.current) return;
    const host = hostRef.current;
    host.innerHTML = "";
    flashedErrorsRef.current.clear();

    const replayer = new Replayer(events as never, {
      root: host,
      speed,
      skipInactive,
      mouseTail: true,
      UNSAFE_replayCanvas: false,
      showWarning: false,
      showDebug: false,
      insertStyleRules: [],
    });
    replayerRef.current = replayer;

    const meta = replayer.getMetaData();
    const total = Math.max(0, meta.totalTime);

    const updateScale = () => {
      const stage = stageRef.current;
      const wrapper = host.querySelector<HTMLElement>(".replayer-wrapper");
      const iframe = host.querySelector<HTMLIFrameElement>("iframe");
      if (!stage || !wrapper || !iframe) return;
      const recordedWidth = Number(iframe.width) || iframe.clientWidth || viewportSize.width;
      const recordedHeight = Number(iframe.height) || iframe.clientHeight || viewportSize.height;
      if (!iframe.width || Number(iframe.width) <= 0) iframe.width = String(recordedWidth);
      if (!iframe.height || Number(iframe.height) <= 0) iframe.height = String(recordedHeight);
      const availWidth = Math.max(160, stage.clientWidth - 20);
      const availHeight = Math.max(180, stage.clientHeight - 20);
      const scale = Math.min(1, availWidth / recordedWidth, availHeight / recordedHeight);
      wrapper.style.transform = `scale(${scale})`;
      wrapper.style.transformOrigin = "top left";
      wrapper.style.width = `${recordedWidth}px`;
      wrapper.style.height = `${recordedHeight}px`;
      host.style.width = `${Math.round(recordedWidth * scale)}px`;
      host.style.height = `${Math.round(recordedHeight * scale)}px`;
    };

    const observer = new ResizeObserver(updateScale);
    if (stageRef.current) observer.observe(stageRef.current);

    replayer.on("resize", updateScale);
    replayer.on("skip-start", () => {
      showStatusPill("info", tr("正在跳过无操作片段"), 1600);
    });
    replayer.on("finish", () => {
      setPlaying(false);
      setCurrentMs(total);
    });

    const targetInitialOffset =
      initialSeekEpochMs && Number.isFinite(initialSeekEpochMs)
        ? Math.max(0, Math.min(total, initialSeekEpochMs - meta.startTime))
        : 0;
    replayer.pause(targetInitialOffset);
    const timer = window.setTimeout(updateScale, 0);

    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      replayer.destroy();
      replayerRef.current = null;
      host.innerHTML = "";
    };
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    replayerRef.current?.setConfig({ speed });
  }, [speed]);

  useEffect(() => {
    replayerRef.current?.setConfig({ skipInactive });
  }, [skipInactive]);

  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let lastNotify = 0;
    const tick = () => {
      const replayer = replayerRef.current;
      if (replayer) {
        const offset = Math.max(0, Math.min(durationMs, replayer.getCurrentTime()));
        setCurrentMs(offset);
        const epochNow = startMs + offset;
        for (const marker of positionedMarkers) {
          if (
            marker.kind === "error" &&
            !flashedErrorsRef.current.has(marker.timestampMs) &&
            Math.abs(epochNow - marker.timestampMs) <= 600
          ) {
            flashedErrorsRef.current.add(marker.timestampMs);
            showStatusPill(
              "error",
              marker.label ? tr("错误发生：{0}", marker.label) : tr("错误发生"),
              2200,
            );
          }
        }
        const now = performance.now();
        if (now - lastNotify >= 150) {
          lastNotify = now;
          onTimeUpdateRef.current?.(epochNow);
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, durationMs, startMs, positionedMarkers, showStatusPill]);

  useEffect(() => {
    if (!seekNonce || seekEpochMs == null || !replayerRef.current || startMs <= 0) return;
    const offset = Math.max(0, Math.min(durationMs, seekEpochMs - startMs));
    flashedErrorsRef.current.clear();
    if (playing) {
      replayerRef.current.play(offset);
    } else {
      replayerRef.current.pause(offset);
    }
    const frameId = requestAnimationFrame(() => {
      setCurrentMs(offset);
      onTimeUpdateRef.current?.(startMs + offset);
    });
    return () => cancelAnimationFrame(frameId);
  }, [seekNonce, seekEpochMs, startMs, durationMs, playing]);

  const handleSeek = useCallback(
    (nextMs: number) => {
      const replayer = replayerRef.current;
      if (!replayer) return;
      const clamped = Math.max(0, Math.min(durationMs, nextMs));
      flashedErrorsRef.current.clear();
      if (playing) {
        replayer.play(clamped);
      } else {
        replayer.pause(clamped);
      }
      setCurrentMs(clamped);
      onTimeUpdateRef.current?.(startMs + clamped);
    },
    [durationMs, playing, startMs],
  );

  const togglePlay = useCallback(() => {
    const replayer = replayerRef.current;
    if (!replayer) return;
    if (playing) {
      replayer.pause();
      setPlaying(false);
    } else {
      const startAt = displayMs >= durationMs ? 0 : displayMs;
      if (startAt === 0) flashedErrorsRef.current.clear();
      replayer.play(startAt);
      setPlaying(true);
    }
  }, [playing, displayMs, durationMs]);

  const toggleFullscreen = useCallback(() => {
    const node = rootRef.current;
    if (!node) return;
    if (document.fullscreenElement === node) {
      void document.exitFullscreen?.();
    } else {
      void node.requestFullscreen?.();
    }
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    if (event.key === " " || event.code === "Space") {
      event.preventDefault();
      togglePlay();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      handleSeek(displayMs - STEP_MS);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      handleSeek(displayMs + STEP_MS);
    } else if (event.key === "f" || event.key === "F") {
      event.preventDefault();
      toggleFullscreen();
    }
  };

  const clientXToMs = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || durationMs <= 0) return { pct: 0, ms: 0 };
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return { pct: ratio * 100, ms: Math.round(ratio * durationMs) };
  };

  const handleTrackPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    const { pct, ms } = clientXToMs(event.clientX);
    setHoverInfo({ pct, ms });
    handleSeek(ms);
  };

  const handleTrackPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const { pct, ms } = clientXToMs(event.clientX);
    setHoverInfo({ pct, ms });
    if (dragging) {
      handleSeek(ms);
    }
  };

  const handleTrackPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging) {
      event.currentTarget.releasePointerCapture(event.pointerId);
      setDragging(false);
    }
  };

  if (segmentsQuery.isLoading) {
    return (
      <div className="flex h-72 items-center justify-center rounded-field border border-base-300 bg-base-200/50 text-sm text-base-content/70">
        {tr("正在加载回放分片…")}
      </div>
    );
  }

  if (segmentsQuery.error) {
    const message =
      segmentsQuery.error instanceof Error
        ? segmentsQuery.error.message
        : tr("回放分片加载失败，请稍后重试。");
    return (
      <Alert variant="warning">
        <AlertTitle>{tr("回放暂时无法播放")}</AlertTitle>
        <AlertDescription>{message}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className={
        isFullscreen
          ? "flex h-screen w-screen flex-col gap-3 bg-base-100 p-4 outline-none"
          : "flex flex-col gap-3 outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:rounded-box"
      }
    >
      {/* Mini browser frame + dotted stage canvas */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-field border border-base-300 bg-base-200/70">
        <div className="flex items-center justify-between gap-2 border-b border-base-300 bg-base-200/90 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex items-center gap-1" aria-hidden="true">
              <span className="size-2 rounded-full bg-base-content/20" />
              <span className="size-2 rounded-full bg-base-content/20" />
              <span className="size-2 rounded-full bg-base-content/20" />
            </span>
            <span
              className="truncate rounded-selector bg-base-100/85 px-2 py-0.5 font-mono text-[11px] text-base-content/75"
              title={routeLabel}
            >
              {routeLabel}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden font-mono text-[11px] tabular-nums text-base-content/55 sm:inline">
              {viewportSize.width}×{viewportSize.height}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-xs px-1.5 text-base-content/70"
              aria-label={isFullscreen ? tr("退出全屏") : tr("全屏查看")}
              title={isFullscreen ? tr("退出全屏 (F)") : tr("全屏查看 (F)")}
              onClick={toggleFullscreen}
            >
              {isFullscreen ? (
                <Minimize2Icon className="size-3.5" />
              ) : (
                <Maximize2Icon className="size-3.5" />
              )}
            </button>
          </div>
        </div>

        <div
          ref={stageRef}
          style={{
            backgroundImage:
              "radial-gradient(color-mix(in oklab, var(--color-base-content) 11%, transparent) 1px, transparent 1px)",
            backgroundSize: "16px 16px",
          }}
          className={
            isFullscreen
              ? "relative flex flex-1 w-full items-center justify-center overflow-hidden bg-base-200/80 p-3"
              : "relative flex h-[260px] w-full items-center justify-center overflow-hidden bg-base-200/80 p-2.5 sm:h-[360px] lg:h-[410px]"
          }
        >
          <div
            ref={hostRef}
            className="relative overflow-hidden rounded-sm border border-base-300 bg-base-100 shadow-sm"
          />

          {/* Click stage to play/pause without interacting with inert recorded iframe */}
          <button
            type="button"
            aria-label={playing ? tr("暂停回放") : tr("播放回放")}
            onClick={togglePlay}
            className="group absolute inset-0 flex cursor-pointer items-center justify-center bg-transparent focus-visible:outline-none"
          >
            {!playing ? (
              <span className="flex size-12 items-center justify-center rounded-full border border-base-300 bg-base-100/92 text-base-content shadow-sm transition-transform group-hover:scale-105">
                <PlayIcon className="ml-0.5 size-5" />
              </span>
            ) : null}
          </button>

          {statusPill ? (
            <div
              role="status"
              className={`pointer-events-none absolute top-3 right-3 max-w-[80%] truncate rounded-selector px-2.5 py-1 text-xs font-medium shadow-xs ${
                statusPill.tone === "error"
                  ? "badge-soft badge-error border border-error/25 bg-base-100/95 text-error"
                  : "border border-base-300 bg-base-100/92 text-base-content/80"
              }`}
            >
              {statusPill.text}
            </div>
          ) : null}
        </div>
      </div>

      {/* Custom interactive scrub timeline with clickable error / API failure markers */}
      <div className="flex flex-col gap-2">
        <div className="relative pt-1 pb-1">
          {hoverInfo ? (
            <div
              style={{ left: `${Math.max(6, Math.min(94, hoverInfo.pct))}%` }}
              className="pointer-events-none absolute -top-7 z-30 -translate-x-1/2 whitespace-nowrap rounded-selector border border-base-300 bg-base-100 px-2 py-0.5 text-[11px] text-base-content shadow-xs"
            >
              <span className="font-mono tabular-nums">{formatReplayTime(hoverInfo.ms)}</span>
              {startMs > 0 ? (
                <span className="ml-1.5 font-mono text-base-content/55">
                  {formatWallClock(startMs + hoverInfo.ms)}
                </span>
              ) : null}
              {hoverInfo.label ? (
                <span className="ml-1.5 max-w-44 truncate text-base-content/80">
                  · {hoverInfo.label}
                </span>
              ) : null}
            </div>
          ) : null}

          <div
            ref={trackRef}
            role="slider"
            tabIndex={0}
            aria-label={tr("回放进度")}
            aria-valuemin={0}
            aria-valuemax={Math.max(1, durationMs)}
            aria-valuenow={Math.min(displayMs, Math.max(1, durationMs))}
            onPointerDown={handleTrackPointerDown}
            onPointerMove={handleTrackPointerMove}
            onPointerUp={handleTrackPointerUp}
            onPointerLeave={() => {
              if (!dragging) setHoverInfo(null);
            }}
            className="group relative flex h-5 w-full cursor-pointer items-center select-none"
          >
            <div className="relative h-1.5 w-full overflow-hidden rounded-selector bg-base-300/80 transition-[height] group-hover:h-2">
              <div
                style={{ width: `${progressPct}%` }}
                className="h-full rounded-selector bg-primary/85"
              />
            </div>

            {/* Progress thumb */}
            <span
              aria-hidden="true"
              style={{ left: `${progressPct}%` }}
              className="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-base-100 bg-primary shadow-xs transition-transform group-hover:scale-115"
            />

            {/* Interactive event markers */}
            {positionedMarkers.map((marker, index) => (
              <button
                key={`${marker.kind}-${marker.timestampMs}-${index}`}
                type="button"
                aria-label={marker.label ?? tr("错误发生时刻")}
                title={
                  marker.label
                    ? `${formatReplayTime(marker.offsetMs)} · ${marker.label}`
                    : `${formatReplayTime(marker.offsetMs)} · ${tr("错误发生时刻")}`
                }
                style={{ left: `${marker.pct}%` }}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseEnter={() =>
                  setHoverInfo({
                    pct: marker.pct,
                    ms: marker.offsetMs,
                    label: marker.label,
                  })
                }
                onClick={(e) => {
                  e.stopPropagation();
                  const targetOffset =
                    marker.kind === "error" ? Math.max(0, marker.offsetMs - 3_000) : marker.offsetMs;
                  handleSeek(targetOffset);
                }}
                className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full border border-base-100 transition-transform hover:scale-125 ${
                  marker.kind === "error"
                    ? "z-20 size-2.5 bg-error"
                    : "z-10 size-2 bg-warning"
                }`}
              />
            ))}
          </div>
        </div>

        {/* Restrained transport controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="outline" onClick={togglePlay}>
              {playing ? (
                <>
                  <PauseIcon className="size-3.5" />
                  {tr("暂停")}
                </>
              ) : (
                <>
                  <PlayIcon className="size-3.5" />
                  {tr("播放")}
                </>
              )}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={tr("后退 5 秒")}
              title={tr("后退 5 秒 (←)")}
              onClick={() => handleSeek(displayMs - STEP_MS)}
            >
              <RotateCcwIcon className="size-3.5" />
              <span className="hidden sm:inline">-5s</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={tr("前进 5 秒")}
              title={tr("前进 5 秒 (→)")}
              onClick={() => handleSeek(displayMs + STEP_MS)}
            >
              <RotateCwIcon className="size-3.5" />
              <span className="hidden sm:inline">+5s</span>
            </Button>
            {firstErrorMarker ? (
              <Button
                size="sm"
                variant="ghost"
                className="text-error hover:bg-error/10"
                title={tr("定位到报错前 3 秒")}
                onClick={() => handleSeek(Math.max(0, firstErrorMarker.offsetMs - 3_000))}
              >
                <AlertCircleIcon className="size-3.5" />
                {tr("定位报错")}
              </Button>
            ) : null}
            <span className="ml-1 font-mono tabular-nums text-base-content/80">
              {formatReplayTime(displayMs)} / {formatReplayTime(durationMs)}
            </span>
            {startMs > 0 ? (
              <span className="hidden font-mono text-base-content/50 md:inline">
                {formatWallClock(startMs + displayMs)}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-base-content/75">
              <input
                type="checkbox"
                className="checkbox checkbox-xs checkbox-primary rounded-sm"
                checked={skipInactive}
                onChange={(event) => setSkipInactive(event.target.checked)}
              />
              <span>{tr("跳过无操作片段")}</span>
            </label>
            <div
              className="inline-flex items-center rounded-field border border-base-300 bg-base-200/50 p-0.5"
              role="group"
              aria-label={tr("播放倍速")}
            >
              {SPEED_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`rounded-selector px-2 py-0.5 font-mono text-[11px] transition-colors ${
                    speed === option
                      ? "bg-base-100 font-semibold text-base-content shadow-xs"
                      : "text-base-content/65 hover:text-base-content"
                  }`}
                  onClick={() => setSpeed(option)}
                >
                  {option}x
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
