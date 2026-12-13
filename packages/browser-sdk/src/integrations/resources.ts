import type { ResourceEvent, ResourceType } from "@openrum/protocol";
import type { Integration } from "../client.ts";
import { isIngestURL, sanitizeURL } from "../privacy/url.ts";

type Resource = ResourceEvent["resource"];

/** The fields of a PerformanceResourceTiming entry the integration reads. */
export interface ResourceTiming {
  name: string;
  initiatorType: string;
  startTime?: number;
  duration: number;
  transferSize?: number;
  encodedBodySize?: number;
  decodedBodySize?: number;
  responseStatus?: number;
}

interface ObserverLike {
  observe(options: { type: string; buffered?: boolean }): void;
  disconnect(): void;
}

export interface ResourceRuntime {
  PerformanceObserver?: {
    new (callback: (list: { getEntries(): ResourceTiming[] }) => void): ObserverLike;
    readonly supportedEntryTypes?: readonly string[];
  };
  location?: { href: string };
  performance?: { timeOrigin?: number };
}

/**
 * Per document: a page that loads thousands of images reports at most this
 * many successful loads and failures, whatever the sample rates.
 */
export const maxLoadedResources = 150;
export const maxFailedResources = 50;

// API Requests already report these; the Resources pages never count them.
const apiInitiators = new Set(["fetch", "xmlhttprequest", "beacon"]);

/**
 * Reports static resource loads (`resource` events): successful ones through
 * a buffered PerformanceObserver, sampled by `resourceSampleRate`, and failed
 * ones from the error integration's element `error` events, always.
 *
 * Nothing is observed until the ingest lists `resource` in its configuration:
 * an older ingest rejects the whole batch for an unknown event type. The
 * observer is buffered, so loads before then are still read, and failures
 * seen meanwhile wait in a bounded list.
 */
export function resourceIntegration(
  ownEndpoints: readonly string[] = [],
  runtime: ResourceRuntime | undefined = browserRuntime(),
): Integration {
  return {
    name: "resources",
    setup(client) {
      if (!runtime || client.options.captureResources === false) return;
      const base = runtime.location?.href;
      let observer: ObserverLike | undefined;
      let loaded = 0;
      let failed = 0;
      // Failures held until the ingest accepts resource events, with the time
      // they happened.
      let pending: Array<[Resource, string]> | undefined = [];
      // One failed load can be seen twice: as the element's error event and as
      // its timing entry. Per URL, a positive balance counts error events whose
      // timing entry has not arrived yet, a negative one failed timing entries
      // whose error event has not; the second signal of a pair is skipped, so
      // two failures of one URL still count twice.
      const unmatched = new Map<string, number>();
      const origin = runtime.performance?.timeOrigin;

      const send = (resource: Resource, timestamp: string) => {
        if (pending) {
          if (pending.length < maxFailedResources) pending.push([resource, timestamp]);
          return;
        }
        client.capture({ type: "resource", resource, timestamp });
      };
      // Signals from element errors count +1, from timing entries -1.
      const pair = (url: string, signal: 1 | -1) => {
        const balance = unmatched.get(url) ?? 0;
        if (unmatched.size >= maxFailedResources && !unmatched.has(url)) unmatched.clear();
        if (balance + signal === 0) unmatched.delete(url);
        else unmatched.set(url, balance + signal);
        return balance * signal < 0;
      };
      const fail = (resource: Resource, signal: 1 | -1, timestamp: string) => {
        if (pair(resource.url, signal) || failed >= maxFailedResources) return;
        failed += 1;
        send(resource, timestamp);
      };
      // WebKit can deliver an opaque timing just before the element's error.
      // Give only entries without a status or sizes a short pairing window.
      const opaqueLoads: Array<[Resource, string]> = [];
      let flushTimer: ReturnType<typeof setTimeout> | undefined;
      const recordLoad = (resource: Resource, at: string) => {
        if (!resource.status && (unmatched.get(resource.url) ?? 0) > 0) {
          pair(resource.url, -1);
        } else if (loaded < maxLoadedResources) {
          loaded += 1;
          send(resource, at);
        }
      };
      const flushOpaque = () => {
        flushTimer = undefined;
        for (const [resource, at] of opaqueLoads) recordLoad(resource, at);
        opaqueLoads.length = 0;
      };
      const observe = (entries: ResourceTiming[]) => {
        for (const entry of entries) {
          try {
            if (apiInitiators.has(entry.initiatorType)) continue;
            const resource = describeTiming(entry, base);
            if (!resource || ownEndpoints.some((url) => isIngestURL(resource.url, url, base))) {
              continue;
            }
            // When the load finished, not when the observer read it: buffered
            // entries can be read long after the page loaded.
            const at =
              origin && Number.isFinite(entry.startTime)
                ? new Date(origin + (entry.startTime as number) + entry.duration).toISOString()
                : new Date().toISOString();
            if (!resource.success) fail(resource, -1, at);
            else if (
              !resource.status &&
              resource.transfer_size === undefined &&
              resource.encoded_body_size === undefined &&
              !resource.cache_hit
            ) {
              if (loaded + opaqueLoads.length < maxLoadedResources) {
                opaqueLoads.push([resource, at]);
                flushTimer ??= setTimeout(flushOpaque, 100);
              }
            } else recordLoad(resource, at);
          } catch {
            // One unreadable entry must not stop the others.
          }
        }
      };
      const start = () => {
        if (observer || !client.acceptsResources()) return;
        const queued = pending ?? [];
        pending = undefined;
        for (const [resource, timestamp] of queued) send(resource, timestamp);
        const Observer = runtime.PerformanceObserver;
        if (!Observer || !Observer.supportedEntryTypes?.includes("resource")) return;
        try {
          observer = new Observer((list) => observe(list.getEntries()));
          observer.observe({ type: "resource", buffered: true });
        } catch {
          observer = undefined;
        }
      };

      client.onResourceError((target) => {
        const resource = describeElement(target, base);
        if (resource) fail(resource, 1, new Date().toISOString());
      });
      client.onEventFields(start);
      start();
      return () => {
        client.onEventFields(undefined);
        client.onResourceError(undefined);
        observer?.disconnect();
        if (flushTimer !== undefined) {
          clearTimeout(flushTimer);
          flushOpaque();
        }
        pending = undefined;
      };
    },
  };
}

/** A resource event's details from a timing entry, or undefined for a non-network URL. */
export function describeTiming(entry: ResourceTiming, base?: string): Resource | undefined {
  const location = resourceLocation(entry.name, base);
  if (!location) return undefined;
  const status = validStatus(entry.responseStatus);
  const transfer = byteCount(entry.transferSize);
  const encoded = byteCount(entry.encodedBodySize);
  const decoded = byteCount(entry.decodedBodySize);
  const duration = Number.isFinite(entry.duration) ? entry.duration : 0;
  const opaque = !transfer && !encoded && !decoded;
  return {
    resource_type: classifyResource(entry.initiatorType, location.path),
    url: location.url,
    host: location.host,
    duration_ms: Math.round(Math.min(Math.max(duration, 0), 3_600_000) * 10) / 10,
    // A cross-origin response without Timing-Allow-Origin reports every size
    // as 0. That is unknown rather than empty, so no size is sent.
    ...(opaque || transfer === undefined ? {} : { transfer_size: transfer }),
    ...(opaque || encoded === undefined ? {} : { encoded_body_size: encoded }),
    cache_hit: transfer === 0 && ((decoded ?? 0) > 0 || (encoded ?? 0) > 0),
    ...(status ? { status } : {}),
    success: !status || status < 400,
  };
}

/** A failed resource event for the element behind an `error` event. */
export function describeElement(target: EventTarget | null, base?: string): Resource | undefined {
  if (!target || typeof target !== "object") return undefined;
  const element = target as {
    tagName?: unknown;
    currentSrc?: unknown;
    src?: unknown;
    href?: unknown;
    rel?: unknown;
  };
  if (typeof element.tagName !== "string") return undefined;
  // currentSrc is the srcset candidate the browser picked, which is what its
  // timing entry names.
  const raw = [element.currentSrc, element.src, element.href].find(
    (value) => typeof value === "string" && value,
  );
  const location = typeof raw === "string" ? resourceLocation(raw, base) : undefined;
  if (!location) return undefined;
  const tag = element.tagName.toLowerCase();
  const initiator =
    tag === "link" && !/stylesheet/i.test(String(element.rel ?? "")) ? "other" : tag;
  return {
    resource_type: classifyResource(initiator, location.path),
    url: location.url,
    host: location.host,
    duration_ms: 0,
    cache_hit: false,
    success: false,
  };
}

/**
 * The resource type from the file extension, or else from what started the
 * load. `link` counts as a stylesheet: preloads of other kinds carry an
 * extension that decides first.
 */
export function classifyResource(initiator: string, path: string): ResourceType {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (/^[mc]?js$/.test(extension)) return "script";
  if (extension === "css") return "stylesheet";
  if (/^(woff2?|ttf|otf|eot)$/.test(extension)) return "font";
  if (/^(png|jpe?g|gif|webp|avif|svg|ico|bmp|apng)$/.test(extension)) return "image";
  if (initiator === "script") return "script";
  if (initiator === "link") return "stylesheet";
  if (initiator === "img" || initiator === "image" || initiator === "input") return "image";
  return "other";
}

/**
 * Replaces content hashes that bundlers put in file names with `:hash`, so
 * every build of one asset is one URL: `app.a1b2c3d4.js` → `app.:hash.js`,
 * `chunk-8f9e1a2b.css` → `chunk-:hash.css`, `index-DiwrgTda.js` →
 * `index-:hash.js`. The name is split on `.` and `-` and the extension is kept.
 * A part is a hash when it is 8 to 64 characters of [A-Za-z0-9_] and mixes
 * letters and digits, or, after the first part, is exactly 8 characters with
 * both cases (Vite and Rollup). Readable names such as `jquery.min.js`,
 * `polyfills-es2015.js` and `bootstrap-5.3.0.css` are kept. Ingest applies the
 * same rule (internal/event FoldBuildHash) and both run the cases in
 * packages/protocol/fixtures/build-hash-cases.json.
 */
export function foldBuildHash(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return name;
  return (
    name
      .slice(0, dot)
      .split(/([.-])/)
      .map((part, index) => (index % 2 === 0 && isHash(part, index === 0) ? ":hash" : part))
      .join("") + name.slice(dot)
  );
}

function isHash(part: string, first: boolean): boolean {
  if (part.length < 8 || part.length > 64 || !/^\w+$/.test(part)) return false;
  if (/\d/.test(part)) return /[a-z]/i.test(part);
  return !first && part.length === 8 && /[a-z]/.test(part) && /[A-Z]/.test(part);
}

function resourceLocation(
  raw: string,
  base?: string,
): { url: string; host: string; path: string } | undefined {
  // Non-network URLs (data:, blob:, extensions) are dropped by sanitizeURL.
  const safe = sanitizeURL(raw, base);
  if (!safe || !/^https?:/.test(safe)) return undefined;
  const parsed = new URL(safe);
  const slash = parsed.pathname.lastIndexOf("/") + 1;
  const path = parsed.pathname.slice(0, slash) + foldBuildHash(parsed.pathname.slice(slash));
  return { url: parsed.origin + path, host: parsed.host, path };
}

function validStatus(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 599
    ? value
    : undefined;
}

function byteCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : undefined;
}

function browserRuntime(): ResourceRuntime | undefined {
  if (typeof window === "undefined") return undefined;
  return window as unknown as ResourceRuntime;
}
