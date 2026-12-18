import type { ZoomTransform } from "d3-zoom";
import {
  RASTER_DETAIL_MARGIN,
  RASTER_DETAIL_MAX_PIXELS,
  RASTER_FINE_DETAIL_ZOOM,
  RASTER_MAX_PIXEL_RATIO,
  RASTER_SETTLE_MS,
} from "./mapConstants";
import {
  visibleCopyOffsets,
  type MapGeometry,
  type NightOverlay,
  type WorldBox,
} from "./mapGeometry";

export interface WorldRasterStyle {
  ocean: string;
  land: string;
  border: string;
  nightIndigo: string;
  nightAlpha: number;
}

export interface CanvasViewport {
  width: number;
  height: number;
  pixelRatio: number;
}

interface DetailBitmap {
  canvas: HTMLCanvasElement;
  k: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Caches rendered world geometry in offscreen bitmaps so pan/zoom frames are a
 * cheap drawImage blit instead of re-filling every country polygon on each tick.
 */
export class WorldRaster {
  private base: HTMLCanvasElement | null = null;
  private basePixelRatio = 1;
  private detail: DetailBitmap | null = null;
  private detailCanvas: HTMLCanvasElement | null = null;
  private settleTimer: number | null = null;

  constructor(
    private geometry: MapGeometry,
    private night: NightOverlay | null,
    private style: WorldRasterStyle,
    private showNight: boolean,
    private readonly onDetailReady: () => void,
  ) {}

  update(
    geometry: MapGeometry,
    night: NightOverlay | null,
    style: WorldRasterStyle,
    showNight: boolean,
  ) {
    this.geometry = geometry;
    this.night = night;
    this.style = style;
    this.showNight = showNight;
    this.base = null;
    this.detail = null;
    if (this.settleTimer !== null) {
      window.clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
  }

  /** Renders the crisp viewport bitmap immediately so toggles (night/theme) never flash low-res. */
  renderImmediate(transform: ZoomTransform, viewport: CanvasViewport) {
    this.renderDetail(transform, viewport);
  }

  dispose() {
    if (this.settleTimer !== null) {
      window.clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
  }

  draw(
    context: CanvasRenderingContext2D,
    transform: ZoomTransform,
    viewport: CanvasViewport,
  ) {
    const { pixelRatio } = viewport;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = this.style.ocean;
    context.fillRect(0, 0, viewport.width * pixelRatio, viewport.height * pixelRatio);

    context.setTransform(
      pixelRatio * transform.k,
      0,
      0,
      pixelRatio * transform.k,
      pixelRatio * transform.x,
      pixelRatio * transform.y,
    );

    const covered = this.detailCovers(transform, viewport);
    if (!covered) {
      const base = this.getBase();
      const { worldLeft, worldWidth, panBounds } = this.geometry;
      const panTop = panBounds[0][1];
      const [[left], [right]] = this.visibleWorldBox(transform, viewport);
      for (const offset of visibleCopyOffsets(worldLeft, worldWidth, left, right)) {
        context.drawImage(
          base,
          worldLeft + offset,
          panTop,
          worldWidth,
          base.height / this.basePixelRatio,
        );
      }
      this.scheduleDetail(transform, viewport);
    }

    if (this.detail && this.detail.k === transform.k) {
      const { canvas, left, top, width, height } = this.detail;
      context.drawImage(canvas, left, top, width, height);
    }
  }

  private detailCovers(transform: ZoomTransform, viewport: CanvasViewport): boolean {
    const detail = this.detail;
    if (!detail || detail.k !== transform.k) return false;
    const [[left, top], [right, bottom]] = this.visibleWorldBox(transform, viewport);
    return (
      left >= detail.left &&
      top >= detail.top &&
      right <= detail.left + detail.width &&
      bottom <= detail.top + detail.height
    );
  }

  private visibleWorldBox(transform: ZoomTransform, viewport: CanvasViewport): WorldBox {
    return [
      [transform.invertX(0), transform.invertY(0)],
      [transform.invertX(viewport.width), transform.invertY(viewport.height)],
    ];
  }

  private getBase(): HTMLCanvasElement {
    if (this.base) return this.base;
    const { worldLeft, worldWidth, panBounds } = this.geometry;
    const panTop = panBounds[0][1];
    const worldHeight = Math.max(1, panBounds[1][1] - panTop);
    const maxScale = Math.min(window.devicePixelRatio || 1, 2);
    const ratio = worldWidth * maxScale > 2800 ? Math.max(1, 2800 / worldWidth) : maxScale;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(worldWidth * ratio));
    canvas.height = Math.max(1, Math.ceil(worldHeight * ratio));
    const context = canvas.getContext("2d");
    if (context) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.fillStyle = this.style.ocean;
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.setTransform(ratio, 0, 0, ratio, -worldLeft * ratio, -panTop * ratio);
      this.drawWorld(context, 1, [0], null);
    }
    this.base = canvas;
    this.basePixelRatio = ratio;
    return canvas;
  }

  private scheduleDetail(transform: ZoomTransform, viewport: CanvasViewport) {
    if (this.settleTimer !== null) {
      window.clearTimeout(this.settleTimer);
    }
    this.settleTimer = window.setTimeout(() => {
      this.settleTimer = null;
      this.renderDetail(transform, viewport);
      this.onDetailReady();
    }, RASTER_SETTLE_MS);
  }

  private renderDetail(transform: ZoomTransform, viewport: CanvasViewport) {
    const pixelRatio = Math.min(viewport.pixelRatio, RASTER_MAX_PIXEL_RATIO);
    const marginX = viewport.width * RASTER_DETAIL_MARGIN;
    const marginY = viewport.height * RASTER_DETAIL_MARGIN;
    let screenWidth = viewport.width + 2 * marginX;
    let screenHeight = viewport.height + 2 * marginY;
    const totalPixels = screenWidth * screenHeight * pixelRatio * pixelRatio;
    if (totalPixels > RASTER_DETAIL_MAX_PIXELS) {
      const shrink = Math.sqrt(RASTER_DETAIL_MAX_PIXELS / totalPixels);
      screenWidth *= shrink;
      screenHeight *= shrink;
    }

    const offsetX = (screenWidth - viewport.width) / 2;
    const offsetY = (screenHeight - viewport.height) / 2;
    const { k } = transform;
    const left = transform.invertX(-offsetX);
    const top = transform.invertY(-offsetY);

    const canvas = this.detailCanvas ?? document.createElement("canvas");
    this.detailCanvas = canvas;
    const width = Math.max(1, Math.ceil(screenWidth * pixelRatio));
    const height = Math.max(1, Math.ceil(screenHeight * pixelRatio));
    const context = canvas.getContext("2d");
    if (!context) return;

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    // Paint opaque ocean so overlaying detail on top of base never double-composites translucent night shade.
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = this.style.ocean;
    context.fillRect(0, 0, width, height);

    context.setTransform(
      pixelRatio * k,
      0,
      0,
      pixelRatio * k,
      -left * pixelRatio * k,
      -top * pixelRatio * k,
    );

    const area: WorldBox = [
      [left, top],
      [left + screenWidth / k, top + screenHeight / k],
    ];
    const copies = visibleCopyOffsets(
      this.geometry.worldLeft,
      this.geometry.worldWidth,
      area[0][0],
      area[1][0],
    );
    this.drawWorld(context, k, copies, area);

    this.detail = {
      canvas,
      k,
      left,
      top,
      width: screenWidth / k,
      height: screenHeight / k,
    };
  }

  private drawWorld(
    context: CanvasRenderingContext2D,
    k: number,
    copies: number[],
    area: WorldBox | null,
  ) {
    const { style, night, geometry } = this;
    const useFine = area !== null && k >= RASTER_FINE_DETAIL_ZOOM;
    const hairline = 0.85 / k;

    for (const offset of copies) {
      context.save();
      context.translate(offset, 0);
      const local: WorldBox | null = area
        ? [
            [area[0][0] - offset, area[0][1]],
            [area[1][0] - offset, area[1][1]],
          ]
        : null;

      context.fillStyle = style.land;
      if (useFine && local) {
        for (const country of geometry.fineCountries) {
          if (overlaps(country.bounds, local)) {
            context.fill(country.path);
          }
        }
      } else {
        context.fill(geometry.coarseLand);
      }

      context.strokeStyle = style.border;
      context.lineWidth = hairline;
      context.stroke(useFine ? geometry.fineBorders : geometry.coarseBorders);
      context.restore();
    }

    if (this.showNight && night) {
      this.drawAtmosphericNight(context, k, copies, night);
    }
  }

  /**
   * Paints a seamless, band-free atmospheric indigo night shadow across all
   * visible world copies using a wide hardware-accelerated Gaussian blur
   * (no hard dividing stroke).
   */
  private drawAtmosphericNight(
    context: CanvasRenderingContext2D,
    k: number,
    copies: number[],
    night: NightOverlay,
  ) {
    const { style, geometry } = this;
    const extendedCopies =
      copies.length > 0
        ? [
            copies[0] - geometry.worldWidth,
            ...copies,
            copies[copies.length - 1] + geometry.worldWidth,
          ]
        : [0];

    const outerBlurPx = Math.min(64, Math.max(28, Math.round(32 * Math.sqrt(k))));
    const coreBlurPx = Math.min(72, Math.max(36, Math.round(42 * Math.sqrt(k))));

    context.save();
    context.fillStyle = style.nightIndigo;

    // 1. Wide, ultra-soft twilight penumbra
    context.filter = `blur(${outerBlurPx}px)`;
    context.globalAlpha = style.nightAlpha * 0.56;
    for (const offset of extendedCopies) {
      context.save();
      context.translate(offset, 0);
      context.fill(night.hemisphere);
      context.restore();
    }

    // 2. Deeper midnight umbra core
    context.filter = `blur(${coreBlurPx}px)`;
    context.globalAlpha = style.nightAlpha * 0.44;
    for (const offset of extendedCopies) {
      context.save();
      context.translate(offset, 0);
      context.fill(night.deepCore);
      context.restore();
    }
    context.restore();
  }
}

function overlaps(a: WorldBox, b: WorldBox): boolean {
  return (
    a[0][0] <= b[1][0] &&
    a[1][0] >= b[0][0] &&
    a[0][1] <= b[1][1] &&
    a[1][1] >= b[0][1]
  );
}
