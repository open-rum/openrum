import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getRealtimeFeed,
  getRealtimeLocation,
  getRealtimeSummary,
  realtimeStreamPath,
  type RealtimeEventType,
  type RealtimeQueryFilters,
} from "@/lib/api/realtime";

const FEED_CADENCE_MS = 5000;
const DEMO_FEED_CADENCE_MS = 3000;
const SUMMARY_CADENCE_MS = 20_000;
const DEMO_SUMMARY_CADENCE_MS = 10_000;

export type StreamConnectionState = "live" | "polling" | "demo";

function detectSimulatedMode(): boolean {
  if (import.meta.env.VITE_DEMO_MODE === "true") return true;
  if (!import.meta.env.DEV || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem("openrum.devMockMode") === "true";
  } catch {
    return false;
  }
}

const isSimulatedMode = detectSimulatedMode();

export function realtimeSummaryKey(filters: RealtimeQueryFilters) {
  return [
    "realtime",
    "summary",
    filters.projectId,
    filters.environment ?? "",
    filters.country ?? "",
    filters.referrer ?? "",
  ] as const;
}

export function realtimeFeedKey(filters: RealtimeQueryFilters) {
  return [
    "realtime",
    "feed",
    filters.projectId,
    filters.environment ?? "",
    filters.country ?? "",
    filters.referrer ?? "",
    (filters.eventTypes ?? []).join(","),
  ] as const;
}

export function useRealtimeSummary(filters: RealtimeQueryFilters) {
  return useQuery({
    queryKey: realtimeSummaryKey(filters),
    queryFn: ({ signal }) => getRealtimeSummary(filters, signal),
    staleTime: 4000,
    placeholderData: (prev) => prev,
  });
}

export function useRealtimeFeed(filters: RealtimeQueryFilters) {
  return useQuery({
    queryKey: realtimeFeedKey(filters),
    queryFn: ({ signal }) => getRealtimeFeed(filters, signal),
    staleTime: 2500,
    placeholderData: (prev) => prev,
  });
}

export function useRealtimeLocationDetail(
  filters: RealtimeQueryFilters,
  target: { country: string; city?: string; approximate: boolean } | null,
) {
  return useQuery({
    queryKey: [
      "realtime",
      "location",
      filters.projectId,
      filters.environment ?? "",
      filters.country ?? "",
      filters.referrer ?? "",
      target?.country ?? "",
      target?.city ?? "",
      target?.approximate ?? false,
    ] as const,
    queryFn: ({ signal }) =>
      getRealtimeLocation(
        {
          ...filters,
          targetCountry: target!.country,
          targetCity: target!.city,
          approximate: target!.approximate,
        },
        signal,
      ),
    enabled: Boolean(target?.country),
    staleTime: 8000,
  });
}

/**
 * Keeps the realtime page fresh with bounded query cost:
 * - Connects to the lightweight SSE stream; incoming batch signals only set a flag.
 * - Every 5s, if new events arrived (or SSE fell back to polling) and the tab is visible,
 *   invalidates the active feed query.
 * - Every 20s (10s in demo mode), invalidates summary queries so sessions aging out of
 *   the 30-minute window also clear promptly.
 */
export function useRealtimeStreamSync(projectId: string): StreamConnectionState {
  const queryClient = useQueryClient();
  const hasNewEvents = useRef(false);
  const [status, setStatus] = useState<StreamConnectionState>(
    isSimulatedMode ? "demo" : "polling",
  );

  useEffect(() => {
    if (!projectId || isSimulatedMode || typeof EventSource === "undefined") {
      return;
    }

    let closed = false;
    const source = new EventSource(realtimeStreamPath(projectId), { withCredentials: true });

    const onReady = () => {
      if (!closed) setStatus("live");
    };
    const onBatch = () => {
      hasNewEvents.current = true;
    };
    const onRevoked = () => {
      source.close();
      if (!closed) setStatus("polling");
    };
    const onError = () => {
      if (!closed) setStatus("polling");
    };

    source.addEventListener("ready", onReady);
    source.addEventListener("batch", onBatch);
    source.addEventListener("revoked", onRevoked);
    source.onerror = onError;

    return () => {
      closed = true;
      source.removeEventListener("ready", onReady);
      source.removeEventListener("batch", onBatch);
      source.removeEventListener("revoked", onRevoked);
      source.close();
    };
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;

    const feedInterval = window.setInterval(
      () => {
        if (document.hidden) return;
        if (status === "live" && !hasNewEvents.current) return;
        hasNewEvents.current = false;
        void queryClient.invalidateQueries({
          queryKey: ["realtime", "feed", projectId],
          refetchType: "active",
        });
      },
      isSimulatedMode ? DEMO_FEED_CADENCE_MS : FEED_CADENCE_MS,
    );

    const summaryInterval = window.setInterval(
      () => {
        if (document.hidden) return;
        void queryClient.invalidateQueries({
          queryKey: ["realtime", "summary", projectId],
          refetchType: "active",
        });
      },
      isSimulatedMode ? DEMO_SUMMARY_CADENCE_MS : SUMMARY_CADENCE_MS,
    );

    return () => {
      window.clearInterval(feedInterval);
      window.clearInterval(summaryInterval);
    };
  }, [projectId, status, queryClient]);

  return status;
}

export const defaultSelectedEventTypes: RealtimeEventType[] = ["page_view", "error", "custom"];
