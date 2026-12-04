export type CodeTokenKind = "plain" | "comment" | "string" | "keyword" | "number" | "type";

export type CodeToken = {
  kind: CodeTokenKind;
  text: string;
};

const KEYWORDS = new Set([
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "of",
  "private",
  "protected",
  "public",
  "readonly",
  "return",
  "static",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "yield",
]);

const TOKEN_PATTERN =
  /\/\/.*$|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:_\d+)*(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b/g;

/**
 * Lightweight, zero-dependency JS/TS line tokenizer for Source Map code previews.
 * Colours stay theme-driven via CSS classes rather than shipping a full grammar bundle.
 */
export function tokenizeCodeLine(line: string): CodeToken[] {
  if (!line) return [{ kind: "plain", text: " " }];
  const tokens: CodeToken[] = [];
  let cursor = 0;

  for (const match of line.matchAll(TOKEN_PATTERN)) {
    const start = match.index ?? 0;
    const text = match[0];
    if (start > cursor) {
      tokens.push({ kind: "plain", text: line.slice(cursor, start) });
    }
    let kind: CodeTokenKind = "plain";
    if (text.startsWith("//") || text.startsWith("/*")) {
      kind = "comment";
    } else if (text.startsWith('"') || text.startsWith("'") || text.startsWith("`")) {
      kind = "string";
    } else if (/^\d/.test(text)) {
      kind = "number";
    } else if (KEYWORDS.has(text)) {
      kind = "keyword";
    } else if (/^[A-Z][A-Za-z0-9_]*$/.test(text)) {
      kind = "type";
    }
    tokens.push({ kind, text });
    cursor = start + text.length;
  }

  if (cursor < line.length) {
    tokens.push({ kind: "plain", text: line.slice(cursor) });
  }
  return tokens;
}
