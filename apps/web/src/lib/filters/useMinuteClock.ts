import { useSyncExternalStore } from "react";

const MINUTE = 60_000;

/**
 * The current minute (epoch minutes). Relative ranges are resolved from the URL whenever it
 * changes. Dashboard subscribers advance on five-minute boundaries. Hidden tabs
 * wait and catch up on focus.
 */
export function useMinuteClock(interval: 1 | 5 = 1) {
  const snapshot = interval === 5 ? currentFiveMinutes : currentMinute;
  return useSyncExternalStore(
    interval === 5 ? subscribeFiveMinutes : subscribe,
    snapshot,
    snapshot,
  );
}

function currentFiveMinutes() {
  return Math.floor(currentMinute() / 5) * 5;
}

function subscribeFiveMinutes(listener: () => void) {
  return subscribe(listener, 5 * MINUTE);
}

function currentMinute() {
  return Math.floor(Date.now() / MINUTE);
}

function subscribe(listener: () => void, interval = MINUTE) {
  let timer: number;
  let stopped = false;
  const notify = () => {
    if (document.visibilityState !== "hidden") listener();
  };
  const schedule = () => {
    timer = window.setTimeout(
      () => {
        if (stopped) return;
        notify();
        schedule();
      },
      interval - (Date.now() % interval) + 50,
    );
  };
  schedule();
  window.addEventListener("focus", notify);
  document.addEventListener("visibilitychange", notify);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    window.removeEventListener("focus", notify);
    document.removeEventListener("visibilitychange", notify);
  };
}
