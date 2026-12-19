import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import type { RealtimeGeoPoint } from "@/lib/api/realtime";
import {
  MAP_MAX_ZOOM,
  MAP_MIN_ZOOM,
  MAP_ZOOM_STEP,
  MARKER_PULSE_LIMIT,
  NIGHT_ALPHA_DARK,
  NIGHT_ALPHA_LIGHT,
  NIGHT_REFRESH_MS,
  RESIZE_SETTLE_MS,
} from "./mapConstants";
import {
  createMapGeometry,
  createNightOverlay,
  findMarkerAtScreenPoint,
  loadWorldShapes,
  markerRadiusForSessions,
  visibleCopyOffsets,
  type MapGeometry,
  type NightOverlay,
  type ProjectedMarker,
  type WorldShapes,
} from "./mapGeometry";
import { drawMapMarkers, type MarkerCanvasStyle } from "./mapMarkersCanvas";
import { WorldRaster, type WorldRasterStyle } from "./mapRaster";

export interface WorldMapHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  resetView: () => void;
  focusCoordinate: (lat: number, lon: number, targetScale?: number) => void;
}

export interface SelectedMarkerAnchor {
  point: RealtimeGeoPoint;
  screenX: number;
  screenY: number;
  containerWidth: number;
  containerHeight: number;
}

interface ResolvedMapTheme {
  raster: WorldRasterStyle;
  markers: MarkerCanvasStyle;
}

/**
 * Resolves live daisyUI 5 semantic colors into browser-computed RGB/OKLCH CSS
 * strings so Canvas 2D follows every light, dark, and custom Console theme.
 */
function readDaisyMapTheme(container: HTMLElement): ResolvedMapTheme {
  const probe = document.createElement("div");
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.pointerEvents = "none";
  container.appendChild(probe);

  const resolveBg = (cssValue: string, fallback: string) => {
    probe.className = "";
    probe.style.backgroundColor = cssValue;
    const color = getComputedStyle(probe).backgroundColor;
    probe.style.backgroundColor = "";
    return color && color !== "rgba(0, 0, 0, 0)" ? color : fallback;
  };

  const resolveClass = (bgClass: string, fallback: string) => {
    probe.style.backgroundColor = "";
    probe.className = bgClass;
    const color = getComputedStyle(probe).backgroundColor;
    return color && color !== "rgba(0, 0, 0, 0)" ? color : fallback;
  };

  const isDark = document.documentElement.classList.contains("dark");
  const base100 = resolveClass("bg-base-100", isDark ? "#14161a" : "#ffffff");
  const success = resolveClass("bg-success", "#10b981");
  const error = resolveClass("bg-error", "#ef4444");
  const baseContent = resolveClass("bg-base-content", isDark ? "#f4f4f5" : "#18181b");

  // Ensure crisp land/ocean separation across EVERY daisyUI light, dark, and custom theme:
  // - Light themes: airy bright ocean (base-100), soft grey land, crisp light hairlines.
  // - Dark themes: deep dark ocean, clearly elevated brighter land (+17% base-content mix),
  //   visible country borders (+28% mix), and a true dark night shade (never white).
  const ocean = isDark
    ? resolveBg("color-mix(in oklch, var(--color-base-200) 85%, black)", "#111318")
    : resolveBg("color-mix(in oklch, var(--color-base-100) 92%, var(--color-base-200))", "#f8fafc");
  const land = isDark
    ? resolveBg(
        "color-mix(in oklch, var(--color-base-content) 17%, var(--color-base-100))",
        "#2a2f3a",
      )
    : resolveBg(
        "color-mix(in oklch, var(--color-base-content) 11%, var(--color-base-100))",
        "#e2e6ec",
      );
  const border = isDark
    ? resolveBg(
        "color-mix(in oklch, var(--color-base-content) 30%, var(--color-base-100))",
        "#434b5c",
      )
    : resolveBg("color-mix(in oklch, var(--color-base-100) 90%, transparent)", "#ffffff");
  const nightIndigo = isDark ? "rgb(4, 9, 26)" : "rgb(23, 37, 68)";
  const label = isDark
    ? resolveBg(
        "color-mix(in oklch, var(--color-base-content) 46%, transparent)",
        "rgba(226, 232, 240, 0.48)",
      )
    : resolveBg(
        "color-mix(in oklch, var(--color-base-content) 38%, transparent)",
        "rgba(71, 85, 105, 0.45)",
      );

  probe.remove();

  return {
    raster: {
      ocean,
      land,
      border,
      nightIndigo,
      nightAlpha: isDark ? NIGHT_ALPHA_DARK : NIGHT_ALPHA_LIGHT,
    },
    markers: {
      primaryFill: success,
      errorFill: error,
      stroke: isDark ? ocean : base100,
      activeRing: baseContent,
      label,
    },
  };
}

function sizeCanvas(canvas: HTMLCanvasElement, width: number, height: number, dpr: number) {
  const targetW = Math.max(1, Math.round(width * dpr));
  const targetH = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
}

export const WorldMapCanvas = forwardRef<
  WorldMapHandle,
  {
    points: RealtimeGeoPoint[];
    selectedPointId: string | null;
    showNight: boolean;
    onSelectPoint: (selection: SelectedMarkerAnchor | null) => void;
    onHoverPoint?: (point: RealtimeGeoPoint | null) => void;
  }
>(function WorldMapCanvas(
  { points, selectedPointId, showNight, onSelectPoint, onHoverPoint },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const markerCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [shapes, setShapes] = useState<WorldShapes | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [themeRevision, setThemeRevision] = useState(0);
  const [nightTick, setNightTick] = useState(() => Date.now());
  const [hovering, setHovering] = useState(false);

  const sizeRef = useRef(size);
  sizeRef.current = size;
  const transformRef = useRef<ZoomTransform>(zoomIdentity);
  const zoomBehaviorRef = useRef<ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);
  const rasterRef = useRef<WorldRaster | null>(null);
  const geometryRef = useRef<MapGeometry | null>(null);
  const hoveredIdRef = useRef<string | null>(null);
  const activeIdRef = useRef<string | null>(selectedPointId);
  const markersRef = useRef<(ProjectedMarker & { source: RealtimeGeoPoint })[]>([]);
  const themeRef = useRef<ResolvedMapTheme | null>(null);

  activeIdRef.current = selectedPointId;

  // Lazy-load TopoJSON world geometry once.
  useEffect(() => {
    let cancelled = false;
    loadWorldShapes()
      .then((loaded) => {
        if (!cancelled) setShapes(loaded);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Track container dimensions with a 140ms settle debounce to avoid rebuilding Path2D every pixel.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let timer: number | null = null;
    const apply = (width: number, height: number) => {
      const nextW = Math.floor(width);
      const nextH = Math.floor(height);
      if (nextW <= 0 || nextH <= 0) return;
      setSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH },
      );
    };
    const rect = container.getBoundingClientRect();
    apply(rect.width, rect.height);

    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const nextW = Math.floor(entry.contentRect.width);
      const nextH = Math.floor(entry.contentRect.height);
      if (nextW === sizeRef.current.width && nextH === sizeRef.current.height) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        apply(entry.contentRect.width, entry.contentRect.height);
      }, RESIZE_SETTLE_MS);
    });
    observer.observe(container);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  // Re-probe colors whenever the user switches daisyUI themes.
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setThemeRevision((v) => v + 1);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });
    return () => observer.disconnect();
  }, []);

  // Refresh solar terminator every 60s.
  useEffect(() => {
    const id = window.setInterval(() => setNightTick(Date.now()), NIGHT_REFRESH_MS);
    return () => window.clearInterval(id);
  }, []);

  const geometry = useMemo(() => {
    if (!shapes || size.width <= 0 || size.height <= 0) return null;
    return createMapGeometry(shapes, size.width, size.height);
  }, [shapes, size.width, size.height]);

  geometryRef.current = geometry;

  const nightOverlay = useMemo<NightOverlay | null>(() => {
    if (!geometry || !showNight) return null;
    return createNightOverlay(geometry.projection, new Date(nightTick));
  }, [geometry, showNight, nightTick]);

  // Project live geo points onto zoom-1 Mercator space.
  const projectedMarkers = useMemo(() => {
    if (!geometry) return [];
    const out: (ProjectedMarker & { source: RealtimeGeoPoint })[] = [];
    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      const projected = geometry.projection([pt.longitude, pt.latitude]);
      if (!projected || !Number.isFinite(projected[0]) || !Number.isFinite(projected[1])) {
        continue;
      }
      out.push({
        id: pt.id,
        x: projected[0],
        y: projected[1],
        radius: markerRadiusForSessions(pt.sessions),
        pulses: i < MARKER_PULSE_LIMIT,
        hasError: pt.recentErrors > 0,
        source: pt,
      });
    }
    return out;
  }, [geometry, points]);

  markersRef.current = projectedMarkers;

  const drawBase = useCallback(() => {
    const canvas = baseCanvasRef.current;
    const raster = rasterRef.current;
    const { width, height } = sizeRef.current;
    if (!canvas || !raster || width <= 0 || height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    sizeCanvas(canvas, width, height, dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    raster.draw(ctx, transformRef.current, {
      width,
      height,
      pixelRatio: dpr,
    });
  }, []);

  const drawMarkersFrame = useCallback((now: number) => {
    const canvas = markerCanvasRef.current;
    const geom = geometryRef.current;
    const theme = themeRef.current;
    const { width, height } = sizeRef.current;
    if (!canvas || !geom || !theme || width <= 0 || height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    sizeCanvas(canvas, width, height, dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const transform = transformRef.current;
    const offsets = visibleCopyOffsets(
      geom.worldLeft,
      geom.worldWidth,
      transform.invertX(0),
      transform.invertX(width),
    );
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    drawMapMarkers({
      context: ctx,
      labels: geom.labels,
      markers: markersRef.current,
      transform,
      viewport: { width, height, pixelRatio: dpr },
      copyOffsets: offsets,
      activeId: activeIdRef.current,
      hoveredId: hoveredIdRef.current,
      style: theme.markers,
      now,
      reducedMotion,
    });
  }, []);

  // Sync theme colors & WorldRaster whenever geometry, night shade, or theme updates.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !geometry) return;
    const resolved = readDaisyMapTheme(container);
    themeRef.current = resolved;

    if (!rasterRef.current) {
      rasterRef.current = new WorldRaster(geometry, nightOverlay, resolved.raster, showNight, () =>
        drawBase(),
      );
    } else {
      rasterRef.current.update(geometry, nightOverlay, resolved.raster, showNight);
    }
    if (size.width > 0 && size.height > 0) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      rasterRef.current.renderImmediate(transformRef.current, {
        width: size.width,
        height: size.height,
        pixelRatio: dpr,
      });
    }
    drawBase();
    drawMarkersFrame(performance.now());
  }, [
    geometry,
    nightOverlay,
    showNight,
    themeRevision,
    size.width,
    size.height,
    drawBase,
    drawMarkersFrame,
  ]);

  useEffect(() => {
    return () => {
      rasterRef.current?.dispose();
      rasterRef.current = null;
    };
  }, []);

  // Bind d3-zoom directly to the top canvas so pan/zoom bypasses React rendering.
  useEffect(() => {
    const canvas = markerCanvasRef.current;
    if (!canvas || !geometry || size.width <= 0 || size.height <= 0) return;

    const behavior = zoom<HTMLCanvasElement, unknown>()
      .extent([
        [0, 0],
        [size.width, size.height],
      ])
      .scaleExtent([MAP_MIN_ZOOM, MAP_MAX_ZOOM])
      .translateExtent(geometry.panBounds)
      .on("zoom", (event) => {
        transformRef.current = event.transform;
        drawBase();
        drawMarkersFrame(performance.now());
      });

    zoomBehaviorRef.current = behavior;
    const selection = select(canvas);
    selection.call(behavior);
    selection.call(behavior.transform, transformRef.current);

    return () => {
      selection.on(".zoom", null);
    };
  }, [geometry, size.width, size.height, drawBase, drawMarkersFrame]);

  // Drive pulse ring animation on rAF only when there are pulsing markers and tab is visible.
  useEffect(() => {
    if (projectedMarkers.length === 0 || size.width <= 0 || size.height <= 0) {
      drawMarkersFrame(performance.now());
      return;
    }
    let frameId = 0;
    const tick = (now: number) => {
      if (!document.hidden) {
        drawMarkersFrame(now);
      }
      frameId = window.requestAnimationFrame(tick);
    };
    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [projectedMarkers, size.width, size.height, drawMarkersFrame]);

  // Expose programmatic zoom / focus methods to parent controls.
  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => {
        const canvas = markerCanvasRef.current;
        const behavior = zoomBehaviorRef.current;
        if (!canvas || !behavior) return;
        select(canvas).call(behavior.scaleBy, MAP_ZOOM_STEP);
      },
      zoomOut: () => {
        const canvas = markerCanvasRef.current;
        const behavior = zoomBehaviorRef.current;
        if (!canvas || !behavior) return;
        select(canvas).call(behavior.scaleBy, 1 / MAP_ZOOM_STEP);
      },
      resetView: () => {
        const canvas = markerCanvasRef.current;
        const behavior = zoomBehaviorRef.current;
        if (!canvas || !behavior) return;
        select(canvas).call(behavior.transform, zoomIdentity);
      },
      focusCoordinate: (lat: number, lon: number, targetScale = 4) => {
        const canvas = markerCanvasRef.current;
        const behavior = zoomBehaviorRef.current;
        const geom = geometryRef.current;
        if (!canvas || !behavior || !geom || size.width <= 0 || size.height <= 0) return;
        const projected = geom.projection([lon, lat]);
        if (!projected) return;
        const nextTransform = zoomIdentity
          .translate(size.width / 2, size.height / 2)
          .scale(targetScale)
          .translate(-projected[0], -projected[1]);
        select(canvas).call(behavior.transform, nextTransform);
      },
    }),
    [size.width, size.height],
  );

  const hitTest = useCallback((clientX: number, clientY: number) => {
    const canvas = markerCanvasRef.current;
    const geom = geometryRef.current;
    if (!canvas || !geom) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const transform = transformRef.current;
    const offsets = visibleCopyOffsets(
      geom.worldLeft,
      geom.worldWidth,
      transform.invertX(0),
      transform.invertX(rect.width),
    );
    return findMarkerAtScreenPoint(markersRef.current, transform, offsets, x, y);
  }, []);

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const hit = hitTest(event.clientX, event.clientY);
      const nextId = hit ? hit.marker.id : null;
      if (hoveredIdRef.current !== nextId) {
        hoveredIdRef.current = nextId;
        setHovering(nextId !== null);
        onHoverPoint?.(hit ? hit.marker.source : null);
        drawMarkersFrame(performance.now());
      }
    },
    [hitTest, onHoverPoint, drawMarkersFrame],
  );

  const handlePointerLeave = useCallback(() => {
    if (hoveredIdRef.current !== null) {
      hoveredIdRef.current = null;
      setHovering(false);
      onHoverPoint?.(null);
      drawMarkersFrame(performance.now());
    }
  }, [onHoverPoint, drawMarkersFrame]);

  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLCanvasElement>) => {
      const hit = hitTest(event.clientX, event.clientY);
      if (!hit) {
        onSelectPoint(null);
        return;
      }
      const rect = markerCanvasRef.current?.getBoundingClientRect();
      onSelectPoint({
        point: hit.marker.source,
        screenX: hit.screenX,
        screenY: hit.screenY,
        containerWidth: rect?.width ?? 1024,
        containerHeight: rect?.height ?? 680,
      });
    },
    [hitTest, onSelectPoint],
  );

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-base-200 select-none"
    >
      <canvas
        ref={baseCanvasRef}
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden="true"
      />
      <canvas
        ref={markerCanvasRef}
        className={
          hovering
            ? "absolute inset-0 h-full w-full cursor-pointer"
            : "absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing"
        }
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onClick={handleClick}
        aria-label="Realtime global activity map"
      />
      {loadError ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="alert alert-soft alert-warning max-w-sm">
            <span>Unable to load world map geometry.</span>
          </div>
        </div>
      ) : null}
    </div>
  );
});
