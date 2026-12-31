export const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const bearerPattern = /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const jwtPattern = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const cardPattern = /\b(?:\d[ -]*?){13,19}\b/g;
const embeddedUrlPattern = /\bhttps?:\/\/[^\s"'<>]+/gi;

export function scrubText(value: string): string {
  const trimmed = value.trim();
  const source = /^https?:\/\//i.test(trimmed)
    ? sanitizeURL(trimmed)
    : value.replace(embeddedUrlPattern, (match) => sanitizeURL(match));
  return source
    .replace(emailPattern, "[REDACTED_EMAIL]")
    .replace(bearerPattern, "[REDACTED_TOKEN]")
    .replace(jwtPattern, "[REDACTED_TOKEN]")
    .replace(cardPattern, "[REDACTED_NUMBER]");
}

// RN's built-in URL has read-only credential and fragment properties, and
// WeChat Mini Program runtimes do not expose global URL at all. Always strip
// query, fragment, and authority credentials (including credentials containing
// spaces) before optional URL canonicalization, and fall back to the stripped
// string when global URL is absent or rejects the input.
function sanitizeURL(raw: string): string {
  const clean = raw
    .trim()
    .split(/[?#]/, 1)[0]
    .replace(/^(https?:\/\/)[^/\\]*@/i, "$1");
  if (typeof URL === "function") {
    try {
      const parsed = new URL(clean);
      if (!parsed.username && !parsed.password) {
        return parsed.toString().slice(0, 2048);
      }
    } catch {
      // Fall through to the URL-less sanitized string below.
    }
  }
  return clean.slice(0, 2048);
}
