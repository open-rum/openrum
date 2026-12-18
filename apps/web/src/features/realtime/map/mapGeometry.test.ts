import { zoomIdentity } from "d3-zoom";
import { describe, expect, it } from "vitest";
import {
  createMapProjection,
  findMarkerAtScreenPoint,
  getSubsolarPoint,
  markerRadiusForSessions,
  visibleCopyOffsets,
} from "./mapGeometry";

describe("mapGeometry", () => {
  it("fits all inhabited continents within the viewport at zoom 1 on wide and narrow screens", () => {
    const extremes: [number, number][] = [
      [-165, 62], // Alaska
      [174, -41], // New Zealand
      [-42, 72], // Greenland
      [-68, -54], // Patagonia
    ];
    for (const [w, h] of [
      [1440, 720],
      [900, 800],
      [1600, 620],
    ]) {
      const proj = createMapProjection(w, h);
      for (const coord of extremes) {
        const pt = proj(coord);
        expect(pt).not.toBeNull();
        expect(pt![0]).toBeGreaterThanOrEqual(0);
        expect(pt![0]).toBeLessThanOrEqual(w);
        expect(pt![1]).toBeGreaterThanOrEqual(0);
        expect(pt![1]).toBeLessThanOrEqual(h);
      }
    }
  });
  it("places the subsolar point near the prime meridian at 12:00 UTC and northern summer near June 21", () => {
    const [lon, lat] = getSubsolarPoint(new Date(Date.UTC(2026, 5, 21, 12, 0, 0)));
    expect(Math.abs(lon)).toBeLessThan(2);
    expect(lat).toBeGreaterThan(22);
    expect(lat).toBeLessThan(24.5);
  });

  it("bounds marker radii cleanly between min and max", () => {
    expect(markerRadiusForSessions(1)).toBeGreaterThanOrEqual(2.6);
    expect(markerRadiusForSessions(10_000)).toBe(6.2);
  });

  it("finds closest hit marker across wrapped world copies", () => {
    const hit = findMarkerAtScreenPoint(
      [
        { id: "shanghai", x: 100, y: 120, radius: 5, pulses: true, hasError: false },
        { id: "tokyo", x: 140, y: 120, radius: 5, pulses: true, hasError: false },
      ],
      zoomIdentity,
      [-500, 0, 500],
      603, // 100 + 500 wrapped copy + 3px offset
      121,
    );
    expect(hit?.marker.id).toBe("shanghai");
  });

  it("computes horizontal world copy offsets overlapping viewport", () => {
    expect(visibleCopyOffsets(0, 1000, -100, 1200)).toEqual([-1000, 0, 1000]);
  });
});
