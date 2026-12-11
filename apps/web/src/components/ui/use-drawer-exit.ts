import * as React from "react";

const drawerExitMs = 500;

/**
 * Keeps a drawer mounted while it slides out, then reports that it closed. Vaul only reports
 * the end of an animation it started itself, so the exit is timed here to match its 500ms.
 */
function useDrawerExit(onClosed: () => void) {
  const [open, setOpen] = React.useState(true);
  const latest = React.useRef(onClosed);
  const timer = React.useRef<number | undefined>(undefined);
  React.useLayoutEffect(() => {
    latest.current = onClosed;
  });
  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  const close = React.useCallback(() => {
    setOpen(false);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => latest.current(), drawerExitMs);
  }, []);
  return { open, close };
}

export { useDrawerExit };
