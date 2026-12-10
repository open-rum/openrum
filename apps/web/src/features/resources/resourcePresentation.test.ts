import { describe, expect, it } from "vitest";
import {
  defaultResourceFilters,
  effectiveResourceSampleRate,
  initialSampleKind,
  resourceURLParts,
  serializeResourceFilters,
  type ResourceCountry,
  type ResourceSample,
} from "@/lib/api/resources";
import { resourceTitle } from "@/features/sessions/resourceEvent";
import { usageEventTypeLabel } from "@/features/usage/organizationUsage";
import { countryMetricValue, countryRankingData } from "./countryData";
import { sampleFigures } from "./sampleFigures";

const stats = {
  loads: 10,
  estimated: 100,
  failures: 2,
  failureRate: 0.02,
  cacheHits: 1,
  sizedLoads: 5,
  cacheHitRate: 0.2,
  p50: 40,
  p75: 60,
  p95: 120,
  transferBytes: 5000,
  avgTransferBytes: 1000,
  sufficient: false,
};

describe("resource filters with a country and a drawer tab", () => {
  it("round-trips a country and the drawer's tab, and drops invalid values", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    const filters = defaultResourceFilters(
      "p",
      new URLSearchParams({
        country: "jp",
        url: "https://cdn.example/a.js",
        selectedType: "script",
        sample: "slow",
      }),
      now,
    );
    expect(filters.country).toBe("JP");
    expect(filters.sample).toBe("slow");
    const again = serializeResourceFilters(filters);
    expect(again.get("country")).toBe("JP");
    expect(again.get("sample")).toBe("slow");
    // The tab belongs to an open drawer only.
    expect(serializeResourceFilters({ ...filters, url: undefined }).has("sample")).toBe(false);
    const invalid = defaultResourceFilters(
      "p",
      new URLSearchParams({ country: "USA", sample: "all" }),
      now,
    );
    expect(invalid.country).toBeUndefined();
    expect(invalid.sample).toBeUndefined();
  });

  it("opens the drawer on failures only when there are some", () => {
    expect(initialSampleKind("slow", { failures: 3 })).toBe("slow");
    expect(initialSampleKind(undefined, { failures: 3 })).toBe("failed");
    expect(initialSampleKind(undefined, { failures: 0 })).toBe("slow");
    expect(initialSampleKind(undefined, undefined)).toBe("recent");
  });
});

describe("resource presentation", () => {
  it("splits a URL into file name, path and host", () => {
    expect(resourceURLParts("https://cdn.example.com/assets/js/app.:hash.js")).toEqual({
      name: "app.:hash.js",
      path: "/assets/js/",
      host: "cdn.example.com",
    });
    expect(resourceURLParts("not a url").name).toBe("not a url");
  });

  it("caps the resource rate by the event rate", () => {
    expect(effectiveResourceSampleRate({ resourceSampleRate: 0.5, eventSampleRate: 0.2 })).toBe(
      0.2,
    );
    expect(effectiveResourceSampleRate({ eventSampleRate: 1 })).toBe(0.1);
  });

  it("ranks countries by loads with shares, and leaves rates unshared and unknown rates empty", () => {
    const countries: ResourceCountry[] = [
      { country: "US", ...stats },
      { country: "DE", ...stats, estimated: 50, failureRate: null, p95: null },
    ];
    const loads = countryRankingData(countries, "loads");
    expect(loads.distribution?.shareable).toBe(true);
    expect(loads.rows.map((row) => [row.key, row.value])).toEqual([
      ["US", 100],
      ["DE", 50],
    ]);
    expect(countryRankingData(countries, "failureRate").distribution?.shareable).toBe(false);
    expect(countryMetricValue(countries[1]!, "failureRate")).toBeNull();
    expect(countryMetricValue(countries[0]!, "failureRate")).toBe(2);
  });

  it("never shows 0 B or 0 ms for an opaque or failed load", () => {
    const base: ResourceSample = {
      eventId: "e",
      timestamp: "2026-12-10T00:00:00Z",
      type: "image",
      url: "https://img.example/a.png",
      host: "img.example",
      status: 200,
      success: true,
      cacheHit: false,
      durationMs: 120,
      transferSize: 2048,
      encodedBodySize: 2000,
      pageUrl: "https://shop.example/",
      sessionId: "s",
    };
    expect(sampleFigures(base)).toMatchObject({ duration: "120 ms", transfer: "2.0 KB" });
    const opaque = sampleFigures({ ...base, transferSize: 0, encodedBodySize: 0 });
    expect(opaque.transfer).toBe("—");
    expect(opaque.transferTitle).toContain("Timing-Allow-Origin");
    const failed = sampleFigures({
      ...base,
      success: false,
      durationMs: 0,
      transferSize: 0,
      status: 0,
    });
    expect(failed).toMatchObject({ duration: "—", transfer: "—" });
    expect(sampleFigures({ ...base, transferSize: 0, cacheHit: true }).transfer).toBe("缓存");
  });

  it("names a resource event by type and file, and labels resource usage", () => {
    expect(
      resourceTitle({
        resourceType: "script",
        resourceUrl: "https://cdn.example/app.:hash.js",
        title: "",
      }),
    ).toBe("JS · app.:hash.js");
    expect(usageEventTypeLabel("resource")).toBe("静态资源");
  });
});
