import { tr } from "@/i18n/analytics";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { intensityLevel, levelOpacity } from "./overviewData";
import { useWorldMap, type WorldCountry } from "./worldMapData";

export type MapMarker = { code: string; weight: number };

type PointerHover = {
  code: string;
  side: "left" | "right";
  x: number;
  y: number;
};

const WorldMapCanvas = memo(function WorldMapCanvas({
  countries,
  byCode,
  width,
  height,
  values,
  max,
  selected,
  focusedCode,
  markers,
  label,
  onSelect,
  onPointerMove,
  onPointerLeave,
}: {
  countries: WorldCountry[];
  byCode: ReadonlyMap<string, WorldCountry>;
  width: number;
  height: number;
  values: ReadonlyMap<string, number>;
  max: number;
  selected?: string | null;
  focusedCode: string | null;
  markers: MapMarker[];
  label: string;
  onSelect?: (code: string) => void;
  onPointerMove: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerLeave: () => void;
}) {
  const selectedCountry = selected ? byCode.get(selected) : undefined;
  const focusedCountry = focusedCode ? byCode.get(focusedCode) : undefined;
  const focusedLevel = focusedCountry
    ? intensityLevel(values.get(focusedCountry.code) ?? 0, max)
    : 0;
  const focusedIsSelected = Boolean(focusedCountry && focusedCountry.code === selected);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      data-has-focus={focusedCountry ? "true" : undefined}
      className="overview-map-svg block w-full overflow-visible"
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
    >
      {countries.map((country) => {
        const level = intensityLevel(values.get(country.code) ?? 0, max);
        const isSelected = country.code === selected;
        const isFocused = country.code === focusedCode;
        return (
          <path
            key={country.code}
            d={country.d}
            data-country={country.code}
            data-level={level}
            data-focused={isFocused ? "true" : undefined}
            data-selected={isSelected ? "true" : undefined}
            fill={
              isSelected
                ? "var(--color-accent)"
                : level
                  ? "var(--color-primary)"
                  : "color-mix(in oklab, var(--color-base-300) 65%, transparent)"
            }
            fillOpacity={isSelected || !level ? 1 : levelOpacity[level]}
            stroke="color-mix(in oklab, var(--color-base-100) 75%, transparent)"
            strokeWidth={0.55}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            className={`overview-map-country${level && onSelect ? " cursor-pointer" : ""}`}
            onClick={level && onSelect ? () => onSelect(country.code) : undefined}
          />
        );
      })}
      {/* Soft-edged highlight overlay so the hovered country stays crisp without harsh borders. */}
      {focusedCountry ? (
        <path
          d={focusedCountry.d}
          data-focus-overlay={focusedCountry.code}
          data-selected={focusedIsSelected ? "true" : undefined}
          fill={
            focusedIsSelected
              ? "color-mix(in oklab, var(--color-accent) 92%, var(--color-base-100))"
              : focusedLevel
                ? "color-mix(in oklab, var(--color-primary) 88%, var(--color-base-100))"
                : "color-mix(in oklab, var(--color-base-300) 82%, var(--color-primary) 18%)"
          }
          fillOpacity={
            focusedIsSelected
              ? 1
              : focusedLevel
                ? Math.min(1, levelOpacity[focusedLevel] + 0.14)
                : 0.92
          }
          stroke={
            focusedIsSelected
              ? "color-mix(in oklab, var(--color-accent) 60%, var(--color-base-content))"
              : "color-mix(in oklab, var(--color-primary) 55%, var(--color-base-content))"
          }
          strokeWidth={0.9}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
          aria-hidden="true"
          className="overview-map-focus-overlay"
        />
      ) : null}
      {markers.map((marker, index) => {
        const country = byCode.get(marker.code);
        if (!country) return null;
        const radius = 5 + 12 * Math.sqrt(Math.max(0, Math.min(1, marker.weight)));
        return (
          <g key={marker.code} aria-hidden="true" pointerEvents="none">
            <circle
              cx={country.x}
              cy={country.y}
              r={radius}
              fill="var(--color-primary)"
              fillOpacity={0.14}
            />
            <circle
              className="overview-map-pulse"
              cx={country.x}
              cy={country.y}
              r={radius}
              fill="none"
              stroke="var(--color-primary)"
              strokeWidth={1.5}
              style={{ animationDelay: `${index * 0.45}s` }}
            />
          </g>
        );
      })}
      {selectedCountry ? (
        <g key={selectedCountry.code} aria-hidden="true" pointerEvents="none">
          <circle
            className="overview-map-selected-ring"
            cx={selectedCountry.x}
            cy={selectedCountry.y}
            r={9}
            fill="var(--color-accent)"
            fillOpacity={0.2}
          />
          <circle
            className="overview-map-selected-dot"
            cx={selectedCountry.x}
            cy={selectedCountry.y}
            r={4.5}
            fill="var(--color-accent)"
            stroke="var(--color-base-100)"
            strokeWidth={2}
          />
        </g>
      ) : null}
    </svg>
  );
});

const emptyCountries: WorldCountry[] = [];

/**
 * A choropleth of country outlines. Pointing at a country shows `describe(code)` beside the
 * pointer; clicking a country with data selects it. The ranking beside the map is the
 * keyboard path to the same selection, so the outlines themselves are not tab stops.
 */
export function WorldMap({
  values,
  selected,
  hovered,
  markers = [],
  label,
  onSelect,
  onHover,
  describe,
}: {
  /** Country code to the value the map is coloured by. */
  values: ReadonlyMap<string, number>;
  selected?: string | null;
  /** Country highlighted from an external control (e.g. the side ranking). */
  hovered?: string | null;
  /** Pulsing rings, sized by weight (0–1). */
  markers?: MapMarker[];
  label: string;
  onSelect?: (code: string) => void;
  onHover?: (code: string | null) => void;
  describe: (code: string) => ReactNode;
}) {
  const world = useWorldMap();
  const containerRef = useRef<HTMLDivElement>(null);
  const calloutRef = useRef<HTMLDivElement>(null);
  const hoveredCodeRef = useRef<string | null>(null);
  const onHoverRef = useRef(onHover);
  useEffect(() => {
    onHoverRef.current = onHover;
  }, [onHover]);

  const [pointerHover, setPointerHover] = useState<PointerHover | null>(null);

  const data = world.data;
  const countries = data?.countries ?? emptyCountries;
  const byCode = useMemo(
    () => new Map(countries.map((country) => [country.code, country])),
    [countries],
  );
  const max = useMemo(() => Math.max(0, ...values.values()), [values]);

  const onPointerMove = useCallback((event: PointerEvent<SVGSVGElement>) => {
    const code =
      (event.target as Element).closest("[data-country]")?.getAttribute("data-country") ?? null;
    const box = containerRef.current?.getBoundingClientRect();
    if (!code || !box) {
      if (hoveredCodeRef.current !== null) {
        hoveredCodeRef.current = null;
        onHoverRef.current?.(null);
      }
      setPointerHover((current) => (current === null ? current : null));
      return;
    }
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    // Near the right edge the label flips to the pointer's left.
    const side: "left" | "right" = box.width > 0 && x / box.width > 0.68 ? "left" : "right";
    if (calloutRef.current?.dataset.mode === "pointer") {
      calloutRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
    if (hoveredCodeRef.current !== code) {
      hoveredCodeRef.current = code;
      onHoverRef.current?.(code);
    }
    setPointerHover((current) =>
      current && current.code === code && current.side === side ? current : { code, side, x, y },
    );
  }, []);

  const onPointerLeave = useCallback(() => {
    if (hoveredCodeRef.current !== null) {
      hoveredCodeRef.current = null;
      onHoverRef.current?.(null);
    }
    setPointerHover((current) => (current === null ? current : null));
  }, []);

  const focusedCode = pointerHover?.code ?? hovered ?? null;
  const anchoredCode = pointerHover ? null : (hovered ?? selected ?? null);
  const anchoredCountry = anchoredCode ? byCode.get(anchoredCode) : undefined;
  const width = data?.width ?? 1000;
  const height = data?.height ?? 438;

  return (
    <div ref={containerRef} className="overview-map relative">
      <WorldMapCanvas
        countries={countries}
        byCode={byCode}
        width={width}
        height={height}
        values={values}
        max={max}
        selected={selected}
        focusedCode={focusedCode}
        markers={markers}
        label={label}
        onSelect={onSelect}
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
      />
      {pointerHover ? (
        <div
          ref={calloutRef}
          className="overview-map-callout"
          data-mode="pointer"
          data-side={pointerHover.side}
          style={{
            transform: `translate3d(${pointerHover.x}px, ${pointerHover.y}px, 0)`,
          }}
        >
          <div className="overview-map-callout-inner">{describe(pointerHover.code)}</div>
        </div>
      ) : anchoredCountry && data ? (
        <div
          ref={calloutRef}
          className="overview-map-callout"
          data-mode="anchored"
          data-side={anchoredCountry.x / data.width < 0.68 ? "right" : "left"}
          style={{
            left: `${(anchoredCountry.x / data.width) * 100}%`,
            top: `${(anchoredCountry.y / data.height) * 100}%`,
          }}
        >
          <div className="overview-map-callout-inner">{describe(anchoredCountry.code)}</div>
        </div>
      ) : null}
      {world.isPending ? (
        <span className="absolute inset-0 flex items-center justify-center text-sm text-base-content/70">
          {tr("正在载入地图…")}
        </span>
      ) : null}
      {world.isError ? (
        <span className="absolute inset-0 flex items-center justify-center text-sm text-base-content/70">
          {tr("地图数据载入失败")}
        </span>
      ) : null}
    </div>
  );
}
