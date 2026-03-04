import { Units } from "./geo";

function kmToUnits(km: number, units: Units) {
  if (units === "kilometers") return km;
  if (units === "miles") return km * 0.621371;
  return km * 0.539957; // nautical miles
}

function ftToMeters(ft: number) {
  return ft * 0.3048;
}

/**
 * Simple radar/target line-of-sight horizon approximation.
 * d_km ≈ 3.57 * (sqrt(h_radar_m) + sqrt(h_target_m))
 * (standard radio horizon approximation)
 */
export function horizonRange(params: {
  radarHeightFt: number;
  targetAltFt: number;
  units: Units;
}) {
  const hr = Math.max(0, ftToMeters(params.radarHeightFt));
  const ht = Math.max(0, ftToMeters(params.targetAltFt));
  const dKm = 3.57 * (Math.sqrt(hr) + Math.sqrt(ht));
  return kmToUnits(dKm, params.units);
}