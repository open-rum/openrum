import { formatLocale } from "@/i18n";
import { useRef, useState, type PointerEvent } from "react";
import { Line, LineChart, YAxis } from "recharts";
import { ChartContainer } from "@/components/ui/chart";
import { isolatedDot } from "./isolatedDot";
import { smoothCurve } from "./smoothCurve";
import { useChartMotion } from "./useChartMotion";

const SPARKLINE_PADDING = 3;

function defaultFormatBucket(bucket: string) {
  const date = new Date(bucket);
  if (Number.isNaN(date.getTime())) return bucket;
  return new Intl.DateTimeFormat(formatLocale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

/**
 * A row-sized trend: the same buckets as the full chart. Display-only by default so dense
 * tables and dashboard stat cards stay uncluttered; opt into `interactive` for hover guide,
 * active dot and value tooltip. Gaps stay gaps and an isolated sample shows as a dot.
 */
export function Sparkline({
  values,
  color,
  className = "h-8 w-24",
  interactive = false,
  buckets,
  formatValue,
  formatBucket = defaultFormatBucket,
}: {
  values: Array<number | null>;
  color: string;
  className?: string;
  interactive?: boolean;
  buckets?: ReadonlyArray<string>;
  formatValue?: (value: number) => string;
  formatBucket?: (bucket: string, index: number) => string;
}) {
  const animate = useChartMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const rows = values.map((value, index) => ({ label: String(index), value }));
  const finiteValues = values.filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  if (finiteValues.length === 0) {
    return <span className={`${className} inline-block`} aria-hidden="true" />;
  }

  const rawMin = Math.min(...finiteValues);
  const rawMax = Math.max(...finiteValues);
  const domainMin = rawMin === rawMax ? rawMin - 1 : rawMin;
  const domainMax = rawMin === rawMax ? rawMax + 1 : rawMax;

  if (!interactive) {
    return (
      <ChartContainer
        config={{ value: { label: "trend", color } }}
        className={`pointer-events-none aspect-auto ${className}`}
        initialDimension={{ width: 96, height: 32 }}
        aria-hidden="true"
        inert
      >
        <LineChart
          data={rows}
          margin={{
            top: SPARKLINE_PADDING,
            right: SPARKLINE_PADDING,
            bottom: SPARKLINE_PADDING,
            left: SPARKLINE_PADDING,
          }}
          accessibilityLayer={false}
        >
          <YAxis hide domain={["auto", "auto"]} />
          <Line
            {...smoothCurve}
            dataKey="value"
            stroke={color}
            strokeWidth={1.5}
            dot={isolatedDot({ rows }, "value", color, 1.5)}
            activeDot={false}
            connectNulls={false}
            isAnimationActive={animate}
            animationDuration={350}
          />
        </LineChart>
      </ChartContainer>
    );
  }

  function pickIndex(clientX: number) {
    const box = containerRef.current?.getBoundingClientRect();
    const width = box?.width ?? 0;
    const innerWidth = Math.max(1, width - SPARKLINE_PADDING * 2);
    const ratio =
      width > 0
        ? Math.max(0, Math.min(1, (clientX - box!.left - SPARKLINE_PADDING) / innerWidth))
        : 0;
    const target = rows.length <= 1 ? 0 : Math.round(ratio * (rows.length - 1));
    if (typeof values[target] === "number" && Number.isFinite(values[target])) return target;
    let nearest: number | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < values.length; index++) {
      const candidate = values[index];
      if (typeof candidate !== "number" || !Number.isFinite(candidate)) continue;
      const distance = Math.abs(index - target);
      if (distance < bestDistance) {
        bestDistance = distance;
        nearest = index;
      }
    }
    return nearest;
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    setHoverIndex(pickIndex(event.clientX));
  }

  const activeValue =
    hoverIndex !== null &&
    typeof values[hoverIndex] === "number" &&
    Number.isFinite(values[hoverIndex])
      ? values[hoverIndex]
      : null;
  const xRatio =
    hoverIndex !== null ? (rows.length <= 1 ? 0.5 : hoverIndex / (rows.length - 1)) : 0;
  const yRatio = activeValue !== null ? (domainMax - activeValue) / (domainMax - domainMin) : 0.5;
  const tooltipAlign = xRatio < 0.25 ? "left-0" : xRatio > 0.75 ? "right-0" : "-translate-x-1/2";
  const bucketLabel =
    hoverIndex !== null && buckets?.[hoverIndex]
      ? formatBucket(buckets[hoverIndex], hoverIndex)
      : null;

  return (
    <div
      ref={containerRef}
      data-sparkline-interactive="true"
      className={`relative select-none ${className}`}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setHoverIndex(null)}
    >
      <ChartContainer
        config={{ value: { label: "trend", color } }}
        className="pointer-events-none aspect-auto h-full w-full"
        initialDimension={{ width: 96, height: 32 }}
        aria-hidden="true"
        inert
      >
        <LineChart
          data={rows}
          margin={{
            top: SPARKLINE_PADDING,
            right: SPARKLINE_PADDING,
            bottom: SPARKLINE_PADDING,
            left: SPARKLINE_PADDING,
          }}
          accessibilityLayer={false}
        >
          <YAxis hide domain={[domainMin, domainMax]} />
          <Line
            {...smoothCurve}
            dataKey="value"
            stroke={color}
            strokeWidth={1.5}
            dot={isolatedDot({ rows }, "value", color, 1.5)}
            activeDot={false}
            connectNulls={false}
            isAnimationActive={animate}
            animationDuration={350}
          />
        </LineChart>
      </ChartContainer>
      {hoverIndex !== null && activeValue !== null ? (
        <>
          <span
            aria-hidden="true"
            data-sparkline-guide="true"
            className="pointer-events-none absolute top-0.5 bottom-0.5 w-px bg-base-content/25"
            style={{
              left: `calc(${SPARKLINE_PADDING}px + (100% - ${SPARKLINE_PADDING * 2}px) * ${xRatio})`,
            }}
          />
          <span
            aria-hidden="true"
            data-sparkline-dot="true"
            className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-base-100"
            style={{
              backgroundColor: color,
              left: `calc(${SPARKLINE_PADDING}px + (100% - ${SPARKLINE_PADDING * 2}px) * ${xRatio})`,
              top: `calc(${SPARKLINE_PADDING}px + (100% - ${SPARKLINE_PADDING * 2}px) * ${yRatio})`,
            }}
          />
          <div
            role="tooltip"
            data-sparkline-tooltip="true"
            className={`pointer-events-none absolute bottom-full z-10 mb-1.5 flex flex-col gap-0.5 rounded-box border border-base-300 bg-base-100 px-2 py-1 text-[11px] leading-tight whitespace-nowrap text-base-content shadow-md ${tooltipAlign}`}
            style={
              xRatio >= 0.25 && xRatio <= 0.75
                ? {
                    left: `calc(${SPARKLINE_PADDING}px + (100% - ${SPARKLINE_PADDING * 2}px) * ${xRatio})`,
                  }
                : undefined
            }
          >
            {bucketLabel ? (
              <span className="text-base-content/70 tabular-nums">{bucketLabel}</span>
            ) : null}
            <span className="font-semibold tabular-nums">
              {formatValue ? formatValue(activeValue) : activeValue.toLocaleString(formatLocale)}
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}
