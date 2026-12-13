import { useEffect, useState } from "react";

/**
 * Charts may measure their DOM during React commits. Wait until the drawer's
 * own motion has settled before mounting them, including drawers opened on mount.
 */
export function useStableDrawerLayout(drawer: HTMLElement | null) {
  const [settledDrawer, setSettledDrawer] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!drawer) return;
    const panel = drawer;
    let previous: DOMRect | undefined;
    let frame = requestAnimationFrame(checkLayout);

    function checkLayout() {
      const current = panel.getBoundingClientRect();
      const moving = panel
        .getAnimations?.()
        .some(
          (animation) =>
            animation.playbackRate !== 0 &&
            (animation.playState === "running" || animation.pending) &&
            animation.playState !== "paused" &&
            Number.isFinite(animation.effect?.getComputedTiming().endTime),
        );
      if (
        !moving &&
        previous &&
        current.x === previous.x &&
        current.y === previous.y &&
        current.width === previous.width &&
        current.height === previous.height
      ) {
        setSettledDrawer(panel);
        return;
      }
      // Recheck after cancellation as well as completion. Layout is also the
      // fallback when a browser cannot enumerate the drawer's CSS animations.
      previous = moving ? undefined : current;
      frame = requestAnimationFrame(checkLayout);
    }

    return () => cancelAnimationFrame(frame);
  }, [drawer]);

  return drawer !== null && drawer === settledDrawer;
}
