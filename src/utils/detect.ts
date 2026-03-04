import * as turf from "@turf/turf";
import { Units } from "./geo";
import { formatEta } from "./compute";

export type DetectionSegment = {
  fanName: string;
  entryPoint: turf.helpers.Feature<turf.helpers.Point>;
  exitPoint: turf.helpers.Feature<turf.helpers.Point>;
  entryDist: number;
  exitDist: number;
  entryEtaHours: number;
  exitEtaHours: number;
  dwellHours: number;
};

function safeName(props: any, fallback: string) {
  const n = props?.name;
  return typeof n === "string" && n.trim() ? n.trim() : fallback;
}

export function computeFanDetections(params: {
  routeLine: turf.helpers.Feature<turf.helpers.LineString>;
  startPoint: turf.helpers.Feature<turf.helpers.Point>;
  endPoint: turf.helpers.Feature<turf.helpers.Point>;
  fans: turf.helpers.FeatureCollection<turf.helpers.Polygon>;
  speed: number;
  units: Units;
}) {
  const { routeLine, startPoint, endPoint, fans, speed, units } = params;
  const results: DetectionSegment[] = [];
  const speedSafe = Math.max(0.0001, speed);

  const routeLen = turf.length(routeLine, { units });

  for (let i = 0; i < fans.features.length; i++) {
    const fan = fans.features[i];
    const fanName = safeName(fan.properties, `Fan ${i + 1}`);

    const startInside = turf.booleanPointInPolygon(startPoint, fan);
    const endInside = turf.booleanPointInPolygon(endPoint, fan);

    const boundary = turf.polygonToLine(fan) as turf.helpers.Feature<
      turf.helpers.LineString | turf.helpers.MultiLineString
    >;

    const inter = turf.lineIntersect(routeLine, boundary);

    const hits: { pt: turf.helpers.Feature<turf.helpers.Point>; loc: number }[] = [];
    for (const f of inter.features) {
      const snapped = turf.nearestPointOnLine(routeLine, f, { units }) as any;
      const loc = Number(snapped?.properties?.location);
      if (Number.isFinite(loc)) hits.push({ pt: f, loc });
    }

    hits.sort((a, b) => a.loc - b.loc);
    const dedup: typeof hits = [];
    const eps = 1e-6;
    for (const h of hits) {
      if (!dedup.length || Math.abs(dedup[dedup.length - 1].loc - h.loc) > eps) dedup.push(h);
    }

    if (dedup.length === 0) {
      if (startInside || endInside) {
        const entryDist = 0;
        const exitDist = routeLen;
        const entryEtaHours = entryDist / speedSafe;
        const exitEtaHours = exitDist / speedSafe;

        results.push({
          fanName,
          entryPoint: startPoint,
          exitPoint: endPoint,
          entryDist,
          exitDist,
          entryEtaHours,
          exitEtaHours,
          dwellHours: exitEtaHours - entryEtaHours,
        });
      }
      continue;
    }

    let inside = startInside;
    let currentEntryDist: number | null = inside ? 0 : null;
    let currentEntryPt: turf.helpers.Feature<turf.helpers.Point> | null = inside ? startPoint : null;

    for (const h of dedup) {
      const crossDist = Math.min(Math.max(0, h.loc), routeLen);

      if (inside) {
        if (currentEntryDist !== null && currentEntryPt) {
          const entryDist = currentEntryDist;
          const exitDist = crossDist;
          const entryEtaHours = entryDist / speedSafe;
          const exitEtaHours = exitDist / speedSafe;

          results.push({
            fanName,
            entryPoint: currentEntryPt,
            exitPoint: h.pt,
            entryDist,
            exitDist,
            entryEtaHours,
            exitEtaHours,
            dwellHours: exitEtaHours - entryEtaHours,
          });
        }
        inside = false;
        currentEntryDist = null;
        currentEntryPt = null;
      } else {
        inside = true;
        currentEntryDist = crossDist;
        currentEntryPt = h.pt;
      }
    }

    if (inside && currentEntryDist !== null && currentEntryPt) {
      const entryDist = currentEntryDist;
      const exitDist = routeLen;
      const entryEtaHours = entryDist / speedSafe;
      const exitEtaHours = exitDist / speedSafe;

      results.push({
        fanName,
        entryPoint: currentEntryPt,
        exitPoint: endPoint,
        entryDist,
        exitDist,
        entryEtaHours,
        exitEtaHours,
        dwellHours: exitEtaHours - entryEtaHours,
      });
    }
  }

  return results;
}

export function formatDetection(seg: DetectionSegment) {
  return {
    fanName: seg.fanName,
    entryEta: formatEta(seg.entryEtaHours),
    exitEta: formatEta(seg.exitEtaHours),
    dwell: formatEta(seg.dwellHours),
  };
}