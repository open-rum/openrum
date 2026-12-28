import { MAX_KEEPALIVE_BYTES } from "../transport/envelope.ts";
import type { ReplayRuntime, ReplaySegmentPayload } from "./types.ts";

const MIN_GZIP_BYTES = 1024;

export interface ReplayUploadResult {
  ok: boolean;
  stop: boolean;
  retryable: boolean;
  retryAfterMs?: number;
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(30_000, Math.round(seconds * 1000));
  }
  return undefined;
}

async function compressPayload(
  raw: Uint8Array,
  runtime: ReplayRuntime,
): Promise<{ body: BodyInit; compressed: boolean }> {
  if (raw.byteLength >= MIN_GZIP_BYTES && runtime.CompressionStream && runtime.Response) {
    try {
      const stream = new runtime.Response(raw as unknown as BodyInit).body?.pipeThrough(
        new runtime.CompressionStream("gzip"),
      );
      if (stream) {
        const buffer = await new runtime.Response(stream).arrayBuffer();
        if (buffer.byteLength < raw.byteLength) {
          return { body: new Uint8Array(buffer), compressed: true };
        }
      }
    } catch {
      // Fall back to identity encoding when CompressionStream fails.
    }
  }
  return { body: raw as unknown as BodyInit, compressed: false };
}

export async function sendReplaySegment(
  endpoint: string,
  writeKey: string,
  payload: ReplaySegmentPayload,
  runtime: ReplayRuntime,
  keepalivePreferred = false,
): Promise<ReplayUploadResult> {
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const useSyncKeepalive = keepalivePreferred && encoded.byteLength <= MAX_KEEPALIVE_BYTES;
  const { body, compressed } = useSyncKeepalive
    ? { body: encoded as unknown as BodyInit, compressed: false }
    : await compressPayload(encoded, runtime);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-OpenRUM-Key": writeKey,
  };
  if (compressed) {
    headers["Content-Encoding"] = "gzip";
  }

  try {
    const response = await runtime.fetch(endpoint, {
      method: "POST",
      headers,
      body,
      credentials: "omit",
      ...(useSyncKeepalive ? { keepalive: true } : {}),
    });
    if (response.status === 401 || response.status === 403) {
      return { ok: false, stop: true, retryable: false };
    }
    if (response.ok) {
      try {
        const data = (await response.json()) as { accepted?: boolean; dropped?: string };
        if (
          data.dropped === "replay_disabled" ||
          data.dropped === "session_quota_exceeded" ||
          data.dropped === "storage_pressure"
        ) {
          return { ok: false, stop: true, retryable: false };
        }
      } catch {
        // Empty or non-JSON 202 is still accepted.
      }
      return { ok: true, stop: false, retryable: false };
    }
    const retryable = response.status === 429 || response.status >= 500;
    return {
      ok: false,
      stop: false,
      retryable,
      retryAfterMs: retryable
        ? parseRetryAfterMs(response.headers?.get?.("Retry-After") ?? null)
        : undefined,
    };
  } catch {
    return { ok: false, stop: false, retryable: true };
  }
}
