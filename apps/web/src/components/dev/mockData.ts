import { createContext, useCallback, useContext, useEffect, useState } from "react";

// Front-end preview data (user decision, 2026-11-11): development builds only, held in page
// state, never stored or shared. A page that offers it owns the switch and provides the
// state here, so nested parts (a detail drawer, its sample list) read the same choice.

/** Whether this build may offer preview data at all. */
export const MOCK_DATA_AVAILABLE = import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE !== "true";

export const MockDataContext = createContext(false);

export function useMockData() {
  return useContext(MockDataContext);
}

/**
 * Reads optional development-only query flags (`?mock=1`, `&clean=1`) so a developer can
 * move between list and detail views or capture clean screenshots without showing the banner.
 */
export function useDevMockState() {
  const [enabled, setEnabled] = useState(() => {
    if (!MOCK_DATA_AVAILABLE || typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("mock") === "1";
  });
  const [hidden, setHidden] = useState(() => {
    if (!MOCK_DATA_AVAILABLE || typeof window === "undefined") return false;
    const params = new URLSearchParams(window.location.search);
    return params.get("mock") === "1" && params.get("clean") === "1";
  });

  const setMock = useCallback((next: boolean) => {
    setEnabled(next);
    if (!next) setHidden(false);
  }, []);

  useEffect(() => {
    if (!MOCK_DATA_AVAILABLE) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && event.shiftKey && event.code === "KeyM") {
        event.preventDefault();
        setHidden((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return { enabled, setEnabled: setMock, hidden, setHidden };
}

/** Appends development preview flags to an internal href when preview mode is active. */
export function appendDevMockParams(href: string, enabled: boolean, hidden: boolean): string {
  if (!MOCK_DATA_AVAILABLE || !enabled) return href;
  const [path, query = ""] = href.split("?");
  const params = new URLSearchParams(query);
  params.set("mock", "1");
  if (hidden) params.set("clean", "1");
  return `${path}?${params.toString()}`;
}
