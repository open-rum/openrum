export const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const bearerPattern = /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const jwtPattern = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const cardPattern = /\b(?:\d[ -]*?){13,19}\b/g;
const schemePattern = /https?:[/\\]{2,}/gi;
// Brackets can delimit IPv6 hosts or query arrays. Apostrophes are legal in userinfo.
const hardDelimiterPattern = /[\r\n"<>`{}]/;

export function scrubText(value: string): string {
  const source = scrubUrls(value);
  return source
    .replace(emailPattern, "[REDACTED_EMAIL]")
    .replace(bearerPattern, "[REDACTED_TOKEN]")
    .replace(jwtPattern, "[REDACTED_TOKEN]")
    .replace(cardPattern, "[REDACTED_NUMBER]");
}

/**
 * Finds and sanitizes every http(s) URL in `value` in a single linear pass,
 * handling leading/trailing whitespace, multiple URLs in one string, extra
 * slashes after scheme (e.g. `https:///user:pass@host/path`), and credentials
 * containing spaces (e.g. `https://user:my secret@host/a?token=1`).
 */
function scrubUrls(value: string): string {
  schemePattern.lastIndex = 0;
  const starts: Array<{ index: number; afterScheme: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = schemePattern.exec(value)) !== null) {
    starts.push({ index: match.index, afterScheme: match.index + match[0].length });
  }
  if (starts.length === 0) return value;

  // If the whole trimmed string is a single standalone URL (no text before or after),
  // return the sanitized URL directly without outer whitespace.
  const trimmed = value.trim();
  if (starts.length === 1 && value.slice(0, starts[0]!.index).trim() === "") {
    const end = findUrlEnd(value, starts[0]!.afterScheme, value.length);
    if (value.slice(end).trim() === "") {
      return sanitizeURL(trimmed);
    }
  }

  let out = "";
  let cursor = 0;
  for (let i = 0; i < starts.length; i++) {
    const { index, afterScheme } = starts[i]!;
    if (index < cursor) continue;
    const nextStart = i + 1 < starts.length ? starts[i + 1]!.index : value.length;
    const end = findUrlEnd(value, afterScheme, nextStart);
    out += value.slice(cursor, index);
    out += sanitizeURL(value.slice(index, end));
    cursor = end;
  }
  out += value.slice(cursor);
  return out;
}

function findUrlEnd(text: string, afterScheme: number, maxEnd: number): number {
  let limit = maxEnd;
  for (let i = afterScheme; i < maxEnd; i++) {
    if (hardDelimiterPattern.test(text[i]!)) {
      limit = i;
      break;
    }
  }

  // Locate first whitespace and first path slash before limit.
  let firstWs = limit;
  let firstSlash = limit;
  for (let i = afterScheme; i < limit; i++) {
    const ch = text[i]!;
    if (firstWs === limit && (ch === " " || ch === "\t")) firstWs = i;
    if (firstSlash === limit && (ch === "/" || ch === "\\")) firstSlash = i;
  }

  // Detect credentials containing spaces inside authority (e.g. `user:my secret@host/path`),
  // where `:` appears before the first whitespace and `@` appears before the first path slash.
  if (firstWs < firstSlash) {
    const beforeWs = text.slice(afterScheme, firstWs);
    const atIndex = afterScheme + text.slice(afterScheme, firstSlash).lastIndexOf("@");
    if (atIndex > firstWs && beforeWs.includes(":") && atIndex + 1 < limit) {
      let extended = limit;
      for (let i = atIndex + 1; i < limit; i++) {
        const ch = text[i]!;
        if (ch === " " || ch === "\t") {
          extended = i;
          break;
        }
      }
      return extended;
    }
  }

  return firstWs;
}

// RN's built-in URL has read-only credential and fragment properties, and
// WeChat Mini Program runtimes do not expose global URL at all. Always collapse
// extra scheme slashes and strip query, fragment, and authority credentials
// before optional URL canonicalization; if credentials still cannot be safely
// stripped, fall back to a redacted placeholder.
function sanitizeURL(raw: string): string {
  const normalizedScheme = raw.trim().replace(/^(https?:)[/\\]+/i, "$1//");
  const withoutQuery = normalizedScheme.split(/[?#]/, 1)[0] ?? "";
  const clean = withoutQuery.replace(/^(https?:\/\/)[^/\\]*@/i, "$1");

  const afterScheme = clean.replace(/^https?:\/\//i, "");
  const authority = afterScheme.split(/[/\\]/, 1)[0] ?? "";
  if (authority.includes("@")) {
    return "[REDACTED_URL]";
  }

  if (typeof URL === "function") {
    try {
      const parsed = new URL(clean);
      if (parsed.username || parsed.password) {
        return "[REDACTED_URL]";
      }
      return parsed.toString().slice(0, 2048);
    } catch {
      // Fall through to the URL-less sanitized string below.
    }
  }
  const normalized = /^https?:\/\/[^/\\]+$/i.test(clean) ? `${clean}/` : clean;
  return normalized.slice(0, 2048);
}
