import type { Attributes, HeaderMap, Measurements } from "@openrum/protocol";

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const SENSITIVE_KEY_PATTERN =
  /(pass(word|wd)?|secret|token|authorization|cookie|set-cookie|api[-_]?key|credit[-_]?card|cvv|ssn)/i;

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

export function scrubHeaders(input: HeaderMap | undefined, maxEntries = 20): HeaderMap | undefined {
  if (!input) return undefined;
  const output: HeaderMap = {};
  let count = 0;
  for (const [rawKey, rawValue] of Object.entries(input)) {
    if (count >= maxEntries) break;
    const key = rawKey.trim().toLowerCase().slice(0, 64);
    if (!key || SENSITIVE_KEY_PATTERN.test(key)) continue;
    output[key] = scrubText(String(rawValue), 512);
    count += 1;
  }
  return count > 0 ? output : undefined;
}

export function sanitizeHttpUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString().slice(0, 2048);
  } catch {
    return null;
  }
}

export function buildAppPageUrl(packageName: string, route: string): string {
  const safePkg =
    packageName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "") || "react-native.app";
  const normalizedRoute = normalizeRoutePath(route);
  return `app://${safePkg}${normalizedRoute}`.slice(0, 2048);
}

export function normalizeRoutePath(route: string): string {
  const trimmed = route.trim().split(/[?#]/, 1)[0] ?? "";
  if (!trimmed || trimmed === "/") return "/";
  return (trimmed.startsWith("/") ? trimmed : `/${trimmed}`).slice(0, 512);
}
