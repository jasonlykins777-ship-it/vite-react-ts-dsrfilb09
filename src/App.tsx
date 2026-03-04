// src/App.tsx
import React, { useEffect, useMemo, useState } from "react";
import * as turf from "@turf/turf";
import MapView, { MapData } from "./components/MapView";
import { Units, toPoint, buildRadarFanPolygon } from "./utils/geo";
import {
  computeTrackAndRoute,
  computeToRefB,
  computeBearingRangeFromRef,
  positionAlongRouteAtMinutes,
  formatEta,
} from "./utils/compute";
import { horizonRange } from "./utils/radar";

type RefPoint = { name: string; lat: number; lon: number };

type RadarFanInput = {
  name: string;
  siteLat: number;
  siteLon: number;
  centerAzDeg: number;
  halfAngleDeg: number;
  minRange: number;
  maxRange: number;
  radarHeightFt?: number;
};

type Track = {
  id: string;
  label: string;
  color: string;
  visible: boolean;

  // inputs
  bearing: number;
  range: number;
  altitudeFt: number;
  speed: number;
  heading: number;

  // timing (UTC ISO)
  obsTimeIsoUtc: string;

  // computed geo
  trackPoint: turf.helpers.Feature<turf.helpers.Point>;
  routeLine: turf.helpers.Feature<turf.helpers.LineString>;
};

const LS_KEY = "airtrack.tracks.v3";

function randomColor() {
  const h = Math.floor(Math.random() * 360);
  return `hsl(${h} 75% 45%)`;
}

function nowIsoUtc() {
  return new Date().toISOString(); // UTC
}

function isoToZuluDisplay(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  return `${y}-${mo}-${da} ${hh}:${mm}:${ss}Z`;
}

function parseZuluLooseToIsoUtc(input: string) {
  // Accept:
  // 1) ISO (2026-03-04T12:30:00Z)
  // 2) "YYYY-MM-DD HH:MMZ" or "YYYY-MM-DD HH:MM:SSZ"
  const s = input.trim();
  if (!s) throw new Error("Zulu time is empty");

  if (s.includes("T") && (s.endsWith("Z") || s.includes("+") || s.includes("-"))) {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) throw new Error("Invalid ISO time");
    return d.toISOString();
  }

  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?Z$/i);
  if (!m) throw new Error("Use 'YYYY-MM-DD HH:MMZ' (example: 2026-03-04 12:30Z)");

  const yyyy = Number(m[1]);
  const MM = Number(m[2]);
  const dd = Number(m[3]);
  const hh = Number(m[4]);
  const mm = Number(m[5]);
  const ss = Number(m[6] ?? "0");

  const d = new Date(Date.UTC(yyyy, MM - 1, dd, hh, mm, ss));
  if (Number.isNaN(d.getTime())) throw new Error("Invalid Zulu date/time");
  return d.toISOString();
}

function addHoursIsoUtc(baseIsoUtc: string, hours: number) {
  const d = new Date(baseIsoUtc);
  if (Number.isNaN(d.getTime()) || !Number.isFinite(hours)) return null;
  const ms = d.getTime() + hours * 3600 * 1000;
  return new Date(ms).toISOString();
}

function addMinutesIsoUtc(baseIsoUtc: string, minutes: number) {
  const d = new Date(baseIsoUtc);
  if (Number.isNaN(d.getTime()) || !Number.isFinite(minutes)) return null;
  const ms = d.getTime() + minutes * 60 * 1000;
  return new Date(ms).toISOString();
}

type CoverageEvent = {
  radarName: string;
  enterMin: number | null;
  exitMin: number | null;
  enterZulu: string | null;
  exitZulu: string | null;
};

export default function App() {
  // 🔑 Put your Mapbox public token here
  const token = "pk.eyJ1IjoiZ2Vyb25pbW8yNDM3IiwiYSI6ImNtbWI2ODRhOTBqZzYycXI0MHg5bmh0a3MifQ.rYJXEUvwoUegCMRUyi1yUQ";

  const [units, setUnits] = useState<Units>("nauticalmiles");

  // Editable reference points
  const [refA, setRefA] = useState<RefPoint>({
    name: "Reference A",
    lat: 24.7136,
    lon: 46.6753,
  });

  const [refB, setRefB] = useState<RefPoint>({
    name: "Reference B",
    lat: 24.15,
    lon: 47.31,
  });

  // Draft inputs
  const [trackLabel, setTrackLabel] = useState("Track 1");
  const [bearingDeg, setBearingDeg] = useState(90);
  const [range, setRange] = useState(40);
  const [altitudeFt, setAltitudeFt] = useState(25000);
  const [speed, setSpeed] = useState(450);
  const [headingDeg, setHeadingDeg] = useState(110);
  const [horizonMinutes, setHorizonMinutes] = useState(60);

  // Zulu time input (string + parsed ISO)
  const [zuluInput, setZuluInput] = useState(() =>
    isoToZuluDisplay(nowIsoUtc()).replace(":00Z", "Z")
  );
  const [zuluIsoUtc, setZuluIsoUtc] = useState(() => nowIsoUtc());

  // Radar fans JSON
  const [fansJson, setFansJson] = useState<string>(
    `[
  {
    "name": "Radar 1",
    "siteLat": 24.8,
    "siteLon": 46.6,
    "centerAzDeg": 140,
    "halfAngleDeg": 35,
    "minRange": 0,
    "maxRange": 140,
    "radarHeightFt": 0
  }
]`
  );

  // Saved tracks
  const [tracks, setTracks] = useState<Track[]>([]);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);

  // Draft track ID for exact “Track #” in overlay
  const [draftTrackId, setDraftTrackId] = useState<string | null>(null);

  // Time slider
  const [timeMin, setTimeMin] = useState(0);
  const [playing, setPlaying] = useState(false);

  // ✅ Results selector (Draft or a Saved Track)
  const [resultsTrackId, setResultsTrackId] = useState<string | "draft">("draft");

  const unitLabel =
    units === "nauticalmiles" ? "nm / kt" : units === "kilometers" ? "km / kmh" : "mi / mph";

  const refAPoint = useMemo(() => toPoint(refA.lon, refA.lat), [refA]);
  const refBPoint = useMemo(() => toPoint(refB.lon, refB.lat), [refB]);

  // Load from localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as any[];
      if (!Array.isArray(parsed)) return;

      const rebuilt: Track[] = parsed.map((t) => ({
        ...t,
        trackPoint: turf.point(t.trackPoint.geometry.coordinates),
        routeLine: t.routeLine,
      }));

      setTracks(rebuilt);
      setActiveTrackId(rebuilt[0]?.id ?? null);
    } catch {}
  }, []);

  // Persist
  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(tracks));
    } catch {}
  }, [tracks]);

  // Validate/parse Zulu input
  function applyZulu() {
    try {
      const iso = parseZuluLooseToIsoUtc(zuluInput);
      setZuluIsoUtc(iso);
      setZuluInput(isoToZuluDisplay(iso).replace(":00Z", "Z"));
    } catch (e: any) {
      alert(e?.message ?? String(e));
    }
  }

  // Draft compute
  const draft = useMemo(() => {
    try {
      const base = computeTrackAndRoute({
        refA: refAPoint,
        bearingDeg,
        range,
        altitudeFt,
        speed,
        headingDeg,
        units,
        horizonMinutes,
      });

      const toB = computeToRefB({
        trackPoint: base.trackPoint,
        refB: refBPoint,
        speed,
        units,
        headingDeg,
      });

      const etaZulu = addHoursIsoUtc(zuluIsoUtc, toB.etaHours);

      return { ...base, ...toB, etaZulu };
    } catch {
      return null;
    }
  }, [
    refAPoint,
    refBPoint,
    bearingDeg,
    range,
    altitudeFt,
    speed,
    headingDeg,
    units,
    horizonMinutes,
    zuluIsoUtc,
  ]);

  // Fans (cap by LOS horizon using altitude)
  const fans = useMemo(() => {
    let parsed: RadarFanInput[] = [];
    try {
      parsed = JSON.parse(fansJson);
      if (!Array.isArray(parsed)) parsed = [];
    } catch {
      parsed = [];
    }

    const feats: turf.helpers.Feature<turf.helpers.Polygon>[] = [];

    for (const f of parsed) {
      const radarH = Number(f.radarHeightFt ?? 0);

      const maxVis = horizonRange({
        radarHeightFt: radarH,
        targetAltFt: altitudeFt,
        units,
      });

      const maxRequested = Math.max(0, Number(f.maxRange));
      const maxEffective = Math.max(0, Math.min(maxRequested, maxVis));

      const site = toPoint(Number(f.siteLon), Number(f.siteLat));
      const poly = buildRadarFanPolygon({
        site,
        centerAzDeg: Number(f.centerAzDeg),
        halfAngleDeg: Number(f.halfAngleDeg),
        minRange: Math.max(0, Number(f.minRange)),
        maxRange: maxEffective,
        units,
        steps: 80,
      });

      poly.properties = {
        name: f.name ?? "Radar",
        maxRequested,
        maxEffective,
        radarHeightFt: radarH,
      };

      feats.push(poly);
    }

    return turf.featureCollection(feats);
  }, [fansJson, units, altitudeFt]);

  // Save draft to track list
  function saveTrack() {
    if (!draft) return;

    const id = crypto.randomUUID();

    const newTrack: Track = {
      id,
      label: trackLabel.trim() || `Track ${tracks.length + 1}`,
      color: randomColor(),
      visible: true,

      bearing: bearingDeg,
      range,
      altitudeFt,
      speed,
      heading: headingDeg,

      obsTimeIsoUtc: zuluIsoUtc,

      trackPoint: draft.trackPoint,
      routeLine: draft.routeLine as any,
    };

    setTracks((prev) => [newTrack, ...prev]);
    setActiveTrackId(id);
    setDraftTrackId(id);

    // helpful default: show new saved track in results after saving
    setResultsTrackId(id);
  }

  function toggleVisible(id: string) {
    setTracks((prev) => prev.map((t) => (t.id === id ? { ...t, visible: !t.visible } : t)));
  }

  // Load a saved track into draft inputs (exact)
  function editTrack(id: string) {
    const t = tracks.find((x) => x.id === id);
    if (!t) return;

    setActiveTrackId(id);
    setDraftTrackId(id);

    setTrackLabel(t.label);
    setBearingDeg(t.bearing);
    setRange(t.range);
    setAltitudeFt(t.altitudeFt);
    setSpeed(t.speed);
    setHeadingDeg(t.heading);

    setZuluIsoUtc(t.obsTimeIsoUtc);
    setZuluInput(isoToZuluDisplay(t.obsTimeIsoUtc).replace(":00Z", "Z"));

    // show that track in results
    setResultsTrackId(id);
  }

  function deleteTrack(id: string) {
    setTracks((prev) => prev.filter((t) => t.id !== id));
    if (activeTrackId === id) setActiveTrackId(null);
    if (draftTrackId === id) setDraftTrackId(null);
    if (resultsTrackId === id) setResultsTrackId("draft");
  }

  // Drag draft marker -> updates bearing/range
  function onDragActiveTrack(lon: number, lat: number) {
    const pt = turf.point([lon, lat]);
    const br = computeBearingRangeFromRef({ refA: refAPoint, pt, units });
    setBearingDeg(Number(br.bearingDeg.toFixed(2)));
    setRange(Number(br.range.toFixed(3)));
  }

  // Play loop
  useEffect(() => {
    if (!playing) return;
    const h = window.setInterval(() => {
      setTimeMin((m) => {
        const next = m + 1;
        return next > horizonMinutes ? 0 : next;
      });
    }, 500);
    return () => window.clearInterval(h);
  }, [playing, horizonMinutes]);

  // Track number text (exact by ID)
  const draftTrackNumberText = useMemo(() => {
    if (!draftTrackId) return "Draft (not saved)";
    const idx = tracks.findIndex((t) => t.id === draftTrackId);
    if (idx < 0) return "Draft (not saved)";
    return `Track ${idx + 1}`;
  }, [draftTrackId, tracks]);

  // Map data: refs + draft + visible saved tracks + moving dots
  const mapData: MapData = useMemo(() => {
    const points: turf.helpers.Feature<turf.helpers.Point>[] = [];
    const routes: turf.helpers.Feature<turf.helpers.LineString>[] = [];

    // refs
    points.push(
      turf.point([refA.lon, refA.lat], { label: refA.name, color: "#2b8a3e", radius: 6 })
    );
    points.push(
      turf.point([refB.lon, refB.lat], { label: refB.name, color: "#1c7ed6", radius: 6 })
    );

    // draft
    if (draft) {
      const p = turf.point(draft.trackPoint.geometry.coordinates, {
        label: "Draft Track (drag me)",
        color: "#f59f00",
        radius: 7,
      });
      points.push(p);

      const r = draft.routeLine as any;
      r.properties = { trackId: "__draft__", color: "#f59f00" };
      routes.push(r);
    }

    // saved visible tracks
    for (const t of tracks) {
      if (!t.visible) continue;

      const p = turf.point(t.trackPoint.geometry.coordinates, {
        label: t.label,
        color: t.color,
        radius: 7,
      });
      points.push(p);

      const r = t.routeLine as any;
      r.properties = { trackId: t.id, color: t.color };
      routes.push(r);

      // moving dot at time slider (T+timeMin)
      try {
        const pos = positionAlongRouteAtMinutes({
          routeLine: t.routeLine,
          speed: t.speed,
          minutes: timeMin,
          units,
        });

        const posZulu = addMinutesIsoUtc(t.obsTimeIsoUtc, timeMin);

        pos.properties = {
          label: `${t.label} @ T+${timeMin}m (${posZulu ? isoToZuluDisplay(posZulu) : "—"})`,
          color: t.color,
          radius: 5,
        };
        points.push(pos);
      } catch {}
    }

    return {
      points: turf.featureCollection(points) as any,
      routes: turf.featureCollection(routes) as any,
      fans: fans as any,
    };
  }, [refA, refB, draft, tracks, fans, timeMin, units]);

  // Active draft marker position for dragging
  const activeTrackPointLonLat = useMemo(() => {
    if (!draft) return null;
    const c = draft.trackPoint.geometry.coordinates;
    return [c[0], c[1]] as [number, number];
  }, [draft]);

  // ---------- NEXT UPGRADE: Coverage timeline ----------
  // For the selected track (draft or saved), compute when it enters/exits each radar fan.
  const coverageTimeline = useMemo(() => {
    const fanFeats = (fans?.features ?? []) as turf.helpers.Feature<turf.helpers.Polygon>[];
    if (fanFeats.length === 0) return [] as CoverageEvent[];

    // choose selected track info
    let routeLine: turf.helpers.Feature<turf.helpers.LineString> | null = null;
    let obsIsoUtc: string | null = null;
    let spd: number | null = null;
    let maxMinutes = Math.max(0, horizonMinutes);

    if (resultsTrackId === "draft") {
      if (!draft) return [] as CoverageEvent[];
      routeLine = draft.routeLine as any;
      obsIsoUtc = zuluIsoUtc;
      spd = speed;
      maxMinutes = Math.max(0, horizonMinutes);
    } else {
      const t = tracks.find((x) => x.id === resultsTrackId);
      if (!t) return [] as CoverageEvent[];
      routeLine = t.routeLine;
      obsIsoUtc = t.obsTimeIsoUtc;
      spd = t.speed;
      maxMinutes = Math.max(0, horizonMinutes);
    }

    if (!routeLine || !obsIsoUtc || !spd || spd <= 0) return [] as CoverageEvent[];

    const stepMin = 1; // 1-minute resolution
    const mins = [];
    for (let m = 0; m <= maxMinutes; m += stepMin) mins.push(m);

    // Precompute positions along route per minute
    const positions = mins.map((m) => {
      try {
        return positionAlongRouteAtMinutes({
          routeLine: routeLine!,
          speed: spd!,
          minutes: m,
          units,
        });
      } catch {
        return null;
      }
    });

    const events: CoverageEvent[] = [];

    for (const fan of fanFeats) {
      const radarName = (fan.properties as any)?.name ?? "Radar";

      let enterMin: number | null = null;
      let exitMin: number | null = null;

      let prevInside = false;
      for (let i = 0; i < mins.length; i++) {
        const p = positions[i];
        if (!p) continue;

        let inside = false;
        try {
          inside = turf.booleanPointInPolygon(p, fan);
        } catch {
          inside = false;
        }

        const curMin = mins[i];

        if (!prevInside && inside) {
          enterMin = curMin;
        }

        if (prevInside && !inside) {
          exitMin = curMin;
          break; // first exit after entry is enough for a simple timeline
        }

        prevInside = inside;
      }

      // If entered but never exited within window, keep exit null
      const enterIso = enterMin !== null ? addMinutesIsoUtc(obsIsoUtc, enterMin) : null;
      const exitIso = exitMin !== null ? addMinutesIsoUtc(obsIsoUtc, exitMin) : null;

      events.push({
        radarName,
        enterMin,
        exitMin,
        enterZulu: enterIso ? isoToZuluDisplay(enterIso) : null,
        exitZulu: exitIso ? isoToZuluDisplay(exitIso) : null,
      });
    }

    // Sort: earliest enter first, then those never entered
    events.sort((a, b) => {
      const ae = a.enterMin ?? Number.POSITIVE_INFINITY;
      const be = b.enterMin ?? Number.POSITIVE_INFINITY;
      return ae - be;
    });

    return events;
  }, [
    fans,
    resultsTrackId,
    draft,
    tracks,
    zuluIsoUtc,
    speed,
    horizonMinutes,
    units,
  ]);

  // Results display data (for dropdown-selected track)
  const resultsDisplay = useMemo(() => {
    if (resultsTrackId === "draft") {
      if (!draft) return null;

      return {
        header: `Results — ${draftTrackNumberText}`,
        label: trackLabel || "—",
        obsZulu: isoToZuluDisplay(zuluIsoUtc),
        inputs: {
          bearing: bearingDeg,
          range,
          altitudeFt,
          speed,
          heading: headingDeg,
        },
        computed: {
          distanceToB: draft.distanceToB,
          bearingToB: draft.bearingToB,
          etaHours: draft.etaHours,
          etaZulu: draft.etaZulu ? isoToZuluDisplay(draft.etaZulu) : "—",
          headingError: draft.headingError,
        },
      };
    }

    const t = tracks.find((x) => x.id === resultsTrackId);
    if (!t) return null;

    const toB = computeToRefB({
      trackPoint: t.trackPoint,
      refB: refBPoint,
      speed: t.speed,
      units,
      headingDeg: t.heading,
    });

    const etaIso = addHoursIsoUtc(t.obsTimeIsoUtc, toB.etaHours);

    const idx = tracks.findIndex((x) => x.id === t.id);
    const tn = idx >= 0 ? `Track ${idx + 1}` : "Track";

    return {
      header: `Results — ${tn}`,
      label: t.label,
      obsZulu: isoToZuluDisplay(t.obsTimeIsoUtc),
      inputs: {
        bearing: t.bearing,
        range: t.range,
        altitudeFt: t.altitudeFt,
        speed: t.speed,
        heading: t.heading,
      },
      computed: {
        distanceToB: toB.distanceToB,
        bearingToB: toB.bearingToB,
        etaHours: toB.etaHours,
        etaZulu: etaIso ? isoToZuluDisplay(etaIso) : "—",
        headingError: toB.headingError,
      },
    };
  }, [
    resultsTrackId,
    draft,
    draftTrackNumberText,
    trackLabel,
    zuluIsoUtc,
    bearingDeg,
    range,
    altitudeFt,
    speed,
    headingDeg,
    tracks,
    refBPoint,
    units,
  ]);

  return (
    <div className="app">
      <div className="panel">
        <h2>Air Track Plotter</h2>

        <div className="field">
          <label>Units</label>
          <select value={units} onChange={(e) => setUnits(e.target.value as Units)}>
            <option value="nauticalmiles">Nautical miles / knots</option>
            <option value="kilometers">Kilometers / km/h</option>
            <option value="miles">Miles / mph</option>
          </select>
        </div>

        {/* Reference point editor */}
        <h3>Reference Points</h3>

        <div className="field">
          <label>Ref A name</label>
          <input value={refA.name} onChange={(e) => setRefA({ ...refA, name: e.target.value })} />
        </div>

        <div className="row">
          <div className="field">
            <label>Ref A latitude</label>
            <input
              type="number"
              step="0.000001"
              value={refA.lat}
              onChange={(e) => setRefA({ ...refA, lat: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label>Ref A longitude</label>
            <input
              type="number"
              step="0.000001"
              value={refA.lon}
              onChange={(e) => setRefA({ ...refA, lon: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="field" style={{ marginTop: 6 }}>
          <label>Ref B name</label>
          <input value={refB.name} onChange={(e) => setRefB({ ...refB, name: e.target.value })} />
        </div>

        <div className="row">
          <div className="field">
            <label>Ref B latitude</label>
            <input
              type="number"
              step="0.000001"
              value={refB.lat}
              onChange={(e) => setRefB({ ...refB, lat: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label>Ref B longitude</label>
            <input
              type="number"
              step="0.000001"
              value={refB.lon}
              onChange={(e) => setRefB({ ...refB, lon: Number(e.target.value) })}
            />
          </div>
        </div>

        <h3>Draft Track Inputs</h3>

        <div className="field">
          <label>Track label</label>
          <input value={trackLabel} onChange={(e) => setTrackLabel(e.target.value)} />
        </div>

        <div className="field">
          <label>Observation time (Zulu)</label>
          <input
            value={zuluInput}
            onChange={(e) => setZuluInput(e.target.value)}
            placeholder="2026-03-04 12:30Z"
          />
          <button onClick={applyZulu}>Apply Zulu</button>
          <div className="small">
            Format: <code>YYYY-MM-DD HH:MMZ</code> (example:{" "}
            <code>2026-03-04 12:30Z</code>)
          </div>
        </div>

        <div className="row">
          <div className="field">
            <label>Bearing from Ref A (deg)</label>
            <input
              type="number"
              value={bearingDeg}
              onChange={(e) => setBearingDeg(Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label>
              Range from Ref A ({units === "nauticalmiles" ? "nm" : units === "kilometers" ? "km" : "mi"})
            </label>
            <input type="number" value={range} onChange={(e) => setRange(Number(e.target.value))} />
          </div>
        </div>

        <div className="row">
          <div className="field">
            <label>Altitude (ft)</label>
            <input
              type="number"
              value={altitudeFt}
              onChange={(e) => setAltitudeFt(Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label>Speed ({unitLabel})</label>
            <input type="number" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
          </div>
        </div>

        <div className="field">
          <label>Heading (deg)</label>
          <input type="number" value={headingDeg} onChange={(e) => setHeadingDeg(Number(e.target.value))} />
        </div>

        <div className="field">
          <label>Horizon (minutes)</label>
          <input
            type="number"
            value={horizonMinutes}
            onChange={(e) => setHorizonMinutes(Number(e.target.value))}
          />
        </div>

        <button onClick={saveTrack}>Save Track</button>
        <div className="small">Tip: drag the orange draft marker on the map to update bearing/range.</div>

        <h3>Saved Tracks (click Edit to load)</h3>
        {tracks.length === 0 ? (
          <div className="kv">No saved tracks yet.</div>
        ) : (
          <div className="kv">
            {tracks.map((t, idx) => (
              <div key={t.id} style={{ borderTop: "1px solid #eee", paddingTop: 8, marginTop: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                  <div>
                    <b>{`Track ${idx + 1}: ${t.label}`}</b>
                    <div className="small">
                      Zulu: {isoToZuluDisplay(t.obsTimeIsoUtc)} • ALT {t.altitudeFt}ft • SPD {t.speed} • HDG {t.heading}
                    </div>
                  </div>
                  <label className="small" style={{ whiteSpace: "nowrap" }}>
                    <input type="checkbox" checked={t.visible} onChange={() => toggleVisible(t.id)} /> show
                  </label>
                </div>

                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button onClick={() => editTrack(t.id)}>Edit</button>
                  <button onClick={() => deleteTrack(t.id)}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        )}

        <h3>Time Slider</h3>
        <div className="kv">
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <button onClick={() => setPlaying((p) => !p)}>{playing ? "Pause" : "Play"}</button>
            <div className="small">T+{timeMin} min</div>
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(1, horizonMinutes)}
            value={timeMin}
            onChange={(e) => setTimeMin(Number(e.target.value))}
          />
          <div className="small">Shows each visible track’s moving position along its route.</div>
        </div>

        <h3>Radar Fans (JSON)</h3>
        <div className="small">
          Fan max range is capped by LOS horizon using <b>Altitude</b>. You can also set{" "}
          <code>radarHeightFt</code> per fan.
        </div>
        <textarea value={fansJson} onChange={(e) => setFansJson(e.target.value)} />
      </div>

      <div className="map">
        <MapView
          token={token}
          data={mapData}
          initialCenter={[refA.lon, refA.lat]}
          initialZoom={6}
          activeTrackId={"__draft__"}
          activeTrackPointLonLat={activeTrackPointLonLat}
          onDragActiveTrack={onDragActiveTrack}
          onSelectTrack={(id) => {
            if (id && id !== "__draft__") editTrack(id);
          }}
        />

        {/* RESULTS BOX (bottom right) */}
        <div className="mapOverlay">
          <h4>{resultsDisplay?.header ?? "Track Results"}</h4>

          <div className="field">
            <label>Select Track</label>
            <select
              value={resultsTrackId}
              onChange={(e) => setResultsTrackId(e.target.value as any)}
            >
              <option value="draft">Draft Track</option>
              {tracks.map((t, idx) => (
                <option key={t.id} value={t.id}>
                  Track {idx + 1}: {t.label}
                </option>
              ))}
            </select>
          </div>

          {!resultsDisplay ? (
            <div className="small">No results yet.</div>
          ) : (
            <>
              <div><b>Inputs</b></div>
              <div className="small">Track label: <b>{resultsDisplay.label}</b></div>
              <div className="small">Obs time (Zulu): {resultsDisplay.obsZulu}</div>
              <div className="small">Bearing: {resultsDisplay.inputs.bearing}°</div>
              <div className="small">Range: {resultsDisplay.inputs.range}</div>
              <div className="small">Altitude: {resultsDisplay.inputs.altitudeFt} ft</div>
              <div className="small">Speed: {resultsDisplay.inputs.speed}</div>
              <div className="small">Heading: {resultsDisplay.inputs.heading}°</div>

              <div style={{ marginTop: 8 }}><b>Computed</b></div>
              <div className="small">
                To Ref B distance: {resultsDisplay.computed.distanceToB?.toFixed?.(2) ?? "—"}
              </div>
              <div className="small">
                Bearing to Ref B: {resultsDisplay.computed.bearingToB?.toFixed?.(1) ?? "—"}°
              </div>
              <div className="small">ETA to Ref B: {formatEta(resultsDisplay.computed.etaHours)}</div>
              <div className="small">ETA time (Zulu): {resultsDisplay.computed.etaZulu}</div>
              <div className="small">
                Heading error: {resultsDisplay.computed.headingError?.toFixed?.(1) ?? "—"}°
              </div>

              {/* NEXT UPGRADE OUTPUT */}
              <div style={{ marginTop: 10 }}><b>Coverage Timeline</b></div>
              {coverageTimeline.length === 0 ? (
                <div className="small">No radar fans, or speed/time window not set.</div>
              ) : (
                <div className="small" style={{ lineHeight: 1.35 }}>
                  {coverageTimeline.slice(0, 12).map((ev, i) => (
                    <div key={`${ev.radarName}-${i}`} style={{ paddingTop: 6, borderTop: "1px solid #eee", marginTop: 6 }}>
                      <div><b>{ev.radarName}</b></div>
                      <div>
                        Enter: {ev.enterMin === null ? "—" : `T+${ev.enterMin}m`}{" "}
                        {ev.enterZulu ? `(${ev.enterZulu})` : ""}
                      </div>
                      <div>
                        Exit: {ev.exitMin === null ? "—" : `T+${ev.exitMin}m`}{" "}
                        {ev.exitZulu ? `(${ev.exitZulu})` : ""}
                      </div>
                    </div>
                  ))}
                  {coverageTimeline.length > 12 && (
                    <div style={{ marginTop: 8 }}>Showing first 12 radars (earliest entries first).</div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}