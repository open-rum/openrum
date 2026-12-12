// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sweepTheme } from "./themeSweep";

const root = document.documentElement;
const reducedMotion = { matches: false, addEventListener: vi.fn() };
const swatches = new Uint8ClampedArray(12);
const paintCanvas = vi.fn<(image: ImageData) => void>();

function stageTransition() {
  let rejectReady!: (reason: Error) => void;
  const ready = new Promise<void>((_, reject) => {
    rejectReady = reject;
  });
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const skipTransition = vi.fn(finish);
  let update: () => void = () => undefined;
  const start = vi.fn((change: () => void) => {
    update = change;
    return { ready, finished, skipTransition };
  });
  Object.defineProperty(document, "startViewTransition", { configurable: true, value: start });
  return { start, rejectReady, skipTransition, update: () => update() };
}

beforeEach(() => {
  reducedMotion.matches = false;
  swatches.fill(0);
  paintCanvas.mockClear();
  vi.stubGlobal("matchMedia", () => reducedMotion);
  vi.stubGlobal("CSS", { supports: () => true });
  vi.stubGlobal(
    "KeyframeEffect",
    class {
      get pseudoElement() {
        return null;
      }
    },
  );
  Object.defineProperty(root, "animate", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,");
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return {
      canvas: this,
      createImageData: () => ({ data: new Uint8ClampedArray(this.width * this.height * 4) }),
      fillRect: vi.fn(),
      getImageData: () => ({ data: swatches }),
      putImageData: paintCanvas,
      clearRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
  });
});

afterEach(() => {
  window.dispatchEvent(new Event("keydown"));
  Reflect.deleteProperty(document, "startViewTransition");
  Reflect.deleteProperty(root, "animate");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps the latest requested theme when a skipped transition delivers its update late", () => {
  const first = stageTransition();
  const applied: string[] = [];
  sweepTheme(() => applied.push("first"), 100);

  const second = stageTransition();
  sweepTheme(() => applied.push("second"), 100);
  second.update();
  first.update();

  expect(first.skipTransition).toHaveBeenCalledOnce();
  expect(applied).toEqual(["first", "second"]);
  expect(document.querySelectorAll("[data-console-theme-band]")).toHaveLength(1);
});

it("applies the theme and releases the pictures when the browser skips the reveal", async () => {
  const transition = stageTransition();
  const change = vi.fn();
  sweepTheme(change, 100);
  transition.rejectReady(new Error("Transition skipped"));
  await vi.waitFor(() => expect(change).toHaveBeenCalledOnce());

  transition.update();
  expect(change).toHaveBeenCalledOnce();
  expect(root.hasAttribute("data-console-theme-sweep")).toBe(false);
  expect(document.querySelector("[data-console-theme-band]")).toBeNull();
});

it("applies reduced-motion changes immediately before any snapshot is created", () => {
  reducedMotion.matches = true;
  const transition = stageTransition();
  const change = vi.fn();
  sweepTheme(change, 100);

  expect(change).toHaveBeenCalledOnce();
  expect(transition.start).not.toHaveBeenCalled();
  expect(document.querySelector("[data-console-theme-band]")).toBeNull();
});

it("samples the destination primary only after committing the new theme", () => {
  const transition = stageTransition();
  const oldPrimary = "oklch(60% 0.2 40)";
  const nextPrimary = "oklch(60% 0.2 270)";
  root.style.setProperty("--color-primary", oldPrimary);
  const reads: string[] = [];
  const getPropertyValue = CSSStyleDeclaration.prototype.getPropertyValue;
  vi.spyOn(CSSStyleDeclaration.prototype, "getPropertyValue").mockImplementation(function (
    this: CSSStyleDeclaration,
    name: string,
  ) {
    const value = getPropertyValue.call(this, name);
    if (name === "--color-primary") reads.push(value);
    return value;
  });

  try {
    sweepTheme(() => root.style.setProperty("--color-primary", nextPrimary), 100);
    expect(reads).toHaveLength(0);

    transition.update();
    expect(reads.at(-1)).toBe(nextPrimary);
    expect(reads).not.toContain(oldPrimary);
  } finally {
    root.style.removeProperty("--color-primary");
  }
});

it.each([
  {
    name: "distinct theme colors",
    colors: [
      [240, 60, 30],
      [0, 140, 180],
      [120, 40, 230],
    ],
    center: [0, 140, 180],
  },
  {
    name: "neutral colors",
    colors: [
      [20, 20, 20],
      [140, 140, 140],
      [240, 240, 240],
    ],
    center: [91, 116, 255],
  },
  {
    name: "three close colors",
    colors: [
      [150, 90, 60],
      [170, 110, 80],
      [210, 150, 120],
    ],
    center: [91, 116, 255],
  },
])("paints the expected center for $name", ({ colors, center }) => {
  swatches.set(colors.flatMap((rgb) => [...rgb, 255]));
  const transition = stageTransition();
  sweepTheme(() => undefined, window.innerWidth / 2);
  transition.update();

  const [image] = paintCanvas.mock.lastCall!;
  const centerByte = (56 * 96 + 48) * 4;
  expect([...image.data.slice(centerByte, centerByte + 3)]).toEqual(center);
});
