"""FastAPI backend for the Road Graph Quality Analyser."""

from __future__ import annotations

import math
import os
import subprocess
import threading
import uuid
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Query, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from starlette.middleware.gzip import GZipMiddleware

from analysis import analyse_bbox, analyse_grid, compare_graphs
from graph_loader import GraphRegistry

# ---------------------------------------------------------------------------
# App + registry
# ---------------------------------------------------------------------------

app = FastAPI(title="Road Graph Quality Analyser", version="1.0.0")

app.add_middleware(GZipMiddleware, minimum_size=1000)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

registry = GraphRegistry()

# ---------------------------------------------------------------------------
# Load-status tracking (main PBF + per-upload jobs)
# ---------------------------------------------------------------------------

# Main PBF status (set at startup via PBF_PATH env var)
_main_status: dict = {"state": "idle", "message": "", "graph_id": None}

# Per-upload job statuses keyed by job_id
_upload_jobs: dict[str, dict] = {}

UPLOAD_DIR = Path("/tmp/road_graph_uploads")
UPLOAD_DIR.mkdir(exist_ok=True)


def _load_pkl_job(pkl_path: str, graph_name: str, job_id: str) -> None:
    """Background thread: load a pickle cache and update job status."""
    _upload_jobs[job_id] = {"state": "loading", "message": "Loading pickle cache…", "graph_id": None}
    try:
        def cb(msg: str) -> None:
            _upload_jobs[job_id]["message"] = msg

        gid = registry.register_pkl(graph_name, pkl_path, progress_callback=cb)
        _upload_jobs[job_id] = {"state": "ready", "message": "Loaded", "graph_id": gid}
    except Exception as exc:
        _upload_jobs[job_id] = {"state": "error", "message": str(exc), "graph_id": None}


def _load_pbf_job(pbf_path: str, graph_name: str, job_id: str, bbox_str: Optional[str] = None) -> None:
    """Background thread: optionally extract bbox, then parse PBF and update job status."""
    _upload_jobs[job_id] = {"state": "loading", "message": "Starting PBF parse…", "graph_id": None}
    try:
        def cb(msg: str) -> None:
            _upload_jobs[job_id]["message"] = msg

        actual_path = pbf_path
        if bbox_str:
            cb(f"Extracting bbox {bbox_str} with osmium…")
            filtered_path = pbf_path + ".filtered.pbf"
            result = subprocess.run(
                ["osmium", "extract", "--bbox", bbox_str, pbf_path,
                 "-o", filtered_path, "--overwrite"],
                capture_output=True, text=True, timeout=300,
            )
            if result.returncode == 0:
                actual_path = filtered_path
                cb("Bbox extracted — starting parse…")
            else:
                cb(f"osmium extract failed ({result.stderr[:80].strip()}), parsing full file…")

        gid = registry.register_osm(
            actual_path,
            graph_id=job_id,
            name=graph_name,
            progress_callback=cb,
        )
        _upload_jobs[job_id] = {"state": "ready", "message": "Loaded", "graph_id": gid}
    except Exception as exc:
        _upload_jobs[job_id] = {"state": "error", "message": str(exc), "graph_id": None}


def _start_pbf_load(pbf_path: str, graph_name: str, job_id: str, bbox_str: Optional[str] = None) -> None:
    t = threading.Thread(target=_load_pbf_job, args=(pbf_path, graph_name, job_id, bbox_str), daemon=True)
    t.start()


@app.on_event("startup")
def startup_event() -> None:
    global _main_status
    pbf_path = os.environ.get("PBF_PATH")
    bbox_str = os.environ.get("BBOX")  # Optional: "west,south,east,north"
    if pbf_path:
        job_id = "osm"
        _upload_jobs[job_id] = {"state": "loading", "message": "Starting…", "graph_id": None}
        _start_pbf_load(pbf_path, Path(pbf_path).name, job_id, bbox_str=bbox_str)
        _main_status = _upload_jobs[job_id]
    else:
        _main_status = {
            "state": "no_pbf",
            "message": "No PBF set. Drop a .osm.pbf or .geojson file.",
            "graph_id": None,
        }


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _geojson_from_records(records: list[dict]) -> dict:
    features = []
    for r in records:
        features.append({
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": r["coords"]},
            "properties": r["props"],
        })
    return {"type": "FeatureCollection", "features": features}


def _geojson_nodes(nodes: list[tuple]) -> dict:
    features = []
    for nid, (lon, lat) in nodes:
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [lon, lat]},
                "properties": {"node_id": nid},
            }
        )
    return {"type": "FeatureCollection", "features": features}


def _parse_bbox(bbox: str) -> tuple[float, float, float, float]:
    try:
        parts = [float(x) for x in bbox.split(",")]
        assert len(parts) == 4
        return tuple(parts)
    except Exception:
        raise HTTPException(400, "bbox must be west,south,east,north")


def _tile_to_bbox(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    """Convert Web Mercator tile coordinates to WGS84 (west, south, east, north)."""
    n = 2 ** z
    west = x / n * 360.0 - 180.0
    east = (x + 1) / n * 360.0 - 180.0
    north = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
    south = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + 1) / n))))
    return west, south, east, north


def _mvt_prop_value(value):
    """Return an MVT-safe scalar value or None to drop unsupported types."""
    if isinstance(value, (str, bool, int, float)):
        if isinstance(value, float) and (math.isnan(value) or math.isinf(value)):
            return None
        return value
    return str(value) if value is not None else None


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/status")
def get_status() -> dict:
    """Main PBF status (for initial startup load)."""
    if "osm" in _upload_jobs:
        return _upload_jobs["osm"]
    return _main_status


@app.get("/api/debug")
def get_debug() -> dict:
    """Show all job statuses and registered graphs — useful for diagnosing load issues."""
    return {
        "jobs": dict(_upload_jobs),
        "graphs": registry.list_graphs(),
        "main_status": _main_status,
    }


@app.get("/api/upload/{job_id}/status")
def get_upload_status(job_id: str) -> dict:
    """Poll status of a specific upload/parse job."""
    job = _upload_jobs.get(job_id)
    if job is None:
        raise HTTPException(404, "Job not found")
    return job


@app.get("/api/graphs")
def list_graphs() -> dict:
    return {"graphs": registry.list_graphs()}


@app.post("/api/graphs/upload")
async def upload_graph(
    file: UploadFile = File(...),
    bbox: Optional[str] = Query(None),
) -> dict:
    name = file.filename or "unknown"
    is_pbf = name.endswith(".osm.pbf") or name.endswith(".pbf")
    is_geojson = name.endswith(".geojson") or name.endswith(".json")
    is_pkl = name.endswith(".pkl")

    if not is_pbf and not is_geojson and not is_pkl:
        raise HTTPException(400, "Only .osm.pbf, .pkl, or .geojson files are accepted")

    # Stream to disk in chunks (PBF files can be large)
    job_id = str(uuid.uuid4())
    tmp_path = UPLOAD_DIR / f"{job_id}_{name}"

    chunk_size = 1024 * 1024  # 1 MB
    with open(tmp_path, "wb") as f:
        while True:
            chunk = await file.read(chunk_size)
            if not chunk:
                break
            f.write(chunk)

    if is_pbf:
        # Parse in background (with optional bbox extraction), return job_id for polling
        _start_pbf_load(str(tmp_path), name, job_id, bbox_str=bbox)
        return {"job_id": job_id, "name": name, "type": "pbf"}
    elif is_pkl:
        # Load pickle cache in background (spatial index build takes a moment)
        t = threading.Thread(target=_load_pkl_job, args=(str(tmp_path), name, job_id), daemon=True)
        t.start()
        return {"job_id": job_id, "name": name, "type": "pkl"}
    else:
        # GeoJSON: load synchronously (fast)
        try:
            gid = registry.register_geojson(name, str(tmp_path))
        except Exception as exc:
            raise HTTPException(500, f"Failed to load graph: {exc}")
        return {"job_id": job_id, "graph_id": gid, "name": name, "type": "geojson"}


@app.get("/api/graph/{graph_id}/tiles/{z}/{x}/{y}.pbf")
def get_tile(graph_id: str, z: int, x: int, y: int) -> Response:
    """Serve a MapBox Vector Tile for the given graph and tile coordinates."""
    from mapbox_vector_tile import encode as mvt_encode

    g = registry.get(graph_id)
    if g is None:
        raise HTTPException(404, "Graph not found")

    west, south, east, north = _tile_to_bbox(z, x, y)
    records = g.query_bbox(west, south, east, north, zoom=float(z))

    features = []
    for r in records:
        coords = r["coords"]
        if len(coords) < 2:
            continue

        # Skip malformed coordinates that would break MVT encoding.
        clean_coords = []
        for lon, lat in coords:
            if any(math.isnan(v) or math.isinf(v) for v in (lon, lat)):
                clean_coords = []
                break
            clean_coords.append([float(lon), float(lat)])
        if len(clean_coords) < 2:
            continue

        # MVT properties must be scalar; drop empty/invalid values and stringify unknown types.
        props = {}
        for k, v in r["props"].items():
            if v is None or v == "":
                continue
            safe_v = _mvt_prop_value(v)
            if safe_v is not None:
                props[k] = safe_v

        features.append(
            {
                "geometry": {"type": "LineString", "coordinates": clean_coords},
                "properties": props,
            }
        )

    # mapbox-vector-tile changed encode() signatures across major versions.
    # Try the modern API first, then fall back to legacy-compatible forms.
    try:
        tile_data = mvt_encode(
            {"name": "road-graph", "features": features},
            default_options={"quantize_bounds": (west, south, east, north), "extents": 4096},
        )
    except TypeError:
        try:
            tile_data = mvt_encode(
                {"road-graph": features},
                quantize_bounds=(west, south, east, north),
                extents=4096,
            )
        except Exception as exc:
            raise HTTPException(500, f"Tile encode failed (legacy fallback): {exc}")
    except Exception as exc:
        raise HTTPException(500, f"Tile encode failed: {exc}")

    return Response(
        content=tile_data,
        media_type="application/x-protobuf",
        headers={"Cache-Control": "public, max-age=3600"},
    )


@app.get("/api/graph/{graph_id}/edges")
def get_edges(
    graph_id: str,
    bbox: str = Query(...),
    zoom: Optional[float] = Query(None),
) -> dict:
    g = registry.get(graph_id)
    if g is None:
        raise HTTPException(404, "Graph not found")
    west, south, east, north = _parse_bbox(bbox)
    return _geojson_from_records(g.query_bbox(west, south, east, north, zoom=zoom))


@app.get("/api/graph/{graph_id}/nodes")
def get_nodes(graph_id: str, bbox: str = Query(...)) -> dict:
    g = registry.get(graph_id)
    if g is None:
        raise HTTPException(404, "Graph not found")
    west, south, east, north = _parse_bbox(bbox)
    return _geojson_nodes(g.query_nodes_bbox(west, south, east, north))


@app.get("/api/graph/{graph_id}/analysis")
def get_analysis(graph_id: str, bbox: str = Query(...)) -> dict:
    g = registry.get(graph_id)
    if g is None:
        raise HTTPException(404, "Graph not found")
    west, south, east, north = _parse_bbox(bbox)
    records = g.query_bbox(west, south, east, north)
    nx_graph = getattr(g, "graph", None)
    return analyse_bbox(records, west, south, east, north, graph=nx_graph)


@app.get("/api/graph/{graph_id}/analysis/grid")
def get_analysis_grid(
    graph_id: str,
    bbox: str = Query(...),
    resolution: int = Query(20, ge=5, le=50),
) -> dict:
    g = registry.get(graph_id)
    if g is None:
        raise HTTPException(404, "Graph not found")
    west, south, east, north = _parse_bbox(bbox)
    records = g.query_bbox(west, south, east, north)
    return analyse_grid(records, west, south, east, north, resolution=resolution)


@app.get("/api/compare")
def compare(
    graph_a: str = Query(...),
    graph_b: str = Query(...),
    bbox: str = Query(...),
    tolerance_m: float = Query(15.0),
) -> dict:
    ga = registry.get(graph_a)
    gb = registry.get(graph_b)
    if ga is None or gb is None:
        raise HTTPException(404, "One or both graphs not found")
    west, south, east, north = _parse_bbox(bbox)
    records_a = ga.query_bbox(west, south, east, north)
    records_b = gb.query_bbox(west, south, east, north)
    return compare_graphs(records_a, records_b, tolerance_m=tolerance_m)
