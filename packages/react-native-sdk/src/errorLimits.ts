import type { ErrorEvent, EventContext } from "@openrum/protocol";

export interface ErrorLimitOptions {
  errorDedupeWindowMs: number;
  maxErrorsPerMinute: number;
}

export const defaultErrorLimits: ErrorLimitOptions = {
  errorDedupeWindowMs: 10_000,
  maxErrorsPerMinute: 30,
};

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

export function errorKey(event: Pick<ErrorEvent, "error" | "fingerprint">): string {
  const { name, message, stack } = event.error;
  return `${event.error.mechanism === "custom"}\n${name}\n${message.slice(0, 512)}\n${topFrame(stack)}\n${event.fingerprint?.join("\n") ?? ""}`;
}

function topFrame(stack: string | undefined): string {
  if (!stack) return "";
  for (const line of stack.split("\n", 12)) {
    const trimmed = line.trim();
    const hermes = /address at\s+([^\s):]+):(\d+):(\d+)\)?$/.exec(trimmed);
    if (hermes) return `${hermes[1]!.replace(/[?#].*/, "")}:${hermes[2]}:${hermes[3]}`;
    const frame = /([^\s(@]+):(\d+):(\d+)\)?$/.exec(trimmed);
    if (frame) return `${frame[1]!.replace(/[?#].*/, "")}:${frame[2]}:${frame[3]}`;
  }
  return "";
}

export interface CapturedErrorRecord {
  event: ErrorEvent;
  context: EventContext;
}

interface DedupeWindow {
  first: CapturedErrorRecord;
  repeats: number;
  lastAt?: string;
  timer?: ReturnType<typeof setTimeout>;
}

export class ErrorLimiter {
  options: ErrorLimitOptions;
  readonly #report: (first: CapturedErrorRecord, repeats: number, lastAt: string) => void;
  readonly #now: () => number;
  readonly #windows = new Map<string, DedupeWindow>();
  #minuteStart = -Infinity;
  #sent = 0;

  constructor(
    options: ErrorLimitOptions,
    report: (first: CapturedErrorRecord, repeats: number, lastAt: string) => void,
    now: () => number,
  ) {
    this.options = options;
    this.#report = report;
    this.#now = now;
  }

  repeat(key: string, at: string): boolean {
    const window = this.#windows.get(key);
    if (!window) return false;
    window.repeats += 1;
    window.lastAt = at;
    return true;
  }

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

  track(key: string, first: CapturedErrorRecord): void {
    if (!this.options.errorDedupeWindowMs) return;
    const window: DedupeWindow = { first, repeats: 0 };
    this.#windows.set(key, window);
    this.#arm(key, window);
  }

  discard(): void {
    for (const window of this.#windows.values()) clearTimeout(window.timer);
    this.#windows.clear();
  }

  flush(): void {
    for (const window of this.#windows.values()) {
      clearTimeout(window.timer);
      this.#summarise(window);
    }
    this.#windows.clear();
  }

  #arm(key: string, window: DedupeWindow): void {
    window.timer = setTimeout(() => {
      if (window.repeats && this.options.errorDedupeWindowMs) {
        this.#summarise(window);
        this.#arm(key, window);
      } else if (this.#windows.get(key) === window) {
        this.#windows.delete(key);
        this.#summarise(window);
      }
    }, this.options.errorDedupeWindowMs || 1);
  }

  #summarise(window: DedupeWindow): void {
    if (!window.repeats) return;
    const { repeats, lastAt } = window;
    window.repeats = 0;
    this.#report(window.first, repeats, lastAt!);
  }
}
