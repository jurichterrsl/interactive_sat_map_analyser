import React from "react";
import { Source, Layer } from "react-map-gl/maplibre";
import type { GridResult } from "../types";
import { densityColor } from "../lib/colors";

interface Props {
  grid: GridResult | null;
  opacity: number;
}

export function HeatmapOverlay({ grid, opacity }: Props) {
  if (!grid) return null;

  const features: GeoJSON.Feature[] = grid.cells
    .filter((c) => c.edge_count > 0)
    .map((c) => ({
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [c.bbox[0], c.bbox[1]],
            [c.bbox[2], c.bbox[1]],
            [c.bbox[2], c.bbox[3]],
            [c.bbox[0], c.bbox[3]],
            [c.bbox[0], c.bbox[1]],
          ],
        ],
      },
      properties: {
        density_normalized: c.density_normalized,
        edge_count: c.edge_count,
        length_density: c.length_density_km_per_km2,
      },
    }));

  const geojson: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features,
  };

  // Build a stepped fill-color expression from normalized density
  const fillColor: unknown[] = [
    "interpolate",
    ["linear"],
    ["get", "density_normalized"],
    0, "#1a1a2e",
    0.1, "#ef4444",
    0.4, "#f97316",
    0.7, "#facc15",
    1.0, "#22c55e",
  ];

  return (
    <Source id="heatmap-grid" type="geojson" data={geojson}>
      <Layer
        id="heatmap-fill"
        type="fill"
        paint={{
          "fill-color": fillColor as never,
          "fill-opacity": opacity,
        }}
      />
      <Layer
        id="heatmap-outline"
        type="line"
        paint={{
          "line-color": "#1e293b",
          "line-width": 0.3,
          "line-opacity": 0.4,
        }}
      />
    </Source>
  );
}
