import type { Attributes, Measurements } from "@openrum/protocol";

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}\b/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const SENSITIVE_KEY_PATTERN =
  /(pass(word|wd)?|secret|token|authorization|cookie|set-cookie|api[-_]?key|credit[-_]?card|cvv|ssn|js[-_]?code|open[-_]?id|union[-_]?id|session[-_]?key|encrypted[-_]?data|wx[-_]?code|login[-_]?code|cloud[-_]?id)/i;

export function scrubText(value: string, maxLength: number): string {
  const cleaned = value
    .replace(BEARER_PATTERN, "Bearer [Filtered]")
    .replace(JWT_PATTERN, "[Filtered]")
    .replace(EMAIL_PATTERN, "[Filtered]");
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

export function scrubAttributes(
  input: Attributes | undefined,
  maxEntries = 20,
): Attributes | undefined {
  if (!input) return undefined;
  const output: Attributes = {};
  let count = 0;
  for (const [rawKey, rawValue] of Object.entries(input)) {
    if (count >= maxEntries) break;
    const key = rawKey.trim().slice(0, 64);
    if (!key) continue;
    const strValue = typeof rawValue === "string" ? rawValue : String(rawValue);
    output[key] = SENSITIVE_KEY_PATTERN.test(key) ? "[Filtered]" : scrubText(strValue, 512);
    count += 1;
  }
  return count > 0 ? output : undefined;
}

export function scrubMeasurements(
  input: Measurements | undefined,
  maxEntries = 20,
): Measurements | undefined {
  if (!input) return undefined;
  const output: Measurements = {};
  let count = 0;
  for (const [rawKey, value] of Object.entries(input)) {
    if (count >= maxEntries) break;
    const key = rawKey.trim().slice(0, 64);
    if (!key || typeof value !== "number" || !Number.isFinite(value)) continue;
    output[key] = value;
    count += 1;
  }
  return count > 0 ? output : undefined;
}

// WeChat Mini Program runtimes do not expose global URL. Parse absolute HTTP(S)
// authorities directly with a strict regex.
const HTTP_URL =
  /^(https?:\/\/)(?:([^/@?#\\\s]+)@)?(\[[\da-f:.]+\]|[a-z\d._-]+)(?::(\d{1,5}))?(\/[^?#\s\\]*)?$/i;

function splitURL(address: string) {
  const match = HTTP_URL.exec(address);
  if (!match || Number(match[4]) > 65535) return null;
  const [, scheme, user, host, port, path] = match;
  const origin = scheme!.toLowerCase() + host!.toLowerCase() + (port ? ":" + port : "");
  return { user, origin, endpoint: origin + (path || "/") };
}

export function parseMiniProgramDSN(raw: string) {
  const parsed = splitURL(raw.trim());
  if (!parsed?.user || parsed.user.includes(":")) throw new TypeError("Invalid OpenRUM DSN");
  const writeKey = decodeURIComponent(parsed.user);
  if (/[\r\n]/.test(writeKey)) throw new TypeError("Invalid OpenRUM write key");
  return { origin: parsed.origin, endpoint: parsed.endpoint, writeKey };
}

export function sanitizeHttpUrl(rawUrl: string): string | null {
  return splitURL(rawUrl.split(/[?#]/, 1)[0] ?? "")?.endpoint.slice(0, 2048) ?? null;
}

export function buildAppPageUrl(appId: string, route: string): string {
  const safeAppId =
    appId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "") || "wechat.miniprogram";
  const normalizedRoute = normalizeRoutePath(route);
  return `app://${safeAppId}${normalizedRoute}`.slice(0, 2048);
}

export function normalizeRoutePath(route: string): string {
  const trimmed = route.trim().split(/[?#]/, 1)[0] ?? "";
  if (!trimmed || trimmed === "/") return "/";
  return (trimmed.startsWith("/") ? trimmed : `/${trimmed}`).slice(0, 512);
}
