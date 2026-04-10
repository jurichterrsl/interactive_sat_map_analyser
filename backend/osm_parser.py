"""
Parse .osm.pbf files into a road graph.

Storage format: raw coordinate lists + numpy bbox arrays.
No Shapely geometry objects are kept in memory after the index is built —
this keeps the cache small and pickle fast.

Two-pass osmium strategy:
  Pass 1  – collect way metadata + node ID sets  (no location table)
  Pass 2  – collect node coordinates for needed IDs (location table in RAM)
"""
from __future__ import annotations

import os
import pickle
from typing import Optional

import numpy as np
import osmium

from spatial_index import SpatialIndex

RELEVANT_HIGHWAY_TAGS = {
    "motorway", "motorway_link",
    "trunk", "trunk_link",
    "primary", "primary_link",
    "secondary", "secondary_link",
    "tertiary", "tertiary_link",
    "unclassified", "residential", "living_street",
    "service", "track", "path",
    "footway", "cycleway", "pedestrian", "steps", "road",
}

CACHE_VERSION = 6


# ---------------------------------------------------------------------------
# Incline categorisation
# ---------------------------------------------------------------------------

def _categorize_incline(value: str) -> str:
    if not value:
        return "none"
    s = value.strip().rstrip("%").replace(",", ".")
    try:
        pct = abs(float(s))
        if pct <= 2:   return "flat"
        if pct <= 8:   return "gentle"
        if pct <= 15:  return "moderate"
        if pct <= 25:  return "steep"
        return "very_steep"
    except ValueError:
        lv = value.lower()
        if lv in ("flat", "level", "no"):            return "flat"
        if lv in ("gentle", "slight", "gradual"):    return "gentle"
        if lv in ("moderate",):                       return "moderate"
        if lv in ("steep", "up", "down", "yes"):     return "steep"
        return "unknown"


# ---------------------------------------------------------------------------
# Zoom-level highway filter (used by bbox query endpoint)
# ---------------------------------------------------------------------------

# Maps minimum zoom → set of highway tags to include at that zoom level.
# At zoom >= 15 everything is shown.
_ZOOM_FILTERS: list[tuple[float, set[str]]] = [
    ( 0, {"motorway", "motorway_link", "trunk", "trunk_link"}),
    ( 9, {"motorway", "motorway_link", "trunk", "trunk_link",
          "primary", "primary_link"}),
    (11, {"motorway", "motorway_link", "trunk", "trunk_link",
          "primary", "primary_link", "secondary", "secondary_link"}),
    (13, {"motorway", "motorway_link", "trunk", "trunk_link",
          "primary", "primary_link", "secondary", "secondary_link",
          "tertiary", "tertiary_link", "unclassified", "residential",
          "track", "path", "cycleway", "footway"}),
]

def highway_filter_for_zoom(zoom: float) -> Optional[set[str]]:
    """Return the set of highway tags to show at this zoom, or None (show all)."""
    if zoom >= 15:
        return None
    result = _ZOOM_FILTERS[0][1]
    for min_zoom, tags in _ZOOM_FILTERS:
        if zoom >= min_zoom:
            result = tags
    return result


# ---------------------------------------------------------------------------
# osmium handlers
# ---------------------------------------------------------------------------

class _WayHandler(osmium.SimpleHandler):
    __slots__ = ("ways", "needed_nodes")

    def __init__(self) -> None:
        super().__init__()
        self.ways: list[dict] = []
        self.needed_nodes: set[int] = set()

    def way(self, w: osmium.Way) -> None:
        hw = w.tags.get("highway")
        if hw not in RELEVANT_HIGHWAY_TAGS:
            return
        nids = [n.ref for n in w.nodes]
        if len(nids) < 2:
            return
        incline_raw = w.tags.get("incline", "")
        self.ways.append({
            "id": w.id,
            "nids": nids,
            "hw": hw,
            "name": w.tags.get("name", ""),
            "oneway": w.tags.get("oneway", "no") in ("yes", "1", "true"),
            "surface": w.tags.get("surface", ""),
            "maxspeed": w.tags.get("maxspeed", ""),
            "sac_scale": w.tags.get("sac_scale", ""),
            "hiking": w.tags.get("hiking", ""),
            "trail_visibility": w.tags.get("trail_visibility", ""),
            "smoothness": w.tags.get("smoothness", ""),
            "tracktype": w.tags.get("tracktype", ""),
            "incline": incline_raw,
            "incline_category": _categorize_incline(incline_raw),
        })
        self.needed_nodes.update(nids)


class _NodeHandler(osmium.SimpleHandler):
    __slots__ = ("needed", "coords")

    def __init__(self, needed: set[int]) -> None:
        super().__init__()
        self.needed = needed
        self.coords: dict[int, tuple[float, float]] = {}

    def node(self, n: osmium.Node) -> None:
        if n.id in self.needed and n.location.valid():
            self.coords[n.id] = (n.location.lon, n.location.lat)


# ---------------------------------------------------------------------------
# Edge builder — returns raw arrays, no Shapely objects
# ---------------------------------------------------------------------------

def _haversine_np(coords: list[tuple[float, float]]) -> float:
    if len(coords) < 2:
        return 0.0
    a = np.radians(np.asarray(coords, dtype=np.float64))
    dlat = np.diff(a[:, 1])
    dlon = np.diff(a[:, 0])
    h = np.sin(dlat / 2)**2 + np.cos(a[:-1, 1]) * np.cos(a[1:, 1]) * np.sin(dlon / 2)**2
    return float(2 * 6_371_000 * np.sum(np.arcsin(np.sqrt(np.clip(h, 0, 1)))))


def _build_edges(
    ways: list[dict],
    node_coords: dict[int, tuple[float, float]],
) -> tuple[np.ndarray, list[list[tuple]], list[dict], dict]:
    """
    Returns:
      bboxes_np       — (N, 4) float32: [minx, miny, maxx, maxy] per edge
      edge_coords     — list of [(lon, lat), …] per edge
      edge_records    — list of {u, v, props} — no geometry objects
      graph_nodes     — {node_id: (lon, lat)} for graph endpoint nodes only
    """
    node_use: dict[int, int] = {}
    for w in ways:
        for nid in w["nids"]:
            node_use[nid] = node_use.get(nid, 0) + 1

    bboxes: list[list[float]] = []
    edge_coords: list[list[tuple[float, float]]] = []
    edge_records: list[dict] = []
    graph_nodes: dict[int, tuple[float, float]] = {}

    for w in ways:
        nids = w["nids"]
        seg_start = 0
        for i in range(1, len(nids)):
            if i != len(nids) - 1 and node_use.get(nids[i], 0) < 2:
                continue
            seg = nids[seg_start : i + 1]
            coords = [node_coords[n] for n in seg if n in node_coords]
            if len(coords) < 2:
                seg_start = i
                continue
            u_id, v_id = seg[0], seg[-1]
            if u_id not in node_coords or v_id not in node_coords:
                seg_start = i
                continue

            lons = [c[0] for c in coords]
            lats = [c[1] for c in coords]
            bboxes.append([min(lons), min(lats), max(lons), max(lats)])
            edge_coords.append(coords)

            graph_nodes[u_id] = node_coords[u_id]
            graph_nodes[v_id] = node_coords[v_id]

            edge_records.append({
                "u": u_id,
                "v": v_id,
                "props": {
                    "highway": w["hw"],
                    "name": w["name"],
                    "surface": w["surface"],
                    "maxspeed": w["maxspeed"],
                    "sac_scale": w["sac_scale"],
                    "hiking": w["hiking"],
                    "trail_visibility": w["trail_visibility"],
                    "smoothness": w["smoothness"],
                    "tracktype": w["tracktype"],
                    "incline": w["incline"],
                    "incline_category": w["incline_category"],
                    "osm_id": w["id"],
                    "length_m": round(_haversine_np(coords), 2),
                    "oneway": w["oneway"],
                },
            })
            seg_start = i

    bboxes_np = np.array(bboxes, dtype=np.float32) if bboxes else np.empty((0, 4), dtype=np.float32)
    return bboxes_np, edge_coords, edge_records, graph_nodes


# ---------------------------------------------------------------------------
# OSMRoadGraph
# ---------------------------------------------------------------------------

class OSMRoadGraph:
    """Two-pass-parsed OSM graph. Stores coords as raw lists (no Shapely)."""

    def __init__(self, pbf_path: str, cache_path: Optional[str] = None) -> None:
        self.pbf_path = pbf_path
        self.cache_path = cache_path or (pbf_path + f".v{CACHE_VERSION}.pkl")
        self._bboxes_np: np.ndarray = np.empty((0, 4), dtype=np.float32)
        self._edge_coords: list[list[tuple[float, float]]] = []
        self._edge_records: list[dict] = []
        self._node_coords: dict[int, tuple[float, float]] = {}
        self._index: SpatialIndex = SpatialIndex()
        self._graph = None  # NetworkX built lazily

    @property
    def graph(self):
        if self._graph is None:
            import networkx as nx
            from shapely.geometry import LineString
            G = nx.MultiDiGraph()
            for i, r in enumerate(self._edge_records):
                u, v = r["u"], r["v"]
                oneway = r["props"].get("oneway", False)
                if u in self._node_coords:
                    G.add_node(u, pos=self._node_coords[u])
                if v in self._node_coords:
                    G.add_node(v, pos=self._node_coords[v])
                kw = {k: val for k, val in r["props"].items() if k != "oneway"}
                kw["geometry"] = LineString(self._edge_coords[i])
                G.add_edge(u, v, **kw)
                if not oneway:
                    G.add_edge(v, u, **kw)
            self._graph = G
        return self._graph

    def load(self, progress_callback=None) -> None:
        cb = progress_callback or (lambda _: None)
        if os.path.exists(self.cache_path):
            cb("Loading from cache…")
            self._load_cache()
        else:
            cb("Pass 1/2: scanning ways…")
            self._parse(cb)
            cb("Saving cache…")
            self._save_cache()

        cb("Building spatial index…")
        self._index.build_from_array(self._bboxes_np)
        cb(f"Ready — {len(self._edge_records):,} edges, index: {self._index.backend}")

    def _parse(self, cb) -> None:
        wh = _WayHandler()
        wh.apply_file(self.pbf_path, locations=False)
        cb(f"Pass 2/2: loading {len(wh.needed_nodes):,} node coordinates…")
        nh = _NodeHandler(wh.needed_nodes)
        nh.apply_file(self.pbf_path, locations=True)
        cb(f"Building edges from {len(wh.ways):,} ways…")
        self._bboxes_np, self._edge_coords, self._edge_records, self._node_coords = \
            _build_edges(wh.ways, nh.coords)

    def _save_cache(self) -> None:
        with open(self.cache_path, "wb") as f:
            pickle.dump({
                "version": CACHE_VERSION,
                "bboxes_np": self._bboxes_np,
                "edge_coords": self._edge_coords,
                "edge_records": self._edge_records,
                "node_coords": self._node_coords,
            }, f, protocol=pickle.HIGHEST_PROTOCOL)

    def _load_cache(self) -> None:
        with open(self.cache_path, "rb") as f:
            data = pickle.load(f)
        if data.get("version") != CACHE_VERSION:
            os.remove(self.cache_path)
            self._parse(lambda _: None)
            self._save_cache()
            return
        self._bboxes_np    = data["bboxes_np"]
        self._edge_coords  = data["edge_coords"]
        self._edge_records = data["edge_records"]
        self._node_coords  = data["node_coords"]

    def query_bbox(
        self,
        west: float, south: float, east: float, north: float,
        zoom: Optional[float] = None,
    ) -> list[dict]:
        indices = self._index.query(west, south, east, north)
        hw_filter = highway_filter_for_zoom(zoom) if zoom is not None else None
        result = []
        for i in indices:
            r = self._edge_records[i]
            if hw_filter is not None and r["props"].get("highway") not in hw_filter:
                continue
            result.append({"coords": self._edge_coords[i], "props": r["props"]})
        return result

    def query_nodes_bbox(self, west, south, east, north) -> list:
        return [
            (nid, pos)
            for nid, pos in self._node_coords.items()
            if west <= pos[0] <= east and south <= pos[1] <= north
        ]
