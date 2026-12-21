import { geoArea, geoCircle, geoMercator, geoPath, type GeoProjection } from "d3-geo";
import type { ZoomTransform } from "d3-zoom";
import type { Feature, FeatureCollection, Geometry, MultiLineString, Polygon } from "geojson";
import { feature, mesh } from "topojson-client";
import countries110mUrl from "world-atlas/countries-110m.json?url";
import countries50mUrl from "world-atlas/countries-50m.json?url";
import {
  LATITUDE_LIMIT,
  MARKER_HIT_RADIUS,
  MARKER_MAX_RADIUS,
  MARKER_MIN_RADIUS,
  MARKER_SQRT_SCALE,
} from "./mapConstants";

export type WorldBox = [[number, number], [number, number]];

export interface BoundedPath {
  path: Path2D;
  bounds: WorldBox;
}

export interface WorldShapes {
  coarseLand: FeatureCollection<Geometry>;
  coarseCountries: Feature<Geometry>[];
  coarseBorders: MultiLineString;
  fineCountries: Feature<Geometry>[];
  fineBorders: MultiLineString;
}

export interface CountryLabel {
  name: string;
  x: number;
  y: number;
  /** Projected area in square pixels at zoom 1. */
  area: number;
}

export interface MapGeometry {
  projection: GeoProjection;
  worldLeft: number;
  worldWidth: number;
  panBounds: WorldBox;
  coarseLand: Path2D;
  coarseBorders: Path2D;
  fineCountries: BoundedPath[];
  fineBorders: Path2D;
  labels: CountryLabel[];
}

export interface NightOverlay {
  hemisphere: Path2D;
  deepCore: Path2D;
}

export interface ProjectedMarker {
  id: string;
  x: number;
  y: number;
  radius: number;
  pulses: boolean;
  hasError: boolean;
}

type TopoTopology = Parameters<typeof feature>[0];
type TopoObject = Parameters<typeof feature>[1];
type WorldTopology = TopoTopology & {
  objects: {
    countries: TopoObject;
    land: TopoObject;
  };
};

let cachedShapesPromise: Promise<WorldShapes> | null = null;

async function fetchTopology(url: string): Promise<WorldTopology> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load world map geometry (${response.status})`);
  }
  return (await response.json()) as WorldTopology;
}

export function loadWorldShapes(): Promise<WorldShapes> {
  if (!cachedShapesPromise) {
    cachedShapesPromise = Promise.all([
      fetchTopology(countries110mUrl),
      fetchTopology(countries50mUrl),
    ])
      .then(([coarse, fine]) => {
        const coarseCountriesCollection = feature(
          coarse,
          coarse.objects.countries,
        ) as unknown as FeatureCollection<Geometry>;
        const inhabitedCoarse = coarseCountriesCollection.features.filter(
          (f) => f.properties?.name !== "Antarctica",
        );
        const coarseLand: FeatureCollection<Geometry> = {
          type: "FeatureCollection",
          features: inhabitedCoarse,
        };
        const coarseBorders = mesh(
          coarse,
          coarse.objects.countries as Parameters<typeof mesh>[1],
          (a, b) => a !== b,
        );
        const fineCollection = feature(
          fine,
          fine.objects.countries,
        ) as unknown as FeatureCollection<Geometry>;
        const inhabitedFine = fineCollection.features.filter(
          (f) => f.properties?.name !== "Antarctica",
        );
        const fineBorders = mesh(
          fine,
          fine.objects.countries as Parameters<typeof mesh>[1],
          (a, b) => a !== b,
        );

        return {
          coarseLand,
          coarseCountries: inhabitedCoarse,
          coarseBorders,
          fineCountries: inhabitedFine,
          fineBorders,
        };
      })
      .catch((err) => {
        cachedShapesPromise = null;
        throw err;
      });
  }
  return cachedShapesPromise;
}

/**
 * Fits the full 360° inhabited world (lon -180°..+180°, lat +75°..-56°) inside
 * the viewport at zoom 1 so all continents are visible without clipping on
 * both wide and narrow screens.
 */
export function createMapProjection(width: number, height: number): GeoProjection {
  const safeW = Math.max(width, 320);
  const safeH = Math.max(height, 240);
  // Mercator y-span from +75° (~1.98) to -56° (~1.18) is ~3.16 radians.
  const scaleW = (safeW * 0.94) / (2 * Math.PI);
  const scaleH = (safeH * 0.9) / 3.16;
  const scale = Math.min(scaleW, scaleH);
  return geoMercator()
    .scale(scale)
    .translate([safeW / 2, safeH * 0.61]);
}

export function createMapGeometry(shapes: WorldShapes, width: number, height: number): MapGeometry {
  const projection = createMapProjection(width, height);
  const pathGen = geoPath(projection);

  const leftEdge = projection([-180, 0]) ?? [0, height / 2];
  const rightEdge = projection([180, 0]) ?? [width, height / 2];
  const topEdge = projection([0, LATITUDE_LIMIT]) ?? [width / 2, 0];
  const bottomEdge = projection([0, -68]) ?? [width / 2, height];

  const worldLeft = leftEdge[0];
  const worldWidth = Math.max(rightEdge[0] - leftEdge[0], 1);
  const panLeft = Math.min(0, worldLeft);
  const panRight = Math.max(width, worldLeft + worldWidth);
  const panTop = Math.min(0, topEdge[1]);
  const panBottom = Math.max(height, bottomEdge[1]);
  const panBounds: WorldBox = [
    [panLeft, panTop],
    [panRight, panBottom],
  ];

  const coarseLand = new Path2D(pathGen(shapes.coarseLand) ?? "");
  const coarseBorders = new Path2D(pathGen(shapes.coarseBorders) ?? "");
  const fineBorders = new Path2D(pathGen(shapes.fineBorders) ?? "");

  const fineCountries: BoundedPath[] = [];
  for (const country of shapes.fineCountries) {
    const d = pathGen(country);
    if (!d) continue;
    const bounds = pathGen.bounds(country);
    if (
      !Number.isFinite(bounds[0][0]) ||
      !Number.isFinite(bounds[0][1]) ||
      !Number.isFinite(bounds[1][0]) ||
      !Number.isFinite(bounds[1][1])
    ) {
      continue;
    }
    fineCountries.push({ path: new Path2D(d), bounds });
  }

  const labels = buildCountryLabels(shapes.coarseCountries, pathGen);

  return {
    projection,
    worldLeft,
    worldWidth,
    panBounds,
    coarseLand,
    coarseBorders,
    fineCountries,
    fineBorders,
    labels,
  };
}

/**
 * Picks the largest polygon ring of each country (so multi-polygon states like
 * USA, France, or Russia place their label on the mainland rather than midway to
 * an overseas island) and records its zoom-1 centroid & projected area.
 */
function buildCountryLabels(
  countries: Feature<Geometry>[],
  pathGen: ReturnType<typeof geoPath>,
): CountryLabel[] {
  const out: CountryLabel[] = [];
  for (const country of countries) {
    const rawName =
      country.properties && typeof country.properties.name === "string"
        ? country.properties.name.trim()
        : "";
    if (!rawName || rawName === "Antarctica") continue;

    let target: Feature<Geometry> = country;
    if (country.geometry?.type === "MultiPolygon") {
      let largestArea = -1;
      let largestCoords = country.geometry.coordinates[0];
      for (const coords of country.geometry.coordinates) {
        const poly: Polygon = { type: "Polygon", coordinates: coords };
        const sphericalArea = geoArea(poly);
        if (sphericalArea > largestArea) {
          largestArea = sphericalArea;
          largestCoords = coords;
        }
      }
      if (largestCoords) {
        target = {
          type: "Feature",
          properties: country.properties,
          geometry: { type: "Polygon", coordinates: largestCoords },
        };
      }
    }

    const area = pathGen.area(target);
    if (!Number.isFinite(area) || area < 12) continue;
    const centroid = pathGen.centroid(target);
    if (!Number.isFinite(centroid[0]) || !Number.isFinite(centroid[1])) continue;

    out.push({
      name: formatShortCountryLabel(rawName).toUpperCase(),
      x: centroid[0],
      y: centroid[1],
      area,
    });
  }
  out.sort((a, b) => b.area - a.area);
  return out;
}

const SHORT_LABEL_OVERRIDES: Record<string, string> = {
  "United States of America": "United States",
  "Dem. Rep. Congo": "DR Congo",
  "Central African Rep.": "Central Africa",
  "Dominican Rep.": "Dominican Rep.",
  "Bosnia and Herz.": "Bosnia",
  "United Arab Emirates": "UAE",
};

function formatShortCountryLabel(name: string): string {
  return SHORT_LABEL_OVERRIDES[name] ?? name;
}

/**
 * Computes the approximate subsolar point [longitude, latitude] in degrees for a UTC date.
 * Accurate to within ~0.5°, plenty for smooth twilight/night shading on a world map.
 */
export function getSubsolarPoint(date: Date): [number, number] {
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 1);
  const dayOfYear = (date.getTime() - startOfYear) / 86_400_000;
  const gamma = ((2 * Math.PI) / 365.2422) * (dayOfYear - 1);

  // Spencer solar declination approximation (radians -> degrees).
  const declinationRad =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);
  const sunLat = (declinationRad * 180) / Math.PI;

  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  // Solar noon is at 12:00 UTC along 0° longitude; Earth rotates 15° west per hour.
  let sunLon = (12 - utcHours) * 15;
  if (sunLon > 180) sunLon -= 360;
  if (sunLon < -180) sunLon += 360;

  return [sunLon, sunLat];
}

/**
 * Builds an atmospheric day/night overlay:
 * - `hemisphere`: 88° night cap (blurred softly on GPU for band-free twilight)
 * - `deepCore`: 74° deeper astronomical night core
 * - `terminator`: 90° sunset/sunrise horizon line rendered with subtle amber atmospheric scatter
 */
export function createNightOverlay(projection: GeoProjection, date: Date): NightOverlay {
  const subsolar = getSubsolarPoint(date);
  const [sunLon, sunLat] = subsolar;
  const antipodeLon = sunLon >= 0 ? sunLon - 180 : sunLon + 180;
  const antipodeLat = -sunLat;

  const pathGen = geoPath(projection);
  const circle = geoCircle().center([antipodeLon, antipodeLat]).precision(1.5);

  const hemiStr = pathGen(circle.radius(88)()) ?? "";
  const coreStr = pathGen(circle.radius(74)()) ?? "";

  return {
    hemisphere: new Path2D(hemiStr),
    deepCore: new Path2D(coreStr),
  };
}

export function markerRadiusForSessions(sessions: number): number {
  const raw = MARKER_MIN_RADIUS + Math.sqrt(Math.max(sessions, 1)) * MARKER_SQRT_SCALE;
  return Math.min(MARKER_MAX_RADIUS, Math.max(MARKER_MIN_RADIUS, raw));
}

export function visibleCopyOffsets(
  worldLeft: number,
  worldWidth: number,
  leftX: number,
  rightX: number,
): number[] {
  const first = Math.floor((leftX - worldLeft) / worldWidth);
  const last = Math.floor((rightX - worldLeft) / worldWidth);
  const offsets: number[] = [];
  for (let copy = first; copy <= last; copy++) {
    offsets.push(copy * worldWidth);
  }
  return offsets;
}

export function findMarkerAtScreenPoint<T extends ProjectedMarker>(
  markers: T[],
  transform: ZoomTransform,
  copyOffsets: number[],
  screenX: number,
  screenY: number,
): { marker: T; screenX: number; screenY: number } | null {
  let best: { marker: T; screenX: number; screenY: number; distSq: number } | null = null;
  for (const offset of copyOffsets) {
    for (const marker of markers) {
      const x = transform.applyX(marker.x + offset);
      const y = transform.applyY(marker.y);
      const dx = screenX - x;
      const dy = screenY - y;
      const distSq = dx * dx + dy * dy;
      const hitRadius = Math.max(MARKER_HIT_RADIUS, marker.radius + 5);
      if (distSq <= hitRadius * hitRadius && (!best || distSq < best.distSq)) {
        best = { marker, screenX: x, screenY: y, distSq };
      }
    }
  }
  return best ? { marker: best.marker, screenX: best.screenX, screenY: best.screenY } : null;
}
