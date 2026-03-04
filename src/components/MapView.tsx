import React, { useEffect, useMemo, useRef } from "react";
import mapboxgl from "mapbox-gl";
import * as turf from "@turf/turf";

type GeoJSONFC = GeoJSON.FeatureCollection<GeoJSON.Geometry>;

const SOURCE_POINTS = "points-src";
const SOURCE_ROUTES = "routes-src";
const SOURCE_FANS = "fans-src";

export type MapData = {
  points: GeoJSONFC;
  routes: GeoJSONFC;
  fans: GeoJSONFC;
};

export default function MapView(props: {
  token: string;
  data: MapData;
  initialCenter: [number, number];
  initialZoom: number;

  activeTrackId: string | null;
  activeTrackPointLonLat: [number, number] | null;

  onDragActiveTrack: (lon: number, lat: number) => void;
  onSelectTrack: (trackId: string) => void;
}) {
  const {
    token,
    data,
    initialCenter,
    initialZoom,
    activeTrackId,
    activeTrackPointLonLat,
    onDragActiveTrack,
    onSelectTrack,
  } = props;

  const mapRef = useRef<mapboxgl.Map | null>(null);
  const mapDivRef = useRef<HTMLDivElement | null>(null);
  const dragMarkerRef = useRef<mapboxgl.Marker | null>(null);

  (mapboxgl as any).accessToken = token;

  useEffect(() => {
    if (!mapDivRef.current || mapRef.current) return;

    const map = new mapboxgl.Map({
      container: mapDivRef.current,
      style: "mapbox://styles/mapbox/streets-v12",
      center: initialCenter,
      zoom: initialZoom,
    });

    map.addControl(new mapboxgl.NavigationControl(), "top-right");
    mapRef.current = map;

    map.on("load", () => {
      map.addSource(SOURCE_POINTS, { type: "geojson", data: data.points as any });
      map.addSource(SOURCE_ROUTES, { type: "geojson", data: data.routes as any });
      map.addSource(SOURCE_FANS, { type: "geojson", data: data.fans as any });

      // Fans
      map.addLayer({
        id: "fans-fill",
        type: "fill",
        source: SOURCE_FANS,
        paint: { "fill-color": "#d6336c", "fill-opacity": 0.18 },
      });
      map.addLayer({
        id: "fans-outline",
        type: "line",
        source: SOURCE_FANS,
        paint: { "line-color": "#d6336c", "line-width": 2 },
      });

      // Routes
      map.addLayer({
        id: "routes-line",
        type: "line",
        source: SOURCE_ROUTES,
        paint: {
          "line-width": 3,
          "line-color": ["coalesce", ["get", "color"], "#f59f00"],
        },
      });

      // Points
      map.addLayer({
        id: "points-circle",
        type: "circle",
        source: SOURCE_POINTS,
        paint: {
          "circle-radius": ["coalesce", ["get", "radius"], 6],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#111",
          "circle-color": ["coalesce", ["get", "color"], "#999"],
        },
      });

      map.addLayer({
        id: "points-label",
        type: "symbol",
        source: SOURCE_POINTS,
        layout: {
          "text-field": ["get", "label"],
          "text-size": 12,
          "text-offset": [0, 1.2],
        },
        paint: {
          "text-color": "#111",
          "text-halo-color": "#fff",
          "text-halo-width": 1,
        },
      });

      // Click route to select track
      map.on("click", "routes-line", (e) => {
        const f = e.features?.[0];
        const id = (f?.properties as any)?.trackId;
        if (typeof id === "string" && id) onSelectTrack(id);
      });

      map.on("mouseenter", "routes-line", () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", "routes-line", () => (map.getCanvas().style.cursor = ""));
    });

    return () => {
      map.remove();
      mapRef.current = null;
      dragMarkerRef.current?.remove();
      dragMarkerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push new data into sources
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    (map.getSource(SOURCE_POINTS) as mapboxgl.GeoJSONSource | undefined)?.setData(data.points as any);
    (map.getSource(SOURCE_ROUTES) as mapboxgl.GeoJSONSource | undefined)?.setData(data.routes as any);
    (map.getSource(SOURCE_FANS) as mapboxgl.GeoJSONSource | undefined)?.setData(data.fans as any);
  }, [data]);

  // Fit bounds
  const bbox = useMemo(() => {
    try {
      const fc = turf.featureCollection([
        ...data.points.features,
        ...data.routes.features,
        ...data.fans.features,
      ]);
      return turf.bbox(fc) as [number, number, number, number];
    } catch {
      return null;
    }
  }, [data]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !bbox) return;
    if (data.points.features.length < 2) return;

    map.fitBounds(
      [
        [bbox[0], bbox[1]],
        [bbox[2], bbox[3]],
      ],
      { padding: 40, duration: 350 }
    );
  }, [bbox, data.points.features.length]);

  // Draggable active marker (draft track position)
  useEffect(() => {
    const map = mapRef.current;

    if (!map || !activeTrackId || !activeTrackPointLonLat) {
      dragMarkerRef.current?.remove();
      dragMarkerRef.current = null;
      return;
    }

    const [lon, lat] = activeTrackPointLonLat;

    if (!dragMarkerRef.current) {
      const mk = new mapboxgl.Marker({ draggable: true });
      mk.setLngLat([lon, lat]).addTo(map);
      mk.on("dragend", () => {
        const ll = mk.getLngLat();
        onDragActiveTrack(ll.lng, ll.lat);
      });
      dragMarkerRef.current = mk;
    } else {
      dragMarkerRef.current.setLngLat([lon, lat]);
    }
  }, [activeTrackId, activeTrackPointLonLat, onDragActiveTrack]);

  return <div ref={mapDivRef} style={{ width: "100%", height: "100%" }} />;
}