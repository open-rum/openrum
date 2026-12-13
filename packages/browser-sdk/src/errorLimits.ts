import type { ErrorEvent } from "@openrum/protocol";
import type { CapturedEvent } from "./client.ts";

/**
 * Error repeats and the per-minute error budget.
 *
 * A render loop or a failing poll can throw the same error hundreds of times a
 * second. The first occurrence is sent at once; repeats inside the window are
 * only counted, and when the window closes one summary event carries the
 * count (`repeat_count`). Errors past the per-minute budget are dropped and
 * counted in diagnostics. The check runs before the context snapshot, so a
 * storm costs one string build and one map lookup per error.
 */
export interface ErrorLimitOptions {
  /** Repeats of one error within this many milliseconds are counted, not sent. 0 turns it off. */
  errorDedupeWindowMs: number;
  /** Errors sent per minute, summaries excluded. Further errors are dropped and counted. */
  maxErrorsPerMinute: number;
}

export const defaultErrorLimits: ErrorLimitOptions = {
  errorDedupeWindowMs: 10_000,
  maxErrorsPerMinute: 30,
};

/** Takes each valid value from `input`, and the rest from `fallback`. */
export function normalizeErrorLimits(
  input: Partial<ErrorLimitOptions>,
  fallback: ErrorLimitOptions = defaultErrorLimits,
): ErrorLimitOptions {
  return {
    errorDedupeWindowMs:
      whole(input.errorDedupeWindowMs, 0, 60_000) ?? fallback.errorDedupeWindowMs,
    maxErrorsPerMinute: whole(input.maxErrorsPerMinute, 1, 10_000) ?? fallback.maxErrorsPerMinute,
  };
}

function whole(value: unknown, minimum: number, maximum: number): number | undefined {
  return Number.isInteger(value) && (value as number) >= minimum && (value as number) <= maximum
    ? (value as number)
    : undefined;
}

/**
 * The identity two occurrences share: type, message and the first stack frame
 * with its query and fragment removed, plus any custom fingerprint.
 */
export function errorKey(event: Pick<ErrorEvent, "error" | "fingerprint">): string {
  const { name, message, stack } = event.error;
  return `${event.error.mechanism === "custom"}\n${name}\n${message.slice(0, 512)}\n${topFrame(stack)}\n${event.fingerprint?.join("\n") ?? ""}`;
}

function topFrame(stack: string | undefined): string {
  if (!stack) return "";
  // Chrome `at f (url:1:2)`, Firefox and Safari `f@url:1:2`.
  for (const line of stack.split("\n", 12)) {
    const frame = /([^\s(@]+):(\d+):(\d+)\)?$/.exec(line.trim());
    if (frame) return `${frame[1]!.replace(/[?#].*/, "")}:${frame[2]}:${frame[3]}`;
  }
  return "";
}

interface Window {
  first: CapturedEvent;
  repeats: number;
  lastAt?: string;
  timer?: ReturnType<typeof setTimeout>;
}

export class ErrorLimiter {
  options: ErrorLimitOptions;
  readonly #report: (first: CapturedEvent, repeats: number, lastAt: string) => void;
  readonly #now: () => number;
  readonly #windows = new Map<string, Window>();
  #minuteStart = -Infinity;
  #sent = 0;

  constructor(
    options: ErrorLimitOptions,
    report: (first: CapturedEvent, repeats: number, lastAt: string) => void,
    now: () => number,
  ) {
    this.options = options;
    this.#report = report;
    this.#now = now;
  }

  /** Counts a repeat of an error whose window is open. False means it is not one. */
  repeat(key: string, at: string): boolean {
    const window = this.#windows.get(key);
    if (!window) return false;
    window.repeats += 1;
    window.lastAt = at;
    return true;
  }

  /** Spends the minute's budget on a new error. False means the budget is gone. */
  admit(): boolean {
    const now = this.#now();
    if (now - this.#minuteStart >= 60_000) {
      this.#minuteStart = now;
      this.#sent = 0;
    }
    if (this.#sent >= this.options.maxErrorsPerMinute) return false;
    this.#sent += 1;
    return true;
  }

  /** Opens the repeat window of an error that was just sent. */
  track(key: string, first: CapturedEvent): void {
    if (!this.options.errorDedupeWindowMs) return;
    const window: Window = { first, repeats: 0 };
    this.#windows.set(key, window);
    this.#arm(key, window);
  }

  /** Reports every pending count now. Called when the page is hidden or the client closes. */
  flush(): void {
    for (const window of this.#windows.values()) {
      clearTimeout(window.timer);
      this.#summarise(window);
    }
    this.#windows.clear();
  }

  #arm(key: string, window: Window): void {
    window.timer = setTimeout(() => {
      // An error that keeps repeating keeps its window, so a steady storm
      // yields one summary per window rather than a new first event each time.
      if (window.repeats && this.options.errorDedupeWindowMs) {
        this.#summarise(window);
        this.#arm(key, window);
      } else if (this.#windows.get(key) === window) {
        this.#windows.delete(key);
        this.#summarise(window);
      }
    }, this.options.errorDedupeWindowMs || 1);
  }

  #summarise(window: Window): void {
    if (!window.repeats) return;
    const { repeats, lastAt } = window;
    window.repeats = 0;
    this.#report(window.first, repeats, lastAt!);
  }
}
