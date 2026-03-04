import * as mgrs from "mgrs";
import * as utm from "utm";

export type LatLon = { lat: number; lon: number };

export function latLonToMgrs(lat: number, lon: number, precision: 1|2|3|4|5 = 5): string {
  return mgrs.forward([lon, lat], precision);
}

export function mgrsToLatLon(mgrsString: string): LatLon {
  const [lon, lat] = mgrs.toPoint(mgrsString.trim());
  return { lat, lon };
}

export function latLonToUtm(lat: number, lon: number) {
  return utm.fromLatLon(lat, lon);
}

export function utmToLatLon(zoneNum: number, zoneLetter: string, easting: number, northing: number): LatLon {
  const { latitude, longitude } = utm.toLatLon(easting, northing, zoneNum, zoneLetter);
  return { lat: latitude, lon: longitude };
}

export function parseLatLon(input: string): LatLon {
  const parts = input.split(",").map(s => s.trim());
  if (parts.length !== 2) throw new Error("Lat/Lon must be 'lat, lon'");
  const lat = Number(parts[0]);
  const lon = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error("Lat/Lon must be numbers");
  return { lat, lon };
}

export function parseUtmLoose(input: string): { zoneNum: number; zoneLetter: string; easting: number; northing: number } {
  const s = input.trim().replace(/\s+/g, " ");
  const m = s.match(/^(\d{1,2})\s*([C-HJ-NP-X])\s+(.+)$/i);
  if (!m) throw new Error("UTM parse failed. Example: 38N 798224 45645");

  const zoneNum = Number(m[1]);
  const zoneLetter = m[2].toUpperCase();

  const rest = m[3].trim().split(" ");
  if (rest.length < 2) throw new Error("UTM needs easting and northing");

  const easting = Number(rest[0]);
  const northing = Number(rest[1]);
  if (!Number.isFinite(easting) || !Number.isFinite(northing)) throw new Error("UTM easting/northing must be numbers");

  return { zoneNum, zoneLetter, easting, northing };
}

export function parseAnyCoord(input: string): LatLon {
  const s = input.trim();

  try {
    const [lon, lat] = mgrs.toPoint(s);
    if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon };
  } catch {}

  try {
    const u = parseUtmLoose(s);
    return utmToLatLon(u.zoneNum, u.zoneLetter, u.easting, u.northing);
  } catch {}

  return parseLatLon(s);
}