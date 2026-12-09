import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import type { startConsoleMonitoring } from "@openrum/console-monitoring";

export function useConsoleMonitoring(dsn: string | undefined) {
  const router = useRouter();
  useEffect(() => {
    if (!dsn) return;
    let active = true;
    let client: ReturnType<typeof startConsoleMonitoring> | undefined;
    void import("@openrum/console-monitoring")
      .then(({ startConsoleMonitoring }) => {
        if (!active) return;
        client = startConsoleMonitoring(dsn, () => {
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
      void client?.close();
    };
  }, [dsn, router]);
}
