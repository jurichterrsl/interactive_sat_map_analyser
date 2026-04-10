export interface GraphMeta {
  id: string;
  name: string;
  type: "osm_pbf" | "geojson" | "pkl";
  source: string;
  node_count: number;
  edge_count: number;
}

export interface BBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface LengthStats {
  min_m: number;
  max_m: number;
  mean_m: number;
  median_m: number;
}

export interface AnalysisResult {
  edge_count: number;
  total_length_km: number;
  length_stats: LengthStats;
  highway_distribution: Record<string, number>;
  connectivity: {
    component_count: number;
    largest_component_ratio: number;
  };
  dead_ends: {
    count: number;
    positions: [number, number][];
  };
  sharp_angle_count: number;
  area_km2: number;
  edge_density_per_km2: number;
  length_density_km_per_km2: number;
}

export interface GridCell {
  row: number;
  col: number;
  bbox: [number, number, number, number];
  center: [number, number];
  edge_count: number;
  total_length_km: number;
  length_density_km_per_km2: number;
  density_normalized: number;
  highway_distribution: Record<string, number>;
}

export interface GridResult {
  resolution: number;
  cells: GridCell[];
  max_density_km_per_km2: number;
}

export interface CompareResult {
  only_in_a: number;
  only_in_b: number;
  shared: number;
  total_a: number;
  total_b: number;
  jaccard: number;
}

export type EdgeColorMode = "highway" | "length" | "surface" | "sac_scale" | "incline";
export type BaseLayer = "satellite" | "topo" | "vector";
export type HeatmapMetric = "density" | "edge_count";
export type CompareMode = "overlay" | "diff";
export type LoadState = "idle" | "loading" | "ready" | "error" | "no_pbf";
