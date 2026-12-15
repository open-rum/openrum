import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { ConsoleMonitoring } from "@/lib/api/consoleMonitoring";
import type { startConsoleMonitoring } from "@openrum/console-monitoring";

// The SDK restores global fetch, XHR and history hooks asynchronously. Wait
// for the previous account to release them before wrapping them again.
let closing: Promise<void> | undefined;

export function useConsoleMonitoring(
  monitoring: ConsoleMonitoring | null | undefined,
  userId: string,
) {
  const { dsn, apiSampleRate } = monitoring ?? {};
  const router = useRouter();
  const [startup, setStartup] = useState<"pending" | "started" | "failed">("pending");
  useEffect(() => {
    if (!dsn || !userId) return;
    let active = true;
    let client: ReturnType<typeof startConsoleMonitoring> | undefined;
    void Promise.all([import("@openrum/console-monitoring"), closing])
      .then(([{ startConsoleMonitoring }]) => {
        if (!active) return;
        const readRoute = () => {
          const matches = router.matchRoutes(window.location.pathname);
          return matches.some((match) => match.routeId === "/protected")
            ? (matches.at(-1)?.fullPath ?? "/")
            : "/";
        };
        const flushFirstView = readRoute() === "/setup/prepare";
        client = startConsoleMonitoring(dsn, userId, readRoute, { flushFirstView, apiSampleRate });
        setStartup("started");
      })
      .catch(() => {
        if (active) setStartup("failed");
      });
    return () => {
      active = false;
      if (client) closing = client.close();
    };
  }, [dsn, apiSampleRate, router, userId]);
  return startup;
}
