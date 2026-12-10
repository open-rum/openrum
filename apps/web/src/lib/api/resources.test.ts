import { describe, expect, it } from "vitest";
import {
  defaultResourceFilters,
  formatResourceDuration,
  resourceFailurePercent,
  resourceSamplingNote,
  serializeResourceFilters,
} from "./resources";

const now = new Date("2026-12-10T12:00:00Z");

describe("resource filters", () => {
  it("round-trip through the address bar and drop unknown values", () => {
    const search = new URLSearchParams({
      from: "2026-12-10T10:00:00Z",
      to: "2026-12-10T11:00:00Z",
      resourceType: "font",
      sort: "p95Duration",
      page: "3",
      onlyFailed: "true",
      search: " cdn ",
      url: "https://cdn.example.com/app.:hash.js",
      selectedType: "script",
    });
    const filters = defaultResourceFilters("project", search, now);
    expect(filters).toMatchObject({
      type: "font",
      sort: "p95Duration",
      page: 3,
      onlyFailed: true,
      search: "cdn",
      selectedType: "script",
    });
    const again = defaultResourceFilters("project", serializeResourceFilters(filters), now);
    expect(again).toEqual(filters);

    const invalid = defaultResourceFilters(
      "project",
      new URLSearchParams({ resourceType: "xhr", sort: "drop", page: "-2", selectedType: "fetch" }),
      now,
    );
    expect(invalid).toMatchObject({
      type: undefined,
      sort: "loads",
      page: 1,
      selectedType: undefined,
    });
  });

  it("keeps the default sort, the first page and an unset failure filter out of the URL", () => {
    const filters = defaultResourceFilters("project", new URLSearchParams(), now);
    const parameters = serializeResourceFilters(filters);
    expect([...parameters.keys()].sort()).toEqual(["from", "to"]);
  });
});

describe("resource figures", () => {
  it("reads the failure rate against estimated loads and has none without loads", () => {
    expect(resourceFailurePercent({ estimated: 200, failureRate: 0.02 })).toBe(2);
    expect(resourceFailurePercent({ estimated: 0, failureRate: 0 })).toBeNull();
  });

  it("describes the project's rate, or the SDK default for an older server", () => {
    expect(resourceSamplingNote(0.25)).toContain("25%");
    expect(resourceSamplingNote(undefined)).toContain("10%");
    expect(resourceSamplingNote(0.1)).toContain("100% 上报");
  });

  it("formats long durations in seconds", () => {
    expect(formatResourceDuration(null)).toBe("—");
    expect(formatResourceDuration(320.4)).toBe("320 ms");
    expect(formatResourceDuration(2400)).toBe("2.40 s");
  });
});
