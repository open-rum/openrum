import type { APIEvent, HeaderMap } from "@openrum/protocol";
import type { APICaptureRule } from "../config.ts";
import { createTraceContext } from "../ids.ts";
import { sanitizeHttpUrl, scrubHeaders, scrubText } from "../privacy.ts";

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

export interface NetworkIntegrationOptions {
  ignoreUrls: string[];
  tracePropagationTargets: Array<string | RegExp>;
  getCaptureRules: () => APICaptureRule[];
  recordApi: (request: APIEvent["request"], trace?: { trace_id: string; span_id?: string }) => void;
  recordBreadcrumb: (method: string, url: string, status?: number, durationMs?: number) => void;
}

export function installNetworkIntegration(options: NetworkIntegrationOptions): () => void {
  const cleanups: Array<() => void> = [];

  if (typeof globalThis.fetch === "function") {
    const originalFetch = globalThis.fetch;
    const wrappedFetch: typeof globalThis.fetch = async (input, init) => {
      const rawUrl = extractFetchUrl(input);
      if (!rawUrl || shouldIgnoreUrl(rawUrl, options.ignoreUrls)) {
        return originalFetch(input, init);
      }

      const method = normalizeMethod(
        init?.method ??
          (typeof input === "object" && input && "method" in input ? input.method : "GET"),
      );
      const startedAt = nowMs();

      let trace: { trace_id: string; span_id?: string } | undefined;
      let nextInit = init;
      if (matchesTargets(rawUrl, options.tracePropagationTargets)) {
        const created = createTraceContext();
        trace = { trace_id: created.traceId, span_id: created.spanId };
        const headers = new Headers(
          init?.headers ?? (input instanceof Request ? input.headers : undefined),
        );
        if (!headers.has("traceparent")) {
          headers.set("traceparent", created.traceparent);
        }
        nextInit = { ...init, headers };
      }

      const rule = findMatchingCaptureRule(options.getCaptureRules(), method, rawUrl);
      const reqHeaders = rule?.requestHeaders?.length
        ? pickHeaders(
            nextInit?.headers ?? (input instanceof Request ? input.headers : undefined),
            rule.requestHeaders,
          )
        : undefined;
      const reqBody =
        rule?.captureRequestBody && typeof nextInit?.body === "string"
          ? scrubText(nextInit.body, 8192)
          : undefined;

      try {
        const response = await originalFetch(input, nextInit);
        const durationMs = Math.max(
          0,
          Math.min(3_600_000, Math.round((nowMs() - startedAt) * 100) / 100),
        );
        const sanitized = sanitizeHttpUrl(rawUrl);
        if (sanitized) {
          const resHeaders = rule?.responseHeaders?.length
            ? pickHeaders(response.headers, rule.responseHeaders)
            : undefined;
          let resBody: string | undefined;
          if (rule?.captureResponseBody && typeof response.clone === "function") {
            try {
              const text = await response.clone().text();
              if (text) resBody = scrubText(text, 8192);
            } catch {
              // Ignore body read failures.
            }
          }
          const failure: APIEvent["request"]["failure"] =
            response.status >= 400 ? "http" : undefined;
          options.recordApi(
            {
              method,
              url: sanitized,
              status: response.status,
              duration_ms: durationMs,
              ...(failure ? { failure } : {}),
              ...(reqHeaders ? { request_headers: reqHeaders } : {}),
              ...(resHeaders ? { response_headers: resHeaders } : {}),
              ...(reqBody ? { request_body: reqBody } : {}),
              ...(resBody ? { response_body: resBody } : {}),
            },
            trace,
          );
          options.recordBreadcrumb(method, sanitized, response.status, durationMs);
        }
        return response;
      } catch (err) {
        const durationMs = Math.max(
          0,
          Math.min(3_600_000, Math.round((nowMs() - startedAt) * 100) / 100),
        );
        const sanitized = sanitizeHttpUrl(rawUrl);
        if (sanitized) {
          const isAbort = err instanceof Error && err.name === "AbortError";
          options.recordApi(
            {
              method,
              url: sanitized,
              duration_ms: durationMs,
              failure: isAbort ? "abort" : "network",
              ...(reqHeaders ? { request_headers: reqHeaders } : {}),
              ...(reqBody ? { request_body: reqBody } : {}),
            },
            trace,
          );
          options.recordBreadcrumb(method, sanitized, undefined, durationMs);
        }
        throw err;
      }
    };

    globalThis.fetch = wrappedFetch;
    cleanups.push(() => {
      if (globalThis.fetch === wrappedFetch) {
        globalThis.fetch = originalFetch;
      }
    });
  }

  return () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
  };
}

function extractFetchUrl(input: Parameters<typeof globalThis.fetch>[0]): string | null {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  if (typeof input === "object" && input && "url" in input && typeof input.url === "string") {
    return input.url;
  }
  return null;
}

function normalizeMethod(raw: string | undefined): APIEvent["request"]["method"] {
  const upper = (raw ?? "GET").toUpperCase();
  return (ALLOWED_METHODS.has(upper) ? upper : "GET") as APIEvent["request"]["method"];
}

function shouldIgnoreUrl(url: string, ignoreUrls: string[]): boolean {
  return ignoreUrls.some((ignored) => ignored && url.startsWith(ignored));
}

function matchesTargets(url: string, targets: Array<string | RegExp>): boolean {
  return targets.some((target) =>
    typeof target === "string" ? url.includes(target) : target.test(url),
  );
}

function findMatchingCaptureRule(
  rules: APICaptureRule[],
  method: string,
  rawUrl: string,
): APICaptureRule | undefined {
  if (rules.length === 0) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return undefined;
  }
  const host = parsed.host.toLowerCase();
  return rules.find((rule) => {
    if (rule.method && rule.method !== method) return false;
    if (rule.host && rule.host !== host) return false;
    if (rule.pathPrefix && !parsed.pathname.startsWith(rule.pathPrefix)) return false;
    return true;
  });
}

function pickHeaders(
  source: HeadersInit | Headers | undefined,
  allowList: string[],
): HeaderMap | undefined {
  if (!source) return undefined;
  const allowed = new Set(allowList.map((name) => name.toLowerCase()));
  const collected: HeaderMap = {};
  const headers = source instanceof Headers ? source : new Headers(source);
  headers.forEach((value, key) => {
    if (allowed.has(key.toLowerCase())) {
      collected[key.toLowerCase()] = value;
    }
  });
  return scrubHeaders(collected);
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}
