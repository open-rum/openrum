import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import type { startConsoleMonitoring } from "@openrum/console-monitoring";

// The SDK restores global fetch, XHR and history hooks asynchronously. Wait
// for the previous account to release them before wrapping them again.
let closing: Promise<void> | undefined;

export function useConsoleMonitoring(dsn: string | undefined, userId: string) {
  const router = useRouter();
  useEffect(() => {
    if (!dsn || !userId) return;
    let active = true;
    let client: ReturnType<typeof startConsoleMonitoring> | undefined;
    void Promise.all([import("@openrum/console-monitoring"), closing])
      .then(([{ startConsoleMonitoring }]) => {
        if (!active) return;
        client = startConsoleMonitoring(dsn, userId, () => {
          const matches = router.matchRoutes(window.location.pathname);
          return matches.some((match) => match.routeId === "/protected")
            ? (matches.at(-1)?.fullPath ?? "/")
            : "/";
        });
      })
      .catch(() => {
        // The Console remains available when browser monitoring cannot start.
      });
    return () => {
      active = false;
      if (client) closing = client.close();
    };
  }, [dsn, router, userId]);
}
