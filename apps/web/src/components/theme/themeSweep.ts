import { flushSync } from "react-dom";
import "./themeSweep.css";

const LEAD_IN = 620;
const RUN = 2700;
const DURATION = LEAD_IN + RUN;
const CURVE = 0.12;
const TIGHT = 28;
const START = -0.2;
const END = 1 + CURVE + Math.sqrt(4.6 / TIGHT);
const BAND_RADIUS = 0.52;
const FADE_RADIUS = 0.6 / Math.sqrt(TIGHT);
const MASK_TOP = CURVE + FADE_RADIUS;
const MASK_HEIGHT = 1.6;
const motionQuery = "(prefers-reduced-motion: reduce)";

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const bendAt = (x: number, center: number) => clamp((x - center) * 2, -1, 1);
const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};

type Ink = readonly [number, number, number];
type BandColors = readonly [accent: Ink, highlight: Ink, center: Ink, tail: Ink];

// Representative stops from the original fixed blue and violet sweep palettes.
const fixedLight: BandColors = [
  [98, 115, 255],
  [100, 110, 255],
  [91, 116, 255],
  [86, 118, 255],
];
const fixedDark: BandColors = [
  [145, 107, 255],
  [138, 111, 255],
  [150, 99, 255],
  [154, 93, 255],
];

function readBandColors(context: CanvasRenderingContext2D, root: HTMLElement) {
  const style = getComputedStyle(root);
  const colors = ["--color-primary", "--color-secondary", "--color-accent"];
  // Let Canvas resolve OKLCH into sRGB using three pixels in the existing bitmap.
  colors.forEach((property, x) => {
    context.fillStyle = "#777";
    context.fillStyle = style.getPropertyValue(property).trim();
    context.fillRect(x, 0, 1, 1);
  });
  return context.getImageData(0, 0, colors.length, 1).data;
}

function colorSpread([r, g, b]: Ink) {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

function chromaDistance(a: Ink, b: Ink) {
  return Math.hypot(a[0] - a[1] - (b[0] - b[1]), a[1] - a[2] - (b[1] - b[2]));
}

function bandColors(pixels: Uint8ClampedArray, dark: boolean): BandColors {
  const primary: Ink = [pixels[0], pixels[1], pixels[2]];
  const secondary: Ink = [pixels[4], pixels[5], pixels[6]];
  const accent: Ink = [pixels[8], pixels[9], pixels[10]];
  const saturation = Math.max(colorSpread(primary), colorSpread(secondary), colorSpread(accent));
  const spread = Math.max(
    chromaDistance(primary, secondary),
    chromaDistance(primary, accent),
    chromaDistance(secondary, accent),
  );
  if (saturation < 35 || spread < 42) return dark ? fixedDark : fixedLight;

  const brighten = (channel: number) => channel + (255 - channel) * 0.2;
  const highlight: Ink = [brighten(primary[0]), brighten(primary[1]), brighten(primary[2])];
  return [accent, highlight, secondary, primary];
}

// The bitmap contains only the light, rasterized once from the destination theme.
function paintBand(
  context: CanvasRenderingContext2D,
  center: number,
  pixels: Uint8ClampedArray,
  dark: boolean,
) {
  const { width, height } = context.canvas;
  const image = context.createImageData(width, height);
  const [accent, highlight, secondary, primary] = bandColors(pixels, dark);
  for (let x = 0; x < width; x++) {
    const across = (x + 0.5) / width;
    const bend = CURVE * bendAt(across, center) ** 2;
    for (let y = 0; y < height; y++) {
      const distance = ((y + 0.5) / height) * (2 * BAND_RADIUS) - BAND_RADIUS + bend;
      const crest = Math.exp(-(distance ** 2) * TIGHT);
      const wake = 0.1 * smoothstep(0, 0.08, -distance) * (1 - smoothstep(0.12, 0.65, -distance));
      const edge = 1 - smoothstep(0.36, 0.51, Math.abs(distance));
      const alpha = 0.88 * clamp(Math.max(crest, wake) + 0.05 * (1 - crest)) * edge;
      const tail = smoothstep(0.04, 0.36, -distance);
      const leading = smoothstep(0.11, 0.25, distance);
      const shine = smoothstep(0.005, 0.1, distance) * (1 - leading);
      const offset = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const centerColor = secondary[channel];
        image.data[offset + channel] =
          centerColor +
          (primary[channel] - centerColor) * tail +
          (highlight[channel] - centerColor) * shine +
          (accent[channel] - centerColor) * leading;
      }
      image.data[offset + 3] = 255 * alpha;
    }
  }
  context.putImageData(image, 0, 0);
}

function makeRevealMask(context: CanvasRenderingContext2D, center: number) {
  const { width, height } = context.canvas;
  const image = context.createImageData(width, height);
  for (let x = 0; x < width; x++) {
    const bend = CURVE * bendAt((x + 0.5) / width, center) ** 2;
    for (let y = 0; y < height; y++) {
      const distance = ((y + 0.5) / height) * MASK_HEIGHT - MASK_TOP + bend;
      image.data[(y * width + x) * 4 + 3] = 255 * smoothstep(-FADE_RADIUS, FADE_RADIUS, distance);
    }
  }
  context.putImageData(image, 0, 0);
  const url = context.canvas.toDataURL();
  context.clearRect(0, 0, width, height);
  return url;
}

function sweepFrames(height: number) {
  const light: Keyframe[] = [];
  const mask: Keyframe[] = [];
  const picture: Keyframe[] = [];
  const add = (ms: number, progress: number, strength: number) => {
    const crest = START + progress * (END - START);
    const offset = ms / DURATION;
    light.push({
      offset,
      transform: `translateY(${crest * height}px)`,
      opacity: clamp(strength * 1.1 * (0.2 + 3.2 * progress * (1 - progress))),
    });
    // Translate the mask and counter-translate its snapshot to keep the page stationary.
    const reveal = ms <= LEAD_IN ? Math.min(crest, -FADE_RADIUS) : crest;
    const shift = (reveal - MASK_TOP) * height;
    mask.push({ offset, transform: `translateY(${shift}px)` });
    picture.push({ offset, transform: `translateY(${-shift}px)` });
  };
  for (let i = 0; i < 5; i++) {
    const t = i / 5;
    const eased = smoothstep(0, 1, t);
    add(t * LEAD_IN, 0.08 * eased, eased);
  }
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    add(LEAD_IN + t * RUN, 0.08 + 0.92 * (1 - (1 - t) ** 2.4), (1 - t) ** 1.2);
  }
  return { light, mask, picture };
}

let cancelSweep: (() => void) | undefined;

/** Only manual changes use a sweep. ThemeProvider still owns theme state and first paint. */
export function sweepTheme(change: () => void, originX: number) {
  cancelSweep?.();
  const root = document.documentElement;
  const motion = window.matchMedia?.(motionQuery);
  if (
    motion?.matches ||
    document.visibilityState !== "visible" ||
    typeof document.startViewTransition !== "function" ||
    typeof root.animate !== "function" ||
    typeof KeyframeEffect !== "function" ||
    !("pseudoElement" in KeyframeEffect.prototype) ||
    !window.CSS?.supports("selector(::view-transition-new(console-theme-band))") ||
    !window.CSS.supports("mask-image", "linear-gradient(black, transparent)")
  ) {
    change();
    return;
  }

  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 112;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    change();
    return;
  }

  const height = window.innerHeight;
  const center = clamp(originX / window.innerWidth);
  canvas.setAttribute("aria-hidden", "true");
  canvas.setAttribute("data-console-theme-band", "");
  canvas.style.top = `${-BAND_RADIUS * height}px`;
  canvas.style.height = `${2 * BAND_RADIUS * height}px`;
  root.style.setProperty("--console-theme-mask", `url("${makeRevealMask(context, center)}")`);
  root.style.setProperty("--console-theme-mask-height", `${height * MASK_HEIGHT}px`);
  root.style.setProperty("--console-theme-picture-height", `${height}px`);
  root.setAttribute("data-console-theme-sweep", "old");
  document.body.append(canvas);

  let changed = false;
  const commit = () => {
    if (changed) return;
    changed = true;
    flushSync(change);
  };
  const events = new AbortController();
  const animations: Animation[] = [];
  let transition: ViewTransition | undefined;
  const clean = () => {
    if (cancelSweep !== cancel) return;
    events.abort();
    animations.forEach((animation) => animation.cancel());
    canvas.remove();
    cancelSweep = undefined;
    root.removeAttribute("data-console-theme-sweep");
    root.style.removeProperty("--console-theme-mask");
    root.style.removeProperty("--console-theme-mask-height");
    root.style.removeProperty("--console-theme-picture-height");
  };
  const cancel = () => {
    transition?.skipTransition();
    clean();
    commit();
  };
  cancelSweep = cancel;

  try {
    transition = document.startViewTransition(() => {
      commit();
      if (cancelSweep !== cancel) return;
      const colors = readBandColors(context, root);
      root.setAttribute("data-console-theme-sweep", "new");
      paintBand(context, center, colors, root.style.colorScheme === "dark");
    });
    const { signal } = events;
    // Reveal the live Console as soon as the reader interacts with it again.
    for (const type of ["pointerdown", "wheel", "keydown", "resize"]) {
      window.addEventListener(type, cancel, {
        signal,
        capture: true,
        passive: true,
      });
    }
    motion?.addEventListener("change", cancel, { signal });
    void transition.finished.then(clean, clean);
    void transition.ready
      .then(() => {
        if (cancelSweep !== cancel) return;
        const { light, mask, picture } = sweepFrames(height);
        const animate = (frames: Keyframe[], pseudoElement: string) => {
          animations.push(
            root.animate(frames, {
              duration: DURATION,
              pseudoElement,
              fill: "both",
            }),
          );
        };
        animate(light, "::view-transition-new(console-theme-band)");
        animate(mask, "::view-transition-group(root)");
        animate(picture, "::view-transition-old(root)");
        void animations[0].finished.then(cancel, clean);
      })
      .catch(cancel);
  } catch {
    cancel();
  }
}
