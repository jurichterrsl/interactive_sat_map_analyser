"""Registry of available road graph sources (OSM PBF + uploaded GeoJSON)."""

from __future__ import annotations

import json
import math
import uuid
from typing import Optional

import numpy as np
from shapely.geometry import LineString, MultiLineString, shape, box
from shapely.strtree import STRtree

from osm_parser import OSMRoadGraph
from spatial_index import SpatialIndex


class GeoJSONGraph:
    """A road graph loaded from a GeoJSON file. Uses same coord-list format."""

    def __init__(self, name: str, geojson_path: str) -> None:
        self.name = name
        self.graph_id = str(uuid.uuid4())
        self.geojson_path = geojson_path
        self._bboxes_np: np.ndarray = np.empty((0, 4), dtype=np.float32)
        self._edge_coords: list[list[tuple]] = []
        self._edge_records: list[dict] = []
        self._index: SpatialIndex = SpatialIndex()
        self._node_coords: dict = {}

    def load(self) -> None:
        with open(self.geojson_path) as f:
            fc = json.load(f)

        bboxes = []
        for feat in fc.get("features", []):
            geom = shape(feat["geometry"])
            props = feat.get("properties") or {}
            lines: list[LineString] = []
            if isinstance(geom, LineString):
                lines = [geom]
            elif isinstance(geom, MultiLineString):
                lines = list(geom.geoms)

            for line in lines:
                coords = list(line.coords)
                if len(coords) < 2:
                    continue
                lons = [c[0] for c in coords]
                lats = [c[1] for c in coords]
                bboxes.append([min(lons), min(lats), max(lons), max(lats)])
                self._edge_coords.append([(c[0], c[1]) for c in coords])
                self._edge_records.append({
                    "u": None, "v": None,
                    "props": {**props, "length_m": _haversine_length(coords)},
                })

        self._bboxes_np = np.array(bboxes, dtype=np.float32) if bboxes else np.empty((0, 4), dtype=np.float32)
        self._index.build_from_array(self._bboxes_np)

    def query_bbox(self, west, south, east, north, zoom=None) -> list[dict]:
        indices = self._index.query(west, south, east, north)
        return [
            {"coords": self._edge_coords[i], "props": self._edge_records[i]["props"]}
            for i in indices
        ]

    def query_nodes_bbox(self, west, south, east, north) -> list:
        return []


def _haversine_length(coords: list) -> float:
    total = 0.0
    for (lon1, lat1), (lon2, lat2) in zip(coords, coords[1:]):
        R = 6_371_000
        phi1, phi2 = math.radians(lat1), math.radians(lat2)
        dphi = math.radians(lat2 - lat1)
        dlam = math.radians(lon2 - lon1)
        a = math.sin(dphi / 2)**2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2)**2
        total += 2 * R * math.asin(math.sqrt(a))
    return round(total, 2)


class GraphRegistry:
    def __init__(self) -> None:
        self._graphs: dict[str, OSMRoadGraph | GeoJSONGraph] = {}
        self._meta: dict[str, dict] = {}

    def register_osm(self, pbf_path: str, graph_id: Optional[str] = None,
                     name: str = "OSM Road Graph", progress_callback=None) -> str:
        if graph_id is None:
            graph_id = str(uuid.uuid4())
        g = OSMRoadGraph(pbf_path)
        g.load(progress_callback=progress_callback)
        self._graphs[graph_id] = g
        self._meta[graph_id] = {
            "id": graph_id, "name": name, "type": "osm_pbf",
            "source": pbf_path,
            "node_count": len(g._node_coords),
            "edge_count": len(g._edge_records),
        }
        return graph_id

    def register_pkl(self, name: str, pkl_path: str, progress_callback=None) -> str:
        """Load a pre-built pickle cache directly — skips all OSM parsing."""
        import pickle as _pickle
        from osm_parser import CACHE_VERSION
        cb = progress_callback or (lambda _: None)

        cb("Loading pickle cache…")
        with open(pkl_path, "rb") as f:
            data = _pickle.load(f)

        if data.get("version") != CACHE_VERSION:
            raise ValueError(
                f"Cache version mismatch: file has v{data.get('version')}, "
                f"expected v{CACHE_VERSION}. Re-parse the .osm.pbf to regenerate."
            )

        # Populate an OSMRoadGraph without touching any PBF file
        g = OSMRoadGraph.__new__(OSMRoadGraph)
        g.pbf_path = pkl_path
        g.cache_path = pkl_path
        g._bboxes_np   = data["bboxes_np"]
        g._edge_coords = data["edge_coords"]
        g._edge_records = data["edge_records"]
        g._node_coords = data["node_coords"]
        g._graph = None
        g._index = SpatialIndex()

        cb("Building spatial index…")
        g._index.build_from_array(g._bboxes_np)

        gid = str(uuid.uuid4())
        self._graphs[gid] = g
        self._meta[gid] = {
            "id": gid, "name": name, "type": "pkl",
            "source": pkl_path,
            "node_count": len(g._node_coords),
            "edge_count": len(g._edge_records),
        }
        cb(f"Ready — {len(g._edge_records):,} edges")
        return gid

    def register_geojson(self, name: str, geojson_path: str) -> str:
        g = GeoJSONGraph(name, geojson_path)
        g.load()
        gid = g.graph_id
        self._graphs[gid] = g
        self._meta[gid] = {
            "id": gid, "name": name, "type": "geojson",
            "source": geojson_path,
            "node_count": 0,
            "edge_count": len(g._edge_records),
        }
        return gid

    def list_graphs(self) -> list[dict]:
        return list(self._meta.values())

    def get(self, graph_id: str) -> Optional[OSMRoadGraph | GeoJSONGraph]:
        return self._graphs.get(graph_id)

    def get_meta(self, graph_id: str) -> Optional[dict]:
        return self._meta.get(graph_id)
