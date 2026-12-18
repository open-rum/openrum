import { useEffect, useRef, useState } from "react";

export const LIVE_FEED_MAX_ITEMS = 12;
export const LIVE_FEED_RELEASE_MS = 1100;
const LIVE_FEED_SEEN_LIMIT = 500;

interface FeedState<T> {
  key: string;
  primed: boolean;
  shown: T[];
}

/**
 * Turns a newest-first list refetched in periodic bursts into a live pop-in
 * stream that inserts one new event at a time. Supports pausing while the user
 * hovers over the feed so items do not shift under the pointer.
 */
export function useLiveFeed<T extends { id: string }>(
  items: T[] | undefined,
  resetKey = "",
  releaseMs = LIVE_FEED_RELEASE_MS,
  paused = false,
): T[] {
  const [state, setState] = useState<FeedState<T>>(() => ({
    key: resetKey,
    primed: items !== undefined,
    shown: items ? items.slice(0, LIVE_FEED_MAX_ITEMS) : [],
  }));

  const seenIds = useRef<Set<string>>(new Set(items ? items.map((item) => item.id) : []));
  const queue = useRef<T[]>([]);
  const lastKeyRef = useRef(resetKey);
  const lastPrimedRef = useRef(items !== undefined);
  const pausedRef = useRef(paused);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  if (state.key !== resetKey) {
    setState({
      key: resetKey,
      primed: items !== undefined,
      shown: items ? items.slice(0, LIVE_FEED_MAX_ITEMS) : [],
    });
  } else if (!state.primed && items !== undefined) {
    setState({
      key: resetKey,
      primed: true,
      shown: items.slice(0, LIVE_FEED_MAX_ITEMS),
    });
  }

  useEffect(() => {
    if (lastKeyRef.current !== resetKey) {
      lastKeyRef.current = resetKey;
      lastPrimedRef.current = items !== undefined;
      queue.current = [];
      seenIds.current = new Set(items ? items.map((item) => item.id) : []);
      return;
    }
    if (!items) return;
    if (!lastPrimedRef.current) {
      lastPrimedRef.current = true;
      seenIds.current = new Set(items.map((item) => item.id));
      queue.current = [];
      return;
    }

    if (seenIds.current.size > LIVE_FEED_SEEN_LIMIT) {
      seenIds.current = new Set(items.map((item) => item.id));
    }

    const arrivals = items.filter((item) => !seenIds.current.has(item.id));
    if (arrivals.length === 0) return;

    for (const item of arrivals) {
      seenIds.current.add(item.id);
    }
    queue.current = [...queue.current, ...arrivals.reverse()].slice(-LIVE_FEED_MAX_ITEMS);
  }, [items, resetKey]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (pausedRef.current) return;
      const next = queue.current.shift();
      if (next) {
        setState((prev) => ({
          ...prev,
          shown: [next, ...prev.shown].slice(0, LIVE_FEED_MAX_ITEMS),
        }));
      }
    }, releaseMs);
    return () => window.clearInterval(interval);
  }, [releaseMs]);

  return state.shown;
}

export function useRelativeNow(intervalMs = 5000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
