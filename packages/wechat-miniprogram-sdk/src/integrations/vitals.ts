import type { MobileVitalEvent, MobileVitalName } from "@openrum/protocol";
import type { WxLike, WxPerformanceEntry } from "../types.ts";

export type VitalRating = MobileVitalEvent["metric"]["rating"];

export interface VitalsIntegrationOptions {
  wx: WxLike | undefined;
  recordVital: (name: MobileVitalName, value: number) => void;
  onObserverColdStart?: () => void;
  onObserverTtid?: (path?: string) => void;
}

export function rateMobileVital(name: MobileVitalName, value: number): VitalRating {
  let good = 0;
  let poor = 0;
  switch (name) {
    case "APP_START_COLD":
      good = 1500;
      poor = 3000;
      break;
    case "APP_START_WARM":
      good = 500;
      poor = 1200;
      break;
    case "TTID":
      good = 500;
      poor = 1200;
      break;
    case "TTFD":
      good = 1000;
      poor = 2500;
      break;
    case "SLOW_FRAME_RATE":
      good = 5;
      poor = 15;
      break;
    case "FROZEN_FRAME_RATE":
      good = 0.5;
      poor = 2;
      break;
  }
  if (value <= good) return "good";
  if (value <= poor) return "needs-improvement";
  return "poor";
}

export function installVitalsIntegration(options: VitalsIntegrationOptions): () => void {
  const { wx } = options;
  if (!wx || typeof wx.getPerformance !== "function") return () => {};

  let coldStartRecorded = false;
  try {
    const perf = wx.getPerformance();
    if (!perf || typeof perf.createObserver !== "function") return () => {};

    const observer = perf.createObserver((entryList) => {
      const entries = entryList?.getEntries?.() ?? [];
      for (const entry of entries) {
        handlePerformanceEntry(entry, options, () => {
          if (coldStartRecorded) return false;
          coldStartRecorded = true;
          return true;
        });
      }
    });

    observer.observe({ entryTypes: ["navigation", "render", "script"] });
    return () => {
      try {
        observer.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
    };
  } catch {
    return () => {};
  }
}

function handlePerformanceEntry(
  entry: WxPerformanceEntry,
  options: VitalsIntegrationOptions,
  claimColdStart: () => boolean,
): void {
  const duration = typeof entry?.duration === "number" ? entry.duration : Number.NaN;
  if (!Number.isFinite(duration) || duration < 0) return;

  if (entry.name === "appLaunch") {
    if (claimColdStart()) {
      options.onObserverColdStart?.();
      options.recordVital("APP_START_COLD", duration);
    }
    return;
  }

  if (entry.name === "firstRender" || entry.name === "route") {
    options.onObserverTtid?.(entry.path);
    options.recordVital("TTID", duration);
  }
}
