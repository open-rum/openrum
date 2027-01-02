export interface RumOptions {
  dsn: string;
  packageName: string;
  environment?: string;
  release?: string;
}

export interface Reply {
  status: number;
  body: string;
  retryAfter?: number;
}

export interface Runtime {
  uuid(): string;
  model: string;
  osVersion: string;
  tablet: boolean;
  send(url: string, key: string, body?: string): Promise<Reply>;
}

interface Policy {
  refreshAfterSeconds?: number;
  eventSampleRate?: number;
  errorSampleRate?: number;
  apiSampleRate?: number;
  emergency?: boolean;
  emergencySampleRate?: number;
}

const limits: Record<string, number[]> = {
  APP_START_COLD: [1500, 3000],
  APP_START_WARM: [500, 1200],
  TTID: [500, 1200],
  TTFD: [1000, 2500],
  SLOW_FRAME_RATE: [5, 15],
  FROZEN_FRAME_RATE: [0.5, 2],
};

function rate(value?: number, fallback = 1): number {
  return typeof value === "number" && value >= 0 && value <= 1 ? value : fallback;
}

interface Pending {
  context: object;
  event: Record<string, unknown>;
}

export class OpenRum {
  private readonly runtime: Runtime;
  private readonly origin: string;
  private readonly key: string;
  private readonly base: object;
  private readonly host: string;
  private context: object;
  private readonly fraction = Math.random();
  private queue: Pending[] = [];
  private active?: Promise<void>;
  private policy: Policy = {};
  private refreshAt = 0;
  private resumeAt = 0;

  constructor(options: RumOptions, runtime: Runtime) {
    const match =
      /^(https?):\/\/([\w.-]+)@([\w.-]+(?::\d+)?|\[[\da-f:]+\](?::\d+)?)\/ingest\/v1\/envelope$/i.exec(
        options.dsn,
      );
    const environment = options.environment ?? "production";
    if (
      !match ||
      !/^[\w][\w.-]{0,127}$/.test(options.packageName) ||
      !environment.trim() ||
      environment.length > 64 ||
      (options.release?.length ?? 0) > 128
    ) {
      throw new Error("Invalid OpenRUM DSN or application context");
    }
    this.runtime = runtime;
    this.origin = match[1] + "://" + match[3];
    this.key = match[2];
    this.host = "app://" + options.packageName;
    this.base = {
      environment,
      release: options.release,
      session_id: runtime.uuid(),
      anonymous_user_id: runtime.uuid(),
      app: { package_name: options.packageName },
      device: {
        os_name: "HarmonyOS",
        os_version: runtime.osVersion.slice(0, 32),
        model: runtime.model.slice(0, 64),
        device_type: runtime.tablet ? "tablet" : "mobile",
      },
    };
    this.context = this.page("/");
  }

  private page(route: string): object {
    return { ...this.base, page_id: this.runtime.uuid(), page: { route, url: this.host + route } };
  }

  trackScreen(name: string): void {
    const route = "/" + name.split(/[?#]/)[0].trim().replace(/^\/+/, "");
    if (route.length > 512 || !/^\/[\w./:-]*$/.test(route)) return;
    this.context = this.page(route);
    this.emit("page_view", { navigation_type: "screen_change" });
  }

  captureEvent(name: string): void {
    if (name.trim() && name.length <= 80) this.emit("custom", { name });
  }

  captureException(error: Error, handled = true): void {
    const name = /^[\w.]{1,128}$/.test(error.name) ? error.name : "Error";
    // Keep only ArkTS frame locations. A raw stack often starts with the original message.
    const stack = (error.stack ?? "")
      .split("\n")
      .map((line) => line.match(/^\s*at [\w.$<>]+ \([\w./-]+\.ets:\d+:\d+\)\s*$/)?.[0])
      .filter(Boolean)
      .join("\n")
      .slice(0, 8192);
    this.emit("error", {
      error: { name, message: name, stack: stack || undefined, handled, mechanism: "arkts.manual" },
    });
  }

  recordRequest(method: string, url: string, durationMs: number, status: number): void {
    const verb = method.toUpperCase();
    const safe = url.split(/[?#]/)[0];
    if (
      !/^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/.test(verb) ||
      !/^https?:\/\/[\w.-]+(?::\d+)?(?:\/[^\s\\]*)?$/.test(safe) ||
      safe.length > 2048 ||
      !Number.isFinite(durationMs) ||
      durationMs < 0 ||
      durationMs > 3600000 ||
      !Number.isInteger(status) ||
      (status !== 0 && (status < 100 || status > 599))
    )
      return;
    this.emit("api", {
      request: {
        method: verb,
        url: safe,
        duration_ms: durationMs,
        status,
        failure: status === 0 ? "network" : status >= 400 ? "http" : undefined,
      },
    });
  }

  recordMobileVital(name: string, value: number): void {
    const pair = limits[name];
    if (
      !Array.isArray(pair) ||
      !Number.isFinite(value) ||
      value < 0 ||
      (name.endsWith("_RATE") && value > 100)
    )
      return;
    this.emit("mobile_vital", {
      metric: {
        name,
        value,
        rating: value <= pair[0] ? "good" : value <= pair[1] ? "needs-improvement" : "poor",
      },
    });
  }

  private emit(type: string, fields: object): void {
    if (Date.now() < this.resumeAt || this.queue.length >= 100) return;
    this.queue.push({
      context: this.context,
      event: {
        event_id: this.runtime.uuid(),
        timestamp: new Date().toISOString(),
        type,
        ...fields,
      },
    });
    if (!this.active) this.active = Promise.resolve().then(() => this.drain());
  }

  async flush(): Promise<void> {
    await this.active;
  }

  private async refresh(): Promise<void> {
    if (Date.now() < this.refreshAt) return;
    this.refreshAt = Date.now() + 30000;
    try {
      const reply = await this.runtime.send(this.origin + "/api/v1/sdk/config", this.key);
      if (reply.status !== 200) return;
      const config: Policy = JSON.parse(reply.body);
      if (!config || typeof config !== "object" || Array.isArray(config)) return;
      this.policy = config;
      const seconds = config.refreshAfterSeconds;
      this.refreshAt =
        Date.now() +
        1000 * (typeof seconds === "number" ? Math.max(30, Math.min(seconds, 3600)) : 300);
    } catch {
      // Continue with the last policy when config is unreachable.
    }
  }

  private sample(event: Record<string, unknown>): boolean {
    const config = this.policy;
    if (config.emergency && this.fraction >= rate(config.emergencySampleRate)) return false;
    const sampled = this.fraction < rate(config.eventSampleRate);
    if (event.type === "error") {
      if (!sampled) event.session_sampled = false;
      return this.fraction < rate(config.errorSampleRate);
    }
    return sampled && (event.type !== "api" || this.fraction < rate(config.apiSampleRate, 0.2));
  }

  private async drain(): Promise<void> {
    try {
      while (this.queue.length) {
        await this.refresh();
        const context = this.queue[0].context;
        const events: object[] = [];
        while (events.length < 10 && this.queue[0]?.context === context) {
          const event = this.queue.shift()!.event;
          if (this.sample(event)) events.push(event);
        }
        if (!events.length) continue;
        try {
          const body = JSON.stringify({
            schema_version: "1.0",
            sent_at: new Date().toISOString(),
            sdk: { name: "openrum-harmonyos", version: "0.0.0-dev" },
            context,
            events,
          });
          const reply = await this.runtime.send(
            this.origin + "/ingest/v1/envelope",
            this.key,
            body,
          );
          if (reply.status === 429) {
            this.resumeAt = Date.now() + 1000 * Math.min(3600, Math.max(1, reply.retryAfter || 60));
            this.queue = [];
          }
        } catch {
          // Best effort, never propagate network failures to the app.
        }
      }
    } finally {
      this.active = undefined;
    }
  }
}
