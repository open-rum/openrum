export const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const bearerPattern = /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const jwtPattern = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const cardPattern = /\b(?:\d[ -]*?){13,19}\b/g;

export function scrubText(value: string): string {
  const normalizedURL = /^https?:\/\//i.test(value) ? sanitizeURL(value) : undefined;
  const source = normalizedURL ?? value;
  return source
    .replace(emailPattern, "[REDACTED_EMAIL]")
    .replace(bearerPattern, "[REDACTED_TOKEN]")
    .replace(jwtPattern, "[REDACTED_TOKEN]")
    .replace(cardPattern, "[REDACTED_NUMBER]");
}

// RN's built-in URL has read-only credential and fragment properties, and
// WeChat Mini Program runtimes do not expose global URL at all. Always fall
// back to the query-, fragment-, and credential-stripped string.
function sanitizeURL(raw: string): string {
  const clean = raw.split(/[?#]/, 1)[0].replace(/^(https?:\/\/)[^/\s]*@/i, "$1");
  if (typeof URL === "function") {
    try {
      return new URL(clean).toString().slice(0, 2048);
    } catch {
      // Fall through to the URL-less sanitized string below.
    }
  }
  return clean.slice(0, 2048);
}
