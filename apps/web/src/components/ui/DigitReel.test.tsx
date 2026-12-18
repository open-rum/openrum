// @vitest-environment jsdom
import { StrictMode } from "react";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DigitReel } from "./DigitReel";
import { parseReelTokens } from "./digitReelTokens";

describe("parseReelTokens", () => {
  it("keys integer digits by place value so widening preserves existing digit slots", () => {
    const before = parseReelTokens("99");
    const after = parseReelTokens("100");
    expect(before.map((t) => t[0])).toEqual(["i0", "i1"]);
    expect(after.map((t) => t[0])).toEqual(["i0", "i1", "i2"]);
    // Higher place values sort further left (more negative order).
    expect(after[2][2]).toBeLessThan(after[1][2]);
    expect(after[1][2]).toBeLessThan(after[0][2]);
  });

  it("handles thousands separators and decimals with stable ordering", () => {
    const tokens = parseReelTokens("1,234.5");
    const sorted = [...tokens].sort((a, b) => a[2] - b[2]).map((t) => t[1]);
    expect(sorted.join("")).toBe("1,234.5");
  });

  it("preserves multi-character currency prefixes such as US$ alongside rolling digits", () => {
    const tokens = parseReelTokens("US$1,420");
    const keys = new Set(tokens.map((t) => t[0]));
    expect(keys.size).toBe(tokens.length);
    const sorted = [...tokens].sort((a, b) => a[2] - b[2]).map((t) => t[1]);
    expect(sorted.join("")).toBe("US$1,420");
  });
});

describe("DigitReel", () => {
  it("does not duplicate prefix or digit slots under React StrictMode double mount", () => {
    const { container } = render(
      <StrictMode>
        <DigitReel value="US$1,420" />
      </StrictMode>,
    );
    const slots = container.querySelectorAll(".digit-reel-slot");
    expect(slots).toHaveLength(8); // U, S, $, 1, ,, 4, 2, 0
  });
});
