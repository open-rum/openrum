import type { OpenRUMClient } from "@openrum/browser";
import { useEffect } from "react";

// Let close restore the browser hooks before a new client installs its own.
let closing: Promise<void> | undefined;

export function useConsoleMonitoring(dsn: string | undefined) {
  useEffect(() => {
    if (!dsn) return;
    let active = true;
    let client: OpenRUMClient | undefined;
    void Promise.all([import("@openrum/browser"), closing])
      .then(([{ init }]) => {
        if (active) client = init({ dsn });
      })
      .catch(() => {
        // Monitoring must never block the Console.
      });
    return () => {
      active = false;
      if (client) closing = client.close();
    };
  }, [dsn]);
}
