import { describe, expect, it } from "vitest";
import {
  defaultResourceFilters,
  formatResourceDuration,
  RESOURCE_MAX_PAGE,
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
    expect(defaultResourceFilters("project", new URLSearchParams({ page: "999" }), now).page).toBe(
      RESOURCE_MAX_PAGE,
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
  it("reads an unknown failure rate as null", () => {
    expect(resourceFailurePercent({ failureRate: 0.02 })).toBe(2);
    expect(resourceFailurePercent({ failureRate: null })).toBeNull();
  });

  it("describes the effective rate when the event rate caps the configured one", () => {
    const base = { eventSampleRate: 1, errorSampleRate: 1 };
    expect(resourceSamplingNote({ ...base, resourceSampleRate: 0.25 })).toContain("按 25% 采样");
    expect(resourceSamplingNote(base)).toContain("按 10% 采样");
    const capped = resourceSamplingNote({
      ...base,
      resourceSampleRate: 0.3,
      eventSampleRate: 0.05,
    });
    expect(capped).toContain("实际按 5% 采样");
    expect(capped).toContain("配置为 30%");
    expect(resourceSamplingNote({ ...base, errorSampleRate: 0.5 })).toContain("错误采样率 50%");
  });

  it("formats long durations in seconds", () => {
    expect(formatResourceDuration(null)).toBe("—");
    expect(formatResourceDuration(320.4)).toBe("320 ms");
    expect(formatResourceDuration(2400)).toBe("2.40 s");
  });
});
