import { useCallback, useMemo, useRef, useState } from "react";
import { useParams } from "@tanstack/react-router";
import {
  Crosshair,
  GlobeHemisphereEast,
  Minus,
  MoonStars,
  Plus,
  Sun,
} from "@phosphor-icons/react";
import { tr } from "@/i18n/realtime";
import type { RealtimeGeoPoint } from "@/lib/api/realtime";
import { AsyncError } from "@/components/ui/AsyncState";
import { useAnalysisContext } from "@/features/filters/AnalysisContextBar";
import { formatLocationTitle } from "./formatters";
import { MapLocationCard } from "./map/MapLocationCard";
import {
  WorldMapCanvas,
  type SelectedMarkerAnchor,
  type WorldMapHandle,
} from "./map/WorldMapCanvas";
import { RealtimeFeedPanel } from "./panels/RealtimeFeedPanel";
import { RealtimeRankCard } from "./panels/RealtimeRankCard";
import { RealtimeHistogramCard, RealtimeOnlineHero } from "./panels/RealtimeTopBar";
import { useLiveFeed } from "./useLiveFeed";
import {
  defaultSelectedEventTypes,
  useRealtimeFeed,
  useRealtimeLocationDetail,
  useRealtimeStreamSync,
  useRealtimeSummary,
} from "./useRealtimeQueries";

export function RealtimePage() {
  const { projectId } = useParams({ strict: false }) as { projectId: string };
  const mapRef = useRef<WorldMapHandle | null>(null);
  const analysisContext = useAnalysisContext();
  const environment = analysisContext?.environment ?? "";

  const [referrer, setReferrer] = useState("");
  const [feedPaused, setFeedPaused] = useState(false);
  const [showNight, setShowNight] = useState(true);
  const [selection, setSelection] = useState<SelectedMarkerAnchor | null>(null);
  const [hoveredPoint, setHoveredPoint] = useState<RealtimeGeoPoint | null>(null);

  const filters = useMemo(
    () => ({
      projectId,
      environment: environment || undefined,
      referrer: referrer || undefined,
    }),
    [projectId, environment, referrer],
  );

  const feedFilters = useMemo(
    () => ({
      ...filters,
      eventTypes: defaultSelectedEventTypes,
      limit: 60,
    }),
    [filters],
  );

  useRealtimeStreamSync(projectId);
  const summaryQuery = useRealtimeSummary(filters);
  const feedQuery = useRealtimeFeed(feedFilters);

  const feedResetKey = `${projectId}|${environment}|${referrer}`;
  const liveFeedItems = useLiveFeed(feedQuery.data?.items, feedResetKey, 1100, feedPaused);

  const locationTarget = selection
    ? {
        country: selection.point.country,
        city: selection.point.city,
        approximate: selection.point.approximate,
      }
    : null;
  const locationQuery = useRealtimeLocationDetail(filters, locationTarget);

  const handleFocusHottest = useCallback(() => {
    const hottest = summaryQuery.data?.points[0];
    if (!hottest) {
      mapRef.current?.resetView();
      return;
    }
    mapRef.current?.focusCoordinate(hottest.latitude, hottest.longitude, 4);
  }, [summaryQuery.data?.points]);

  const points = summaryQuery.data?.points ?? [];
  const hasAnyActivity = (summaryQuery.data?.activeSessions ?? 0) > 0 || points.length > 0;

  return (
    <section
      className="relative flex h-[calc(100dvh-3.5rem)] min-h-[560px] w-full flex-1 overflow-hidden bg-base-100"
      aria-label={tr("实时观测")}
    >
      <WorldMapCanvas
        ref={mapRef}
        points={points}
        selectedPointId={selection?.point.id ?? null}
        showNight={showNight}
        onSelectPoint={setSelection}
        onHoverPoint={setHoveredPoint}
      />

      {/* Left column: big rolling online/revenue counters + live single-line pill feed */}
      <div className="pointer-events-none absolute top-5 bottom-16 left-6 z-20 flex max-w-[calc(100%-3rem)] flex-col gap-5">
        <RealtimeOnlineHero summary={summaryQuery.data} />

        {summaryQuery.isError ? (
          <div className="pointer-events-auto max-w-[340px]">
            <AsyncError
              error={summaryQuery.error}
              title={tr("实时观测数据加载失败")}
              remediation={tr("请稍后重试或清空当前筛选条件。")}
              onRetry={() => {
                void summaryQuery.refetch();
                void feedQuery.refetch();
              }}
            />
          </div>
        ) : (
          <RealtimeFeedPanel
            projectId={projectId}
            items={liveFeedItems}
            revenueCurrency={summaryQuery.data?.revenueCurrency}
            onHoverChange={setFeedPaused}
          />
        )}
      </div>

      {/* Top-right: compact 30-minute histogram card */}
      <div className="pointer-events-none absolute top-5 right-5 z-20 hidden sm:block">
        <RealtimeHistogramCard summary={summaryQuery.data} />
      </div>

      {/* Bottom-right: floating Access Sources / Top Pages ranking dock */}
      <div className="pointer-events-none absolute right-5 bottom-5 z-20 hidden sm:block">
        <RealtimeRankCard
          topSources={summaryQuery.data?.topSources ?? []}
          topPages={summaryQuery.data?.topPages ?? []}
          activeReferrer={referrer}
          onSelectReferrer={(value) => {
            setReferrer(value);
            setSelection(null);
          }}
        />
      </div>

      {/* Hover summary pill */}
      {hoveredPoint && (!selection || selection.point.id !== hoveredPoint.id) ? (
        <div className="pointer-events-none absolute bottom-5 left-1/2 z-20 -translate-x-1/2 rounded-field border border-base-300/75 bg-base-100/92 px-3 py-1.5 text-xs shadow-sm backdrop-blur-md">
          <span className="font-medium text-base-content">
            {formatLocationTitle(
              hoveredPoint.country,
              hoveredPoint.approximate ? undefined : hoveredPoint.city,
            )}
          </span>
          <span className="mx-1.5 text-base-content/40">·</span>
          <span className="tabular-nums text-base-content/80">
            {hoveredPoint.sessions} {tr("活跃会话")}
          </span>
          {hoveredPoint.recentErrors > 0 ? (
            <>
              <span className="mx-1.5 text-base-content/40">·</span>
              <span className="tabular-nums text-error">
                {hoveredPoint.recentErrors} {tr("错误")}
              </span>
            </>
          ) : null}
        </div>
      ) : null}

      {/* Bottom-left minimal map controls */}
      <div className="pointer-events-auto absolute bottom-5 left-6 z-20 flex items-center gap-1.5">
        <div className="join rounded-field border border-base-300/75 bg-base-100/90 shadow-sm backdrop-blur-md">
          <button
            type="button"
            className="btn btn-ghost btn-xs btn-square join-item"
            onClick={() => mapRef.current?.zoomIn()}
            aria-label={tr("放大地图")}
            title={tr("放大地图")}
          >
            <Plus className="size-3.5" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs btn-square join-item"
            onClick={() => mapRef.current?.zoomOut()}
            aria-label={tr("缩小地图")}
            title={tr("缩小地图")}
          >
            <Minus className="size-3.5" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs btn-square join-item"
            onClick={() => mapRef.current?.resetView()}
            aria-label={tr("重置地图视角")}
            title={tr("重置地图视角")}
          >
            <GlobeHemisphereEast className="size-3.5" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs btn-square join-item"
            onClick={handleFocusHottest}
            aria-label={tr("定位到最活跃地区")}
            title={tr("定位到最活跃地区")}
          >
            <Crosshair className="size-3.5" />
          </button>
        </div>

        <button
          type="button"
          className="btn btn-xs border border-base-300/75 bg-base-100/90 shadow-sm backdrop-blur-md"
          onClick={() => setShowNight((prev) => !prev)}
          aria-pressed={showNight}
          title={tr("切换昼夜阴影")}
        >
          {showNight ? <MoonStars className="size-3.5" /> : <Sun className="size-3.5" />}
        </button>
      </div>

      {/* Quiet state hint when no events arrived in the last 30 minutes */}
      {!summaryQuery.isLoading && !summaryQuery.isError && !hasAnyActivity ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-16 z-10 flex justify-center px-4">
          <div className="rounded-box border border-base-300/75 bg-base-100/90 px-4 py-2.5 text-xs text-base-content/75 shadow-sm backdrop-blur-md">
            {tr("近 30 分钟暂无活跃访客，新事件上报后将在地图与动态流中自动呈现。")}
          </div>
        </div>
      ) : null}

      {/* Anchored location drill-down popover */}
      {selection ? (
        <MapLocationCard
          projectId={projectId}
          point={selection.point}
          detail={locationQuery.data}
          loading={locationQuery.isLoading}
          anchorX={selection.screenX}
          anchorY={selection.screenY}
          containerWidth={selection.containerWidth}
          containerHeight={selection.containerHeight}
          onClose={() => setSelection(null)}
        />
      ) : null}
    </section>
  );
}
