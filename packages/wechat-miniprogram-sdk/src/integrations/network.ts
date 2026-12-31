import type { APIEvent } from "@openrum/protocol";
import {
  isTextualContentType,
  maxBodyReadChars,
  omittedBody,
  prepareBody,
} from "@openrum/protocol/body";
import { collectHeaders, type CompiledCapture } from "@openrum/protocol/capture";
import { createTraceContext } from "../ids.ts";
import { sanitizeHttpUrl } from "../privacy.ts";
import type {
  WxDownloadFileOption,
  WxFailResult,
  WxLike,
  WxRequestOption,
  WxUploadFileOption,
} from "../types.ts";
import { getHeaderValue } from "../wxRuntime.ts";

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

export interface NetworkIntegrationOptions {
  wx: WxLike | undefined;
  ignoreUrls: string[];
  tracePropagationTargets: Array<string | RegExp>;
  captureUploadDownload?: boolean;
  debug?: boolean;
  getCapture: () => CompiledCapture | undefined;
  recordApi: (request: APIEvent["request"], trace?: { trace_id: string; span_id?: string }) => void;
  recordBreadcrumb: (method: string, url: string, status?: number, durationMs?: number) => void;
}

export function installNetworkIntegration(options: NetworkIntegrationOptions): () => void {
  const { wx } = options;
  if (!wx) return () => {};
  const cleanups: Array<() => void> = [];

  if (typeof wx.request === "function") {
    const originalRequest = wx.request;
    const wrappedRequest = (reqOptions: WxRequestOption) => {
      if (
        !reqOptions ||
        typeof reqOptions.url !== "string" ||
        shouldIgnoreUrl(reqOptions.url, options.ignoreUrls)
      ) {
        return originalRequest.call(wx, reqOptions);
      }

      const rawMethod = (reqOptions.method ?? "GET").toUpperCase();
      const method = normalizeMethod(rawMethod);
      const startedAt = nowMs();
      const sanitized = sanitizeHttpUrl(reqOptions.url);

      let trace: { trace_id: string; span_id?: string } | undefined;
      let header = reqOptions.header ? { ...reqOptions.header } : undefined;
      if (matchesTargets(reqOptions.url, options.tracePropagationTargets)) {
        const created = createTraceContext();
        trace = { trace_id: created.traceId, span_id: created.spanId };
        header = header ?? {};
        if (!getHeaderValue(header, "traceparent")) {
          header.traceparent = created.traceparent;
        }
      }

      const rule =
        sanitized && ALLOWED_METHODS.has(rawMethod)
          ? options.getCapture()?.select(method, sanitized)
          : undefined;
      const reqHeaders =
        rule && header
          ? collectHeaders(rule.request, (name) => getHeaderValue(header, name) ?? null)
          : undefined;
      const reqBody = extractRequestBody(rule?.requestBody, reqOptions.data, header);

      const originalSuccess = reqOptions.success;
      const originalFail = reqOptions.fail;

      const wrappedOptions: WxRequestOption = {
        ...reqOptions,
        ...(header ? { header } : {}),
        success: (res) => {
          const durationMs = elapsedMs(startedAt);
          if (sanitized) {
            const status = typeof res?.statusCode === "number" ? res.statusCode : undefined;
            const resHeaders =
              rule && res?.header
                ? collectHeaders(rule.response, (name) => getHeaderValue(res.header, name) ?? null)
                : undefined;
            const resBody = extractResponseBody(rule?.responseBody, res?.data, res?.header);
            const failure: APIEvent["request"]["failure"] =
              status !== undefined && status >= 400 ? "http" : undefined;
            options.recordApi(
              {
                method,
                url: sanitized,
                ...(status !== undefined ? { status } : {}),
                duration_ms: durationMs,
                ...(failure ? { failure } : {}),
                ...(reqHeaders ? { request_headers: reqHeaders } : {}),
                ...(resHeaders ? { response_headers: resHeaders } : {}),
                ...(reqBody ? { request_body: reqBody } : {}),
                ...(resBody ? { response_body: resBody } : {}),
              },
              trace,
            );
            options.recordBreadcrumb(method, sanitized, status, durationMs);
          }
          originalSuccess?.(res);
        },
        fail: (err: WxFailResult) => {
          const durationMs = elapsedMs(startedAt);
          if (sanitized) {
            const failure = classifyWxFailure(err?.errMsg);
            options.recordApi(
              {
                method,
                url: sanitized,
                duration_ms: durationMs,
                failure,
                ...(reqHeaders ? { request_headers: reqHeaders } : {}),
                ...(reqBody ? { request_body: reqBody } : {}),
              },
              trace,
            );
            options.recordBreadcrumb(method, sanitized, undefined, durationMs);
          }
          originalFail?.(err);
        },
      };

      return originalRequest.call(wx, wrappedOptions);
    };

    if (defineWxMethod(wx, "request", wrappedRequest, options.debug)) {
      cleanups.push(() => {
        if (wx.request === wrappedRequest) {
          defineWxMethod(wx, "request", originalRequest, false);
        }
      });
    }
  }

  if (options.captureUploadDownload) {
    if (typeof wx.uploadFile === "function") {
      const originalUpload = wx.uploadFile;
      const wrappedUpload = (uploadOptions: WxUploadFileOption) => {
        if (
          !uploadOptions ||
          typeof uploadOptions.url !== "string" ||
          shouldIgnoreUrl(uploadOptions.url, options.ignoreUrls)
        ) {
          return originalUpload.call(wx, uploadOptions);
        }
        const startedAt = nowMs();
        const sanitized = sanitizeHttpUrl(uploadOptions.url);
        const originalSuccess = uploadOptions.success;
        const originalFail = uploadOptions.fail;
        return originalUpload.call(wx, {
          ...uploadOptions,
          success: (res) => {
            const durationMs = elapsedMs(startedAt);
            if (sanitized) {
              const status = typeof res?.statusCode === "number" ? res.statusCode : undefined;
              options.recordApi({
                method: "POST",
                url: sanitized,
                ...(status !== undefined ? { status } : {}),
                duration_ms: durationMs,
                ...(status !== undefined && status >= 400 ? { failure: "http" } : {}),
              });
              options.recordBreadcrumb("POST", sanitized, status, durationMs);
            }
            originalSuccess?.(res);
          },
          fail: (err) => {
            const durationMs = elapsedMs(startedAt);
            if (sanitized) {
              options.recordApi({
                method: "POST",
                url: sanitized,
                duration_ms: durationMs,
                failure: classifyWxFailure(err?.errMsg),
              });
              options.recordBreadcrumb("POST", sanitized, undefined, durationMs);
            }
            originalFail?.(err);
          },
        });
      };
      if (defineWxMethod(wx, "uploadFile", wrappedUpload, options.debug)) {
        cleanups.push(() => {
          if (wx.uploadFile === wrappedUpload) {
            defineWxMethod(wx, "uploadFile", originalUpload, false);
          }
        });
      }
    }

    if (typeof wx.downloadFile === "function") {
      const originalDownload = wx.downloadFile;
      const wrappedDownload = (downloadOptions: WxDownloadFileOption) => {
        if (
          !downloadOptions ||
          typeof downloadOptions.url !== "string" ||
          shouldIgnoreUrl(downloadOptions.url, options.ignoreUrls)
        ) {
          return originalDownload.call(wx, downloadOptions);
        }
        const startedAt = nowMs();
        const sanitized = sanitizeHttpUrl(downloadOptions.url);
        const originalSuccess = downloadOptions.success;
        const originalFail = downloadOptions.fail;
        return originalDownload.call(wx, {
          ...downloadOptions,
          success: (res) => {
            const durationMs = elapsedMs(startedAt);
            if (sanitized) {
              const status = typeof res?.statusCode === "number" ? res.statusCode : undefined;
              options.recordApi({
                method: "GET",
                url: sanitized,
                ...(status !== undefined ? { status } : {}),
                duration_ms: durationMs,
                ...(status !== undefined && status >= 400 ? { failure: "http" } : {}),
              });
              options.recordBreadcrumb("GET", sanitized, status, durationMs);
            }
            originalSuccess?.(res);
          },
          fail: (err) => {
            const durationMs = elapsedMs(startedAt);
            if (sanitized) {
              options.recordApi({
                method: "GET",
                url: sanitized,
                duration_ms: durationMs,
                failure: classifyWxFailure(err?.errMsg),
              });
              options.recordBreadcrumb("GET", sanitized, undefined, durationMs);
            }
            originalFail?.(err);
          },
        });
      };
      if (defineWxMethod(wx, "downloadFile", wrappedDownload, options.debug)) {
        cleanups.push(() => {
          if (wx.downloadFile === wrappedDownload) {
            defineWxMethod(wx, "downloadFile", originalDownload, false);
          }
        });
      }
    }
  }

  return () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
  };
}

function defineWxMethod<K extends "request" | "uploadFile" | "downloadFile">(
  wx: WxLike,
  key: K,
  value: WxLike[K],
  debug?: boolean,
): boolean {
  try {
    Object.defineProperty(wx, key, {
      configurable: true,
      writable: true,
      enumerable: true,
      value,
    });
    return true;
  } catch {
    try {
      wx[key] = value;
      return true;
    } catch (err) {
      if (debug) {
        console.warn(`[OpenRUM] Unable to instrument wx.${key}:`, err);
      }
      return false;
    }
  }
}

function extractRequestBody(
  enabled: boolean | undefined,
  data: unknown,
  headers?: Record<string, string>,
): string | undefined {
  if (!enabled || data === undefined || data === null) return undefined;
  const contentType = getHeaderValue(headers, "content-type") ?? "application/json";
  if (!isTextualContentType(contentType)) return undefined;
  const text = typeof data === "string" ? data : safeJson(data);
  if (!text) return undefined;
  return text.length > maxBodyReadChars ? omittedBody : prepareBody(text);
}

function extractResponseBody(
  enabled: boolean | undefined,
  data: unknown,
  headers?: Record<string, string>,
): string | undefined {
  if (!enabled || data === undefined || data === null) return undefined;
  const contentType = getHeaderValue(headers, "content-type");
  if (contentType && !isTextualContentType(contentType)) return undefined;
  const text = typeof data === "string" ? data : safeJson(data);
  if (!text) return undefined;
  return text.length > maxBodyReadChars ? omittedBody : prepareBody(text);
}

function safeJson(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return undefined;
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

function classifyWxFailure(errMsg?: string): APIEvent["request"]["failure"] {
  const lower = (errMsg ?? "").toLowerCase();
  if (lower.includes("timeout")) return "timeout";
  if (lower.includes("abort")) return "abort";
  return "network";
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

function elapsedMs(startedAt: number): number {
  return Math.max(0, Math.min(3_600_000, Math.round((nowMs() - startedAt) * 100) / 100));
}
