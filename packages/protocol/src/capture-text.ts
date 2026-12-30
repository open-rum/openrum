export const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const bearerPattern = /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const cardPattern = /\b(?:\d[ -]*?){13,19}\b/g;

export function scrubText(value: string): string {
  const normalizedURL = /^https?:\/\//i.test(value) ? sanitizeURL(value) : undefined;
  const source = normalizedURL ?? value;
  return source
    .replace(emailPattern, "[REDACTED_EMAIL]")
    .replace(bearerPattern, "[REDACTED_TOKEN]")
    .replace(cardPattern, "[REDACTED_NUMBER]");
}

// RN's built-in URL has read-only credential and fragment properties.
function sanitizeURL(raw: string): string | undefined {
  try {
    const clean = raw.split(/[?#]/, 1)[0].replace(/^(https?:\/\/)[^/]*@/i, "$1");
    return new URL(clean).toString().slice(0, 2048);
  } catch {
    return undefined;
  }
}
