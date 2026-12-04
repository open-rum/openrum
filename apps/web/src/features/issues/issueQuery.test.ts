import { describe, expect, it } from "vitest";
import {
  activeDimensionInQuery,
  readStatusFromQuery,
  toggleDimensionInQuery,
  withStatusInQuery,
} from "./issueQuery";

describe("issueQuery status tabs", () => {
  it("reads simple status filters and defaults empty query to all", () => {
    expect(readStatusFromQuery(undefined)).toBe("all");
    expect(readStatusFromQuery("")).toBe("all");
    expect(readStatusFromQuery("is:unresolved")).toBe("unresolved");
    expect(readStatusFromQuery("is:regressed AND browser:Chrome")).toBe("regressed");
    expect(readStatusFromQuery("route:/checkout is:resolved")).toBe("resolved");
    expect(readStatusFromQuery("is:ignored")).toBe("ignored");
  });

  it("returns undefined for compound or negated status expressions", () => {
    expect(readStatusFromQuery("is:unresolved OR is:resolved")).toBeUndefined();
    expect(readStatusFromQuery("!is:resolved")).toBeUndefined();
    expect(readStatusFromQuery("is:unresolved AND is:ignored")).toBeUndefined();
  });

  it("replaces or removes status while preserving unrelated search terms", () => {
    expect(withStatusInQuery("is:unresolved", "resolved")).toBe("is:resolved");
    expect(withStatusInQuery("is:unresolved AND browser:Chrome", "regressed")).toBe(
      "is:regressed AND browser:Chrome",
    );
    expect(withStatusInQuery("is:unresolved AND browser:Chrome", "all")).toBe("browser:Chrome");
    expect(withStatusInQuery("browser:Chrome", "unresolved")).toBe(
      "is:unresolved AND browser:Chrome",
    );
    expect(withStatusInQuery("is:new AND is:unresolved", "all")).toBe("is:new");
    expect(withStatusInQuery("is:unresolved", "all")).toBe("");
  });
});

describe("issueQuery overview dimension drill-down", () => {
  it("detects active dimension values including quoted values", () => {
    expect(activeDimensionInQuery("is:unresolved AND error.type:TypeError", "error.type")).toBe(
      "TypeError",
    );
    expect(activeDimensionInQuery('route:"/checkout/pay"', "route")).toBe("/checkout/pay");
    expect(activeDimensionInQuery("!country:CN", "country")).toBeUndefined();
    expect(activeDimensionInQuery("is:unresolved", "route")).toBeUndefined();
  });

  it("toggles dimension filters on, off, and swaps to another value", () => {
    const added = toggleDimensionInQuery("is:unresolved", "error.type", "TypeError");
    expect(added).toBe("is:unresolved AND error.type:TypeError");

    const swapped = toggleDimensionInQuery(added, "error.type", "ChunkLoadError");
    expect(swapped).toBe("is:unresolved AND error.type:ChunkLoadError");

    const removed = toggleDimensionInQuery(swapped, "error.type", "ChunkLoadError");
    expect(removed).toBe("is:unresolved");

    const quoted = toggleDimensionInQuery("is:unresolved", "route", "/checkout/step 2");
    expect(quoted).toBe('is:unresolved AND route:"/checkout/step 2"');
    expect(activeDimensionInQuery(quoted, "route")).toBe("/checkout/step 2");
    expect(toggleDimensionInQuery(quoted, "route", "/checkout/step 2")).toBe("is:unresolved");
  });
});
