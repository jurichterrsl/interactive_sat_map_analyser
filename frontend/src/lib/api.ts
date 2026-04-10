import type { AnalysisResult, BBox, CompareResult, GraphMeta, GridResult, LoadState } from "../types";

const BASE = "/api";

function bboxParam(b: BBox): string {
  return `${b.west},${b.south},${b.east},${b.north}`;
}

export async function fetchStatus(): Promise<{ state: LoadState; message: string; graph_id: string | null }> {
  const res = await fetch(`${BASE}/status`);
  return res.json();
}

export async function fetchGraphs(): Promise<GraphMeta[]> {
  const res = await fetch(`${BASE}/graphs`);
  const data = await res.json();
  return data.graphs;
}

export async function fetchEdges(graphId: string, bbox: BBox, zoom?: number): Promise<GeoJSON.FeatureCollection> {
  const zoomParam = zoom !== undefined ? `&zoom=${zoom.toFixed(1)}` : "";
  const res = await fetch(`${BASE}/graph/${graphId}/edges?bbox=${bboxParam(bbox)}${zoomParam}`);
  return res.json();
}

export async function fetchAllEdges(graphId: string): Promise<GeoJSON.FeatureCollection> {
  const res = await fetch(`${BASE}/graph/${graphId}/all-edges`);
  return res.json();
}

export async function fetchNodes(graphId: string, bbox: BBox): Promise<GeoJSON.FeatureCollection> {
  const res = await fetch(`${BASE}/graph/${graphId}/nodes?bbox=${bboxParam(bbox)}`);
  return res.json();
}

export async function fetchAnalysis(graphId: string, bbox: BBox): Promise<AnalysisResult> {
  const res = await fetch(`${BASE}/graph/${graphId}/analysis?bbox=${bboxParam(bbox)}`);
  return res.json();
}

export async function fetchGrid(
  graphId: string,
  bbox: BBox,
  resolution = 20
): Promise<GridResult> {
  const res = await fetch(
    `${BASE}/graph/${graphId}/analysis/grid?bbox=${bboxParam(bbox)}&resolution=${resolution}`
  );
  return res.json();
}

export async function uploadGraph(file: File): Promise<{ graph_id: string; name: string }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${BASE}/graphs/upload`, { method: "POST", body: form });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.detail || "Upload failed");
  }
  return res.json();
}

export async function fetchCompare(
  graphA: string,
  graphB: string,
  bbox: BBox,
  toleranceM = 15
): Promise<CompareResult> {
  const res = await fetch(
    `${BASE}/compare?graph_a=${graphA}&graph_b=${graphB}&bbox=${bboxParam(bbox)}&tolerance_m=${toleranceM}`
  );
  return res.json();
}
