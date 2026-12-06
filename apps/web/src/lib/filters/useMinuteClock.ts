import { useSyncExternalStore } from "react";

const MINUTE = 60_000;

/**
 * The current minute (epoch minutes). Relative ranges are resolved from the URL whenever it
 * changes, so pages re-read "最近 24 小时" each minute without rewriting the URL. Hidden tabs
 * wait and catch up on focus.
 */
export function useMinuteClock() {
  return useSyncExternalStore(subscribe, currentMinute, currentMinute);
}

function currentMinute() {
  return Math.floor(Date.now() / MINUTE);
}

function subscribe(listener: () => void) {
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
      MINUTE - (Date.now() % MINUTE) + 50,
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
