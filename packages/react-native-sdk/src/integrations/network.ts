import type { APIEvent } from "@openrum/protocol";
import { collectHeaders, type CompiledCapture } from "@openrum/protocol/capture";
import {
  prepareBody,
  isTextualContentType,
  maxBodyReadChars,
  omittedBody,
} from "@openrum/protocol/body";
import { createTraceContext } from "../ids.ts";
import { sanitizeHttpUrl } from "../privacy.ts";

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

export interface NetworkIntegrationOptions {
  ignoreUrls: string[];
  tracePropagationTargets: Array<string | RegExp>;
  getCapture: () => CompiledCapture | undefined;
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

      const rawMethod = (
        init?.method ??
        (typeof input === "object" && input && "method" in input ? input.method : "GET")
      ).toUpperCase();
      const method = normalizeMethod(rawMethod);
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

      const sanitized = sanitizeHttpUrl(rawUrl);
      const rule =
        sanitized && ALLOWED_METHODS.has(rawMethod)
          ? options.getCapture()?.select(method, sanitized)
          : undefined;
      const headers =
        rule && (rule.request.length || rule.requestBody)
          ? new Headers(
              nextInit?.headers ??
                (typeof Request !== "undefined" && input instanceof Request
                  ? input.headers
                  : undefined),
            )
          : undefined;
      const reqHeaders =
        rule && headers ? collectHeaders(rule.request, (name) => headers.get(name)) : undefined;
      const reqBody =
        rule?.requestBody &&
        typeof nextInit?.body === "string" &&
        isTextualContentType(headers?.get("content-type"))
          ? prepareBody(nextInit.body)
          : undefined;

      try {
        const response = await originalFetch(input, nextInit);
        const durationMs = Math.max(
          0,
          Math.min(3_600_000, Math.round((nowMs() - startedAt) * 100) / 100),
        );
        if (sanitized) {
          const resHeaders = rule
            ? collectHeaders(rule.response, (name) => response.headers.get(name))
            : undefined;
          let resBody: string | undefined;
          if (rule?.responseBody && typeof response.clone === "function") {
            try {
              if (isTextualContentType(response.headers.get("content-type"))) {
                resBody =
                  Number(response.headers.get("content-length")) > maxBodyReadChars
                    ? omittedBody
                    : prepareBody(await response.clone().text());
              }
            } catch {
              // A response without a readable copy must still reach the app.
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

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}
