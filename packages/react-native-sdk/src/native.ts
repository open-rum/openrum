import type { ErrorEvent, EventContext, EventV1 } from "@openrum/protocol";
import type { BreadcrumbItem } from "./context.ts";
import { uuidV4 } from "./ids.ts";
import { scrubMeasurements, scrubText } from "./privacy.ts";
import { deterministicFraction, type SamplingOptions } from "./sampling.ts";
import type { Transport } from "./transport.ts";

// The optional autolinked package implements this interface. JSON keeps the
// bridge independent of RN versions and out of the pure JS entry point.
export interface NativeMonitor {
  start(owner: string, scope: string, snapshot: string): void;
  update(owner: string, snapshot: string): void;
  pending(owner: string): Promise<string>;
  acknowledge(scope: string, id: string): void;
  stop(owner: string): void;
  purge(scope: string): Promise<void>;
}

interface Snapshot {
  context: EventContext;
  breadcrumbs: BreadcrumbItem[];
  rate: number;
  sampled: boolean;
}

const errors = new Map([
  ["android.crash", "UncaughtException"],
  ["android.native_crash", "NativeCrash"],
  ["android.oom", "OutOfMemoryError"],
  ["android.anr", "ApplicationNotResponding"],
  ["ios.exception", "NSException"],
  ["ios.signal", "FatalSignal"],
]);

interface Report {
  id: string;
  at: number;
  kind: string;
  name?: string;
  stack?: string;
  measurements?: Record<string, number>;
  snapshot: Snapshot;
}

function decode(report: Report): EventV1 | undefined {
  const { id, at, kind, snapshot } = report;
  if (!snapshot.sampled || !snapshot.context.session_id || !(at > 0)) return;
  const base = { event_id: id, timestamp: new Date(at).toISOString(), sample_rate: snapshot.rate };
  const name = errors.get(kind);
  if (name) {
    const error: ErrorEvent = {
      ...base,
      type: "error",
      error: {
        name: scrubText(report.name || name, 128),
        message: name,
        handled: false,
        mechanism: "rn." + kind,
        ...(report.stack ? { stack: scrubText(report.stack, 32768) } : {}),
      },
      breadcrumbs: snapshot.breadcrumbs,
    };
    return error;
  }
  if (
    !/^(android|ios)\.(monitored|startup|frames|memory_warning|system_kill|unknown_exit|suspected_oom)$/.test(
      kind,
    )
  )
    return;
  return {
    ...base,
    type: "custom",
    name: kind.endsWith(".monitored") ? "rn.native.monitored" : "rn." + kind,
    attributes: { source: kind.split(".")[0] },
    measurements: scrubMeasurements(report.measurements),
  };
}

// Reinitialization may race the previous client’s final POST and acknowledgement.
const closing = new Map<string, Promise<void>>();

export class NativeCollector {
  readonly #owner = uuidV4();
  readonly #module: NativeMonitor;
  readonly #scope: string;
  readonly #transport: Transport;
  readonly #transform: (event: EventV1) => EventV1 | null;
  readonly #supportsDevice: () => boolean;
  #started = false;
  #closed = false;
  #timer?: ReturnType<typeof setInterval>;
  #reading?: Promise<void>;

  constructor(
    module: NativeMonitor,
    scope: string,
    transport: Transport,
    transform: (event: EventV1) => EventV1 | null,
    supportsDevice: () => boolean,
  ) {
    this.#module = module;
    this.#scope = scope;
    this.#transport = transport;
    this.#transform = transform;
    this.#supportsDevice = supportsDevice;
  }

  sync(context: EventContext, breadcrumbs: BreadcrumbItem[], sampling: SamplingOptions) {
    if (this.#closed) return;
    // Keep coverage and failures in the same deterministic cohort.
    const rate = Math.min(sampling.eventSampleRate, sampling.errorSampleRate);
    const sampled = deterministicFraction(context.session_id) < rate;
    const snapshot: Snapshot = {
      context,
      rate,
      sampled,
      breadcrumbs: breadcrumbs.slice(-10).map(({ category, message, timestamp, level }) => ({
        category,
        timestamp,
        level,
        message: message.split(/[?#]/, 1)[0].slice(0, 256),
      })),
    };
    try {
      const json = JSON.stringify(snapshot);
      if (this.#started) this.#module.update(this.#owner, json);
      else {
        this.#module.start(this.#owner, this.#scope, json);
        this.#started = true;
        this.#timer = setInterval(() => void this.read(), 15000);
        this.#timer.unref?.();
        void this.read();
      }
    } catch {
      /* Unavailable native modules must not break JS monitoring. */
    }
  }

  read(): Promise<void> {
    if (this.#closed || !this.#started || this.#transport.stopped) return Promise.resolve();
    return (this.#reading ??= this.#drain().finally(() => {
      this.#reading = undefined;
    }));
  }

  async #drain() {
    try {
      const previous = closing.get(this.#scope);
      if (previous) await previous;
      if (this.#closed) return;
      const reports: Report[] = JSON.parse(await this.#module.pending(this.#owner));
      if (this.#closed || !Array.isArray(reports)) return;
      for (const report of reports) {
        if (!report || typeof report.id !== "string" || this.#transport.has(report.id)) continue;
        const acknowledge = () => this.#module.acknowledge(this.#scope, report.id);
        try {
          const decoded = decode(report);
          const event = decoded && this.#transform(decoded);
          if (!event || event.type !== decoded.type) acknowledge();
          else {
            // The server may have changed since this report was persisted.
            const context = report.snapshot.context;
            if (!this.#supportsDevice()) {
              delete context.device;
              delete context.app;
            }
            this.#transport.enqueue({
              event: { ...event, event_id: report.id },
              context,
              acknowledge,
            });
          }
        } catch {
          /* Ignore corrupt entries without blocking the rest of the batch. */
        }
      }
    } catch {
      /* Retry on the next poll. */
    }
  }

  finish(delivery: Promise<void>) {
    const scope = this.#scope;
    const previous = closing.get(scope);
    const done = Promise.allSettled([previous, delivery]).then(() => {
      if (closing.get(scope) === done) closing.delete(scope);
    });
    closing.set(scope, done);
  }

  async purge() {
    await this.#module.purge(this.#scope);
  }

  stop() {
    this.#closed = true;
    clearInterval(this.#timer);
    try {
      if (this.#started) this.#module.stop(this.#owner);
    } catch {
      /* Best effort. */
    }
  }
}
