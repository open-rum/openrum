import type { WxLike } from "../types.ts";

export interface AppStateIntegrationOptions {
  wx: WxLike | undefined;
  sessionTimeoutMs: number;
  now?: () => number;
  onBackground: () => void;
  onForeground: (sessionRotated: boolean, entry?: unknown) => void;
  setInForeground: (inForeground: boolean) => void;
  rotateSession: () => void;
}

export function installAppStateIntegration(options: AppStateIntegrationOptions): () => void {
  const { wx } = options;
  if (!wx) return () => {};
  const now = options.now ?? (() => Date.now());
  const cleanups: Array<() => void> = [];
  let backgroundedAt: number | null = null;

  if (typeof wx.onAppHide === "function") {
    const onHide = () => {
      backgroundedAt = now();
      options.setInForeground(false);
      options.onBackground();
    };
    wx.onAppHide(onHide);
    cleanups.push(() => {
      wx.offAppHide?.(onHide);
    });
  }

  if (typeof wx.onAppShow === "function") {
    const onShow = (entry?: unknown) => {
      options.setInForeground(true);
      let rotated = false;
      if (backgroundedAt !== null && now() - backgroundedAt >= options.sessionTimeoutMs) {
        options.rotateSession();
        rotated = true;
      }
      backgroundedAt = null;
      options.onForeground(rotated, entry);
    };
    wx.onAppShow(onShow);
    cleanups.push(() => {
      wx.offAppShow?.(onShow);
    });
  }

  return () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
  };
}
