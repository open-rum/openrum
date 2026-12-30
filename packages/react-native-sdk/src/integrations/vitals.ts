import type { MobileVitalEvent, MobileVitalName } from "@openrum/protocol";

export function rateMobileVital(
  name: MobileVitalName,
  value: number,
): MobileVitalEvent["metric"]["rating"] {
  switch (name) {
    case "APP_START_COLD":
      return value <= 1000 ? "good" : value <= 2500 ? "needs-improvement" : "poor";
    case "APP_START_WARM":
      return value <= 500 ? "good" : value <= 1200 ? "needs-improvement" : "poor";
    case "TTID":
      return value <= 600 ? "good" : value <= 1500 ? "needs-improvement" : "poor";
    case "TTFD":
      return value <= 1200 ? "good" : value <= 3000 ? "needs-improvement" : "poor";
    case "SLOW_FRAME_RATE":
      return value <= 5 ? "good" : value <= 15 ? "needs-improvement" : "poor";
    case "FROZEN_FRAME_RATE":
      return value <= 1 ? "good" : value <= 3 ? "needs-improvement" : "poor";
  }
}

export class FrameRateMonitor {
  readonly #onSample: (slowRatePercent: number, frozenRatePercent: number) => void;
  readonly #windowMs: number;
  #rafId: number | null = null;
  #running = false;
  #lastFrameAt = 0;
  #windowStart = 0;
  #totalFrames = 0;
  #slowFrames = 0;
  #frozenFrames = 0;

  constructor(
    onSample: (slowRatePercent: number, frozenRatePercent: number) => void,
    windowMs = 10_000,
  ) {
    this.#onSample = onSample;
    this.#windowMs = windowMs;
  }

  start(): void {
    if (this.#running || typeof globalThis.requestAnimationFrame !== "function") return;
    this.#running = true;
    this.#reset(nowMs());
    this.#tick();
  }

  #reset(at: number): void {
    this.#totalFrames = this.#slowFrames = this.#frozenFrames = 0;
    this.#windowStart = this.#lastFrameAt = at;
  }

  // Attribute shorter windows to the screen that actually produced the frames.
  finishWindow(at = nowMs()): void {
    if (this.#totalFrames >= 10) {
      const slowPct = Math.round((this.#slowFrames / this.#totalFrames) * 10_000) / 100;
      const frozenPct = Math.round((this.#frozenFrames / this.#totalFrames) * 10_000) / 100;
      this.#onSample(slowPct, frozenPct);
    }
    this.#reset(at);
  }

  stop(): void {
    this.#running = false;
    if (this.#rafId !== null && typeof globalThis.cancelAnimationFrame === "function") {
      globalThis.cancelAnimationFrame(this.#rafId);
    }
    this.#rafId = null;
  }

  #tick(): void {
    if (!this.#running) return;
    const id = globalThis.requestAnimationFrame((timestamp) => {
      if (!this.#running || this.#rafId !== id) return;
      const current = typeof timestamp === "number" && timestamp > 0 ? timestamp : nowMs();
      const delta = current - this.#lastFrameAt;
      this.#lastFrameAt = current;
      if (delta > 0 && delta < 30_000) {
        this.#totalFrames += 1;
        if (delta > 16.7) this.#slowFrames += 1;
        if (delta > 700) this.#frozenFrames += 1;
      }
      if (current - this.#windowStart >= this.#windowMs && this.#totalFrames >= 10) {
        this.finishWindow(current);
      }
      this.#tick();
    });
    this.#rafId = id;
  }
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}
