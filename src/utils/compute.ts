import * as turf from "@turf/turf";
import {
  Units,
  destinationFrom,
  distanceBetween,
  bearingBetween,
  normalize360,
  greatCircleLine,
} from "./geo";

export function formatEta(hours: number) {
  if (!Number.isFinite(hours)) return "—";
  const totalMinutes = Math.max(0, Math.round(hours * 60));
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function computeTrackAndRoute(params: {
  refA: turf.helpers.Feature<turf.helpers.Point>;
  bearingDeg: number;
  range: number;
  altitudeFt: number;
  speed: number;
  headingDeg: number;
  units: Units;
  horizonMinutes: number;
}) {
  const {
    refA, bearingDeg, range, altitudeFt, speed, headingDeg, units, horizonMinutes
  } = params;

  const trackPoint = destinationFrom(refA, Math.max(0, range), bearingDeg, units);

  const horizonHours = Math.max(0, horizonMinutes) / 60;
  const distanceHorizon = Math.max(0, speed) * horizonHours;

  const safeHeading = normalize360(headingDeg);
  const endPoint = destinationFrom(trackPoint, distanceHorizon, safeHeading, units);
  const routeLine = greatCircleLine(trackPoint, endPoint);

  return { trackPoint, endPoint, routeLine, altitudeFt };
}

export function computeBearingRangeFromRef(params: {
  refA: turf.helpers.Feature<turf.helpers.Point>;
  pt: turf.helpers.Feature<turf.helpers.Point>;
  units: Units;
}) {
  const { refA, pt, units } = params;
  return {
    bearingDeg: normalize360(turf.bearing(refA, pt)),
    range: turf.distance(refA, pt, { units }),
  };
}

export function computeToRefB(params: {
  trackPoint: turf.helpers.Feature<turf.helpers.Point>;
  refB: turf.helpers.Feature<turf.helpers.Point>;
  speed: number;
  units: Units;
  headingDeg: number;
}) {
  const { trackPoint, refB, speed, units, headingDeg } = params;
  const dist = distanceBetween(trackPoint, refB, units);
  const brgToB = bearingBetween(trackPoint, refB);
  const etaHours = speed > 0 ? dist / speed : Infinity;
  const headingError = Math.min(
    Math.abs(normalize360(headingDeg) - brgToB),
    360 - Math.abs(normalize360(headingDeg) - brgToB)
  );

  return { distanceToB: dist, bearingToB: brgToB, etaHours, headingError };
}

export function positionAlongRouteAtMinutes(params: {
  routeLine: turf.helpers.Feature<turf.helpers.LineString>;
  speed: number;
  minutes: number;
  units: Units;
}) {
  const { routeLine, speed, minutes, units } = params;
  const hours = Math.max(0, minutes) / 60;
  const dist = Math.max(0, speed) * hours;
  const len = turf.length(routeLine, { units });
  const dClamped = Math.min(dist, len);
  return turf.along(routeLine, dClamped, { units });
}