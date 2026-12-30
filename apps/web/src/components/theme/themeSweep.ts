import { flushSync } from "react-dom";
import type { LightRippleEvent } from "theme-switch-light-ripple/core";
import "theme-switch-light-ripple/style.css";

const motionQuery = "(prefers-reduced-motion: reduce)";

function canAnimateTransition() {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (window.matchMedia?.(motionQuery)?.matches) return false;
  if (document.visibilityState !== "visible") return false;
  return (
    typeof WebGL2RenderingContext === "function" ||
    typeof WebGLRenderingContext === "function" ||
    typeof document.startViewTransition === "function"
  );
}

/**
 * Wraps manual theme changes in the WebGL light-ripple transition (`theme-switch-light-ripple`)
 * with default options. ThemeProvider still owns theme state and first paint.
 */
export function sweepTheme(change: () => void, event?: LightRippleEvent | null) {
  if (!canAnimateTransition()) {
    change();
    return;
  }

  let committed = false;
  const commit = () => {
    if (committed) return;
    committed = true;
    flushSync(change);
  };

  void import("theme-switch-light-ripple/core")
    .then(({ lightRipple }) => lightRipple(commit, event ? { event } : undefined))
    .catch(() => {
      commit();
    });
}
