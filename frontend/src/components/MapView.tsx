import React, { useCallback, useEffect, useRef, useState } from "react";
import Map, { Source, Layer, NavigationControl } from "react-map-gl/maplibre";
import type { MapRef, ViewState } from "react-map-gl/maplibre";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MLMap = any;
import { HeatmapOverlay } from "./HeatmapOverlay";
import {
  highwayMatchExpression,
  surfaceMatchExpression,
  sacScaleMatchExpression,
  inclineMatchExpression,
  GRAPH_A_COLOR, GRAPH_B_COLOR,
} from "../lib/colors";
import type { BBox, BaseLayer, EdgeColorMode, GridResult } from "../types";

const SWISSTOPO_SATELLITE =
  "https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg";
const SWISSTOPO_TOPO =
  "https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg";
const SWISSTOPO_VECTOR =
  "https://vectortiles.geo.admin.ch/styles/ch.swisstopo.basemap.vt/style.json";
const SWISSTOPO_BOUNDS: [number, number, number, number] = [5.140242, 45.398181, 11.47757, 48.230651];

/** Below this zoom level the backend serves no road-graph tiles. */
export const MIN_GRAPH_ZOOM = 10;

const BLANK_STYLE = { version: 8 as const, sources: {}, layers: [] };

interface ViewportState {
  bbox: BBox;
  zoom: number;
}

interface Props {
  baseLayer: BaseLayer;
  primaryId: string | null;
  secondaryId: string | null;
  colorMode: EdgeColorMode;
  showNodes: boolean;
  showHeatmap: boolean;
  grid: GridResult | null;
  heatmapOpacity: number;
  compareMode: boolean;
  onViewportChange: (vp: ViewportState) => void;
  zoom: number;
}

const LINE_WIDTH: unknown[] = ["interpolate", ["linear"], ["zoom"], 10, 1, 16, 4];

function edgePaint(colorMode: EdgeColorMode, baseColor: string): Record<string, unknown> {
  const width = LINE_WIDTH;
  switch (colorMode) {
    case "highway":
      return { "line-color": highwayMatchExpression(), "line-width": width, "line-opacity": 0.9 };
    case "length":
      return {
        "line-color": ["interpolate", ["linear"], ["get", "length_m"],
          0, "#22d3ee", 100, "#6366f1", 1000, "#ef4444"],
        "line-width": width, "line-opacity": 0.9,
      };
    case "surface":
      return { "line-color": surfaceMatchExpression(), "line-width": width, "line-opacity": 0.9 };
    case "sac_scale":
      return { "line-color": sacScaleMatchExpression(), "line-width": width, "line-opacity": 0.9 };
    case "incline":
      return { "line-color": inclineMatchExpression(), "line-width": width, "line-opacity": 0.9 };
    default:
      return { "line-color": baseColor, "line-width": width, "line-opacity": 0.85 };
  }
}

// ---------------------------------------------------------------------------
// Imperative vector-tile layer management
// ---------------------------------------------------------------------------

function addGraphSource(map: MLMap, sourceId: string, tileUrl: string) {
  if (map.getSource(sourceId)) return;
  map.addSource(sourceId, {
    type: "vector",
    tiles: [tileUrl],
    minzoom: MIN_GRAPH_ZOOM,
    maxzoom: 20,
  });
}

function removeGraphSource(map: MLMap, sourceId: string, layerId: string) {
  if (map.getLayer(layerId)) map.removeLayer(layerId);
  if (map.getSource(sourceId)) map.removeSource(sourceId);
}

function addGraphLayer(
  map: MLMap,
  layerId: string,
  sourceId: string,
  paint: Record<string, unknown>,
) {
  if (map.getLayer(layerId)) return;
  map.addLayer({
    id: layerId,
    type: "line",
    source: sourceId,
    "source-layer": "road-graph",
    layout: { "line-join": "round", "line-cap": "round" },
    paint,
  });
}

function updateLayerPaint(map: MLMap, layerId: string, paint: Record<string, unknown>) {
  if (!map.getLayer(layerId)) return;
  for (const [key, value] of Object.entries(paint)) {
    map.setPaintProperty(layerId, key, value);
  }
}

function useImperativeGraphLayer(
  getMap: () => MLMap | null,
  graphId: string | null,
  sourceId: string,
  layerId: string,
  paint: Record<string, unknown>,
  enabled: boolean,
  mapReady: boolean,
) {
  const paintRef = useRef(paint);
  paintRef.current = paint;

  useEffect(() => {
    const map = getMap();
    if (!map || !graphId || !enabled || !mapReady) return;

    const tileUrl = `${window.location.origin}/api/graph/${graphId}/tiles/{z}/{x}/{y}.pbf`;

    function setup() {
      const m = getMap();
      if (!m) return;
      try {
        addGraphSource(m, sourceId, tileUrl);
        addGraphLayer(m, layerId, sourceId, paintRef.current);
      } catch (e) {
        console.warn(`[MapView] Failed to add graph layer ${layerId}:`, e);
      }
    }

    setup();
    map.on("styledata", setup);

    return () => {
      map.off("styledata", setup);
      try {
        removeGraphSource(map, sourceId, layerId);
      } catch { /* already cleaned up */ }
    };
  }, [getMap, graphId, sourceId, layerId, enabled, mapReady]);

  useEffect(() => {
    const m = getMap();
    if (!m || !enabled || !mapReady) return;
    try {
      updateLayerPaint(m, layerId, paint);
    } catch { /* layer not ready yet */ }
  }, [getMap, layerId, paint, enabled, mapReady]);
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function MapView({
  baseLayer,
  primaryId,
  secondaryId,
  colorMode,
  showNodes: _showNodes,
  showHeatmap,
  grid,
  heatmapOpacity,
  compareMode,
  onViewportChange,
  zoom,
}: Props) {
  const [viewState, setViewState] = useState<Partial<ViewState>>({
    longitude: 8.5417,
    latitude: 47.3769,
    zoom: 12,
  });

  const mapRef = useRef<MapRef>(null);
  const [mapReady, setMapReady] = useState(false);

  const getMap = useCallback((): MLMap | null => mapRef.current?.getMap() ?? null, []);

  const handleLoad = useCallback(() => {
    setMapReady(true);
    const map = mapRef.current?.getMap();
    if (!map) return;

    const bounds = map.getBounds();
    const z = map.getZoom();
    onViewportChange({
      bbox: {
        west: bounds.getWest(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        north: bounds.getNorth(),
      },
      zoom: z,
    });
  }, [onViewportChange]);

  const emitViewport = useCallback(() => {
    const map = mapRef.current?.getMap();
    if (!map) return;
    const bounds = map.getBounds();
    const z = map.getZoom();
    onViewportChange({
      bbox: {
        west: bounds.getWest(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        north: bounds.getNorth(),
      },
      zoom: z,
    });
  }, [onViewportChange]);

  const isVector = baseLayer === "vector";
  const mapStyle = isVector ? SWISSTOPO_VECTOR : BLANK_STYLE;
  const graphTooFarOut = zoom < MIN_GRAPH_ZOOM;

  const primaryPaint = edgePaint(colorMode, GRAPH_A_COLOR);
  const secondaryPaint: Record<string, unknown> = {
    "line-color": GRAPH_B_COLOR,
    "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1, 16, 3],
    "line-opacity": 0.75,
    "line-dasharray": [4, 2],
  };

  useImperativeGraphLayer(getMap, primaryId, "primary-edges", "primary-edges-layer", primaryPaint, true, mapReady);
  useImperativeGraphLayer(getMap, secondaryId, "secondary-edges", "secondary-edges-layer", secondaryPaint, compareMode, mapReady);

  return (
    <div className="relative w-full h-full">
      <Map
        ref={mapRef}
        {...viewState}
        onMove={(evt) => setViewState(evt.viewState)}
        onMoveEnd={emitViewport}
        onLoad={handleLoad}
        maxZoom={24}
        style={{ width: "100%", height: "100%" }}
        mapStyle={mapStyle as never}
      >
        {/* Raster base layer */}
        {!isVector && (
          <Source
            id="swisstopo-base"
            type="raster"
            tiles={[baseLayer === "satellite" ? SWISSTOPO_SATELLITE : SWISSTOPO_TOPO]}
            tileSize={256}
            bounds={SWISSTOPO_BOUNDS}
            maxzoom={19}
            attribution='&copy; <a href="https://www.swisstopo.admin.ch/">swisstopo</a>'
          >
            <Layer id="swisstopo-layer" type="raster" minzoom={0} maxzoom={24} />
          </Source>
        )}

        {/* Heatmap grid */}
        {showHeatmap && <HeatmapOverlay grid={grid} opacity={heatmapOpacity} />}

        <NavigationControl position="bottom-right" />
      </Map>

      {/* Zoom-out warning overlay */}
      {graphTooFarOut && (
        <div className="absolute bottom-12 left-1/2 -translate-x-1/2 bg-panel-800/90 border border-panel-600 text-slate-400 text-xs px-3 py-1.5 rounded pointer-events-none">
          Zoom in to zoom ≥ {MIN_GRAPH_ZOOM} to load road graph
        </div>
      )}
    </div>
  );
}
