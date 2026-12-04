import { describe, expect, it } from "vitest";
import { tokenizeCodeLine } from "./highlightCode";

describe("tokenizeCodeLine", () => {
  it("preserves exact original source text when rejoined", () => {
    const samples = [
      "export async function submitOrder(items: OrderItem[]): Promise<Response> {",
      "  const total = items.reduce((sum, item) => sum + item.price * 1.08, 0); // tax included",
      '  if (!items.length) throw new TypeError("Cannot submit \\"empty\\" cart");',
      "  return fetch(`/api/v1/orders/${orderId}`, { method: 'POST' });",
    ];
    for (const line of samples) {
      const rebuilt = tokenizeCodeLine(line)
        .map((token) => token.text)
        .join("");
      expect(rebuilt).toBe(line);
    }
  });

  it("classifies keywords, strings, numbers, types, and line comments", () => {
    const tokens = tokenizeCodeLine(
      'const order: OrderItem = { count: 42 }; // max "ignored" keyword return',
    );
    expect(tokens.some((token) => token.kind === "keyword" && token.text === "const")).toBe(true);
    expect(tokens.some((token) => token.kind === "type" && token.text === "OrderItem")).toBe(true);
    expect(tokens.some((token) => token.kind === "number" && token.text === "42")).toBe(true);
    expect(
      tokens.some(
        (token) => token.kind === "comment" && token.text === '// max "ignored" keyword return',
      ),
    ).toBe(true);
    // Keywords inside comments must stay comment tokens, not leak as keywords.
    expect(tokens.some((token) => token.kind === "keyword" && token.text === "return")).toBe(false);
  });

  it("handles escaped quotes inside strings", () => {
    const tokens = tokenizeCodeLine('const msg = "can\'t read \\"x\\"";');
    expect(tokens.find((token) => token.kind === "string")?.text).toBe('"can\'t read \\"x\\""');
  });
});
