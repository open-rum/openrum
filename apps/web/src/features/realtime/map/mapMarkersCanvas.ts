import type { ZoomTransform } from "d3-zoom";
import {
  LABEL_MAX_COUNT,
  LABEL_MIN_SCREEN_AREA,
  MARKER_ACTIVE_RING_GAP,
  MARKER_PULSE_ALPHA,
  MARKER_PULSE_DURATION_MS,
  MARKER_PULSE_SPREAD,
  MARKER_STROKE_WIDTH,
  MARKER_VIEWPORT_MARGIN,
} from "./mapConstants";
import type { CountryLabel, ProjectedMarker } from "./mapGeometry";
import type { CanvasViewport } from "./mapRaster";

export interface MarkerCanvasStyle {
  primaryFill: string;
  errorFill: string;
  stroke: string;
  activeRing: string;
  label: string;
}

const FULL_TURN = Math.PI * 2;
const HASH_MODULUS = 1_000_003;
const PHASE_STEPS = 1000;

/**
 * Draws all visible map markers using batched Path2D calls. Active visitor dots
 * use the active theme's primary color; locations with recent errors (< 1 min)
 * overlay an unmistakable error-colored pulse ring.
 */
export function drawMapMarkers({
  context,
  labels,
  markers,
  transform,
  viewport,
  copyOffsets,
  activeId,
  hoveredId,
  style,
  now,
  reducedMotion,
}: {
  context: CanvasRenderingContext2D;
  labels: CountryLabel[];
  markers: ProjectedMarker[];
  transform: ZoomTransform;
  viewport: CanvasViewport;
  copyOffsets: number[];
  activeId: string | null;
  hoveredId: string | null;
  style: MarkerCanvasStyle;
  now: number;
  reducedMotion: boolean;
}) {
  const { pixelRatio } = viewport;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, viewport.width * pixelRatio, viewport.height * pixelRatio);
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

  drawCountryLabels(context, labels, transform, viewport, copyOffsets, style.label);

  const normalDots = new Path2D();
  const errorDots = new Path2D();
  const activeRing = new Path2D();
  const hoverRing = new Path2D();
  const margin = MARKER_VIEWPORT_MARGIN;

  for (const offset of copyOffsets) {
    for (const marker of markers) {
      const x = transform.applyX(marker.x + offset);
      const y = transform.applyY(marker.y);
      if (
        x < -margin ||
        x > viewport.width + margin ||
        y < -margin ||
        y > viewport.height + margin
      ) {
        continue;
      }

      if (!reducedMotion && (marker.pulses || marker.hasError)) {
        drawPulse(
          context,
          marker,
          x,
          y,
          now,
          marker.hasError ? style.errorFill : style.primaryFill,
          marker.hasError ? MARKER_PULSE_SPREAD * 1.18 : MARKER_PULSE_SPREAD,
        );
      }

      const targetPath = marker.hasError ? errorDots : normalDots;
      targetPath.moveTo(x + marker.radius, y);
      targetPath.arc(x, y, marker.radius, 0, FULL_TURN);

      if (marker.id === activeId) {
        const ringRadius = marker.radius + MARKER_ACTIVE_RING_GAP;
        activeRing.moveTo(x + ringRadius, y);
        activeRing.arc(x, y, ringRadius, 0, FULL_TURN);
      } else if (marker.id === hoveredId) {
        const ringRadius = marker.radius + MARKER_ACTIVE_RING_GAP - 1;
        hoverRing.moveTo(x + ringRadius, y);
        hoverRing.arc(x, y, ringRadius, 0, FULL_TURN);
      }
    }
  }

  context.globalAlpha = 1;
  context.lineWidth = MARKER_STROKE_WIDTH;
  context.strokeStyle = style.stroke;

  context.fillStyle = style.primaryFill;
  context.fill(normalDots);
  context.stroke(normalDots);

  context.fillStyle = style.errorFill;
  context.fill(errorDots);
  context.stroke(errorDots);

  if (hoveredId && hoveredId !== activeId) {
    context.globalAlpha = 0.55;
    context.strokeStyle = style.activeRing;
    context.lineWidth = MARKER_STROKE_WIDTH;
    context.stroke(hoverRing);
    context.globalAlpha = 1;
  }

  if (activeId) {
    context.strokeStyle = style.activeRing;
    context.lineWidth = MARKER_STROKE_WIDTH + 0.5;
    context.stroke(activeRing);
  }
}

function drawPulse(
  context: CanvasRenderingContext2D,
  marker: ProjectedMarker,
  x: number,
  y: number,
  now: number,
  color: string,
  spread: number,
) {
  const offset = hashPhase(marker.id) * MARKER_PULSE_DURATION_MS;
  const phase = ((now + offset) % MARKER_PULSE_DURATION_MS) / MARKER_PULSE_DURATION_MS;
  const eased = 1 - (1 - phase) * (1 - phase);
  const radius = marker.radius * (1 + (spread - 1) * eased);
  context.fillStyle = color;
  context.globalAlpha = MARKER_PULSE_ALPHA * (1 - eased);
  context.beginPath();
  context.arc(x, y, radius, 0, FULL_TURN);
  context.fill();
}

function hashPhase(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) % HASH_MODULUS;
  }
  return (hash % PHASE_STEPS) / PHASE_STEPS;
}

function drawCountryLabels(
  context: CanvasRenderingContext2D,
  labels: CountryLabel[],
  transform: ZoomTransform,
  viewport: CanvasViewport,
  copyOffsets: number[],
  color: string,
) {
  if (labels.length === 0) return;
  const kSq = transform.k * transform.k;
  context.save();
  context.font = '600 10px "IBM Plex Sans Variable", ui-sans-serif, system-ui, sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = color;
  if ("letterSpacing" in context) {
    (context as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "0.09em";
  }

  const placed: [number, number, number, number][] = [];
  let drawn = 0;
  const padX = 12;
  const halfH = 8;

  for (const label of labels) {
    if (drawn >= LABEL_MAX_COUNT) break;
    if (label.area * kSq < LABEL_MIN_SCREEN_AREA) break;

    for (const offset of copyOffsets) {
      if (drawn >= LABEL_MAX_COUNT) break;
      const x = transform.applyX(label.x + offset);
      const y = transform.applyY(label.y);
      if (x < 24 || x > viewport.width - 24 || y < 18 || y > viewport.height - 18) {
        continue;
      }
      const halfW = label.name.length * 3.8 + padX;
      const box: [number, number, number, number] = [x - halfW, y - halfH, x + halfW, y + halfH];
      let overlaps = false;
      for (const existing of placed) {
        if (
          box[0] <= existing[2] &&
          box[2] >= existing[0] &&
          box[1] <= existing[3] &&
          box[3] >= existing[1]
        ) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;
      placed.push(box);
      context.fillText(label.name, x, y);
      drawn++;
    }
  }

  context.restore();
}
