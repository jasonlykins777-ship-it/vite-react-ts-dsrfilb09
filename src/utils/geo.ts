import * as turf from "@turf/turf";

export type Units = "kilometers" | "miles" | "nauticalmiles";

export function normalize360(deg: number) {
  return ((deg % 360) + 360) % 360;
}

export function toPoint(lon: number, lat: number) {
  return turf.point([lon, lat]);
}

export function destinationFrom(
  start: turf.helpers.Feature<turf.helpers.Point>,
  distance: number,
  bearingDeg: number,
  units: Units
) {
  return turf.destination(start, distance, bearingDeg, { units });
}

export function distanceBetween(
  a: turf.helpers.Feature<turf.helpers.Point>,
  b: turf.helpers.Feature<turf.helpers.Point>,
  units: Units
) {
  return turf.distance(a, b, { units });
}

export function bearingBetween(
  a: turf.helpers.Feature<turf.helpers.Point>,
  b: turf.helpers.Feature<turf.helpers.Point>
) {
  return normalize360(turf.bearing(a, b));
}

export function greatCircleLine(
  start: turf.helpers.Feature<turf.helpers.Point>,
  end: turf.helpers.Feature<turf.helpers.Point>
) {
  return turf.greatCircle(start, end, { npoints: 128 });
}

export function buildRadarFanPolygon(params: {
  site: turf.helpers.Feature<turf.helpers.Point>;
  centerAzDeg: number;
  halfAngleDeg: number;
  minRange: number;
  maxRange: number;
  units: Units;
  steps?: number;
}) {
  const { site, centerAzDeg, halfAngleDeg, minRange, maxRange, units } = params;
  const steps = Math.max(8, Math.min(params.steps ?? 64, 256));

  const az0 = normalize360(centerAzDeg - halfAngleDeg);
  const az1 = normalize360(centerAzDeg + halfAngleDeg);

  const sweep = (() => {
    const raw = az1 - az0;
    return raw >= 0 ? raw : raw + 360;
  })();

  const outer: number[][] = [];
  const inner: number[][] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const az = normalize360(az0 + t * sweep);
    outer.push(turf.destination(site, maxRange, az, { units }).geometry.coordinates);
  }

  for (let i = steps; i >= 0; i--) {
    const t = i / steps;
    const az = normalize360(az0 + t * sweep);
    inner.push(turf.destination(site, minRange, az, { units }).geometry.coordinates);
  }

  const ring = [...outer, ...inner];
  if (ring.length) ring.push(ring[0]);

  return turf.polygon([ring]);
}