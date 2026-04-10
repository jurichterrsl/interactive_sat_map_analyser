"""Quality metrics for road graphs."""

from __future__ import annotations

import math
from collections import Counter
from typing import Any, Optional

import networkx as nx
import numpy as np
from shapely.geometry import LineString, box, Point


# ---------------------------------------------------------------------------
# Metric helpers
# ---------------------------------------------------------------------------


def _angle_between_lines(l1: LineString, l2: LineString, at_node: str = "end") -> float:
    """Return angle in degrees between the end of l1 and start of l2."""
    c1 = list(l1.coords)
    c2 = list(l2.coords)
    if at_node == "end":
        v1 = (c1[-1][0] - c1[-2][0], c1[-1][1] - c1[-2][1])
    else:
        v1 = (c1[0][0] - c1[1][0], c1[0][1] - c1[1][1])
    v2 = (c2[1][0] - c2[0][0], c2[1][1] - c2[0][1])
    dot = v1[0] * v2[0] + v1[1] * v2[1]
    mag1 = math.hypot(*v1)
    mag2 = math.hypot(*v2)
    if mag1 == 0 or mag2 == 0:
        return 180.0
    cos_a = max(-1.0, min(1.0, dot / (mag1 * mag2)))
    return math.degrees(math.acos(cos_a))


def _haversine(lon1, lat1, lon2, lat2) -> float:
    R = 6_371_000
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2) ** 2
    return 2 * R * math.asin(math.sqrt(a))


def _bbox_area_km2(west, south, east, north) -> float:
    width_m = _haversine(west, south, east, south)
    height_m = _haversine(west, south, west, north)
    return (width_m * height_m) / 1e6


# ---------------------------------------------------------------------------
# Core analysis functions
# ---------------------------------------------------------------------------


def analyse_edges(edge_records: list[dict], graph: Optional[nx.MultiDiGraph] = None) -> dict:
    """Compute quality metrics for a set of edge records."""
    if not edge_records:
        return _empty_metrics()

    lengths = [r["props"].get("length_m", 0) for r in edge_records]
    highway_counts: Counter = Counter()
    for r in edge_records:
        hw = r["props"].get("highway", "unknown")
        highway_counts[hw] += 1

    # Dead ends: degree-1 nodes (only from graph, if available)
    dead_end_count = 0
    dead_end_positions: list[list[float]] = []
    component_count = 1
    largest_component_ratio = 1.0

    if graph is not None and graph.number_of_nodes() > 0:
        undirected = graph.to_undirected()
        components = list(nx.connected_components(undirected))
        component_count = len(components)
        node_count = graph.number_of_nodes()
        largest_component_ratio = max(len(c) for c in components) / node_count if node_count else 1.0

        for nid, deg in undirected.degree():
            if deg == 1:
                pos = graph.nodes[nid].get("pos")
                if pos:
                    dead_end_positions.append(list(pos))
                    dead_end_count += 1

    # Sharp angles (< 15°) — sample from edge endpoint pairs
    sharp_angle_count = 0

    total_length_m = sum(lengths)
    n = len(lengths)

    return {
        "edge_count": n,
        "total_length_km": round(total_length_m / 1000, 2),
        "length_stats": {
            "min_m": round(min(lengths), 1),
            "max_m": round(max(lengths), 1),
            "mean_m": round(sum(lengths) / n, 1),
            "median_m": round(float(np.median(lengths)), 1),
        },
        "highway_distribution": dict(highway_counts.most_common()),
        "connectivity": {
            "component_count": component_count,
            "largest_component_ratio": round(largest_component_ratio, 4),
        },
        "dead_ends": {
            "count": dead_end_count,
            "positions": dead_end_positions[:200],  # cap for API response size
        },
        "sharp_angle_count": sharp_angle_count,
    }


def analyse_bbox(
    edge_records: list[dict],
    west: float,
    south: float,
    east: float,
    north: float,
    graph: Optional[nx.MultiDiGraph] = None,
) -> dict:
    """Analyse edges + compute density metrics for a bounding box."""
    metrics = analyse_edges(edge_records, graph)
    area_km2 = _bbox_area_km2(west, south, east, north)
    metrics["area_km2"] = round(area_km2, 4)
    if area_km2 > 0:
        metrics["edge_density_per_km2"] = round(metrics["edge_count"] / area_km2, 2)
        metrics["length_density_km_per_km2"] = round(metrics["total_length_km"] / area_km2, 2)
    else:
        metrics["edge_density_per_km2"] = 0
        metrics["length_density_km_per_km2"] = 0
    return metrics


def analyse_grid(
    edge_records: list[dict],
    west: float,
    south: float,
    east: float,
    north: float,
    resolution: int = 20,
) -> dict:
    """Divide bbox into resolution×resolution cells; compute per-cell metrics."""
    lon_step = (east - west) / resolution
    lat_step = (north - south) / resolution

    cells: list[dict] = []

    for row in range(resolution):
        for col in range(resolution):
            cell_west = west + col * lon_step
            cell_east = cell_west + lon_step
            cell_south = south + row * lat_step
            cell_north = cell_south + lat_step

            cell_box = box(cell_west, cell_south, cell_east, cell_north)
            cell_edges = [
                r for r in edge_records if r["geom"].intersects(cell_box)
            ]

            edge_count = len(cell_edges)
            total_length = sum(r["props"].get("length_m", 0) for r in cell_edges)
            area_km2 = _bbox_area_km2(cell_west, cell_south, cell_east, cell_north)
            density = total_length / 1000 / area_km2 if area_km2 > 0 else 0

            hw_counts: Counter = Counter(
                r["props"].get("highway", "unknown") for r in cell_edges
            )

            cells.append(
                {
                    "row": row,
                    "col": col,
                    "bbox": [cell_west, cell_south, cell_east, cell_north],
                    "center": [
                        round((cell_west + cell_east) / 2, 6),
                        round((cell_south + cell_north) / 2, 6),
                    ],
                    "edge_count": edge_count,
                    "total_length_km": round(total_length / 1000, 3),
                    "length_density_km_per_km2": round(density, 2),
                    "highway_distribution": dict(hw_counts),
                }
            )

    # Normalize density to [0, 1] for heatmap
    densities = [c["length_density_km_per_km2"] for c in cells]
    max_density = max(densities) if densities else 1.0
    for c in cells:
        c["density_normalized"] = (
            round(c["length_density_km_per_km2"] / max_density, 4) if max_density > 0 else 0
        )

    return {
        "resolution": resolution,
        "cells": cells,
        "max_density_km_per_km2": round(max_density, 2),
    }


def _empty_metrics() -> dict:
    return {
        "edge_count": 0,
        "total_length_km": 0,
        "length_stats": {"min_m": 0, "max_m": 0, "mean_m": 0, "median_m": 0},
        "highway_distribution": {},
        "connectivity": {"component_count": 0, "largest_component_ratio": 0},
        "dead_ends": {"count": 0, "positions": []},
        "sharp_angle_count": 0,
        "area_km2": 0,
        "edge_density_per_km2": 0,
        "length_density_km_per_km2": 0,
    }


def compare_graphs(
    records_a: list[dict],
    records_b: list[dict],
    tolerance_m: float = 15.0,
) -> dict:
    """
    Spatial diff between two graphs.
    Returns sets of edges unique to A, unique to B, and shared.
    Matching is approximate: an edge in A is 'shared' if its midpoint is
    within tolerance_m of any edge in B.
    """
    from shapely.strtree import STRtree

    geoms_b = [r["geom"] for r in records_b]
    if not geoms_b:
        return {
            "only_in_a": len(records_a),
            "only_in_b": 0,
            "shared": 0,
        }

    tree_b = STRtree(geoms_b)

    # Degrees tolerance (rough)
    deg_tol = tolerance_m / 111_000

    only_a, shared = 0, 0
    for r in records_a:
        mid = r["geom"].interpolate(0.5, normalized=True)
        candidates = tree_b.query(mid.buffer(deg_tol), predicate="intersects")
        if len(candidates) > 0:
            shared += 1
        else:
            only_a += 1

    geoms_a = [r["geom"] for r in records_a]
    tree_a = STRtree(geoms_a) if geoms_a else None
    only_b = 0
    for r in records_b:
        mid = r["geom"].interpolate(0.5, normalized=True)
        candidates = tree_a.query(mid.buffer(deg_tol), predicate="intersects") if tree_a else []
        if len(candidates) == 0:
            only_b += 1

    return {
        "only_in_a": only_a,
        "only_in_b": only_b,
        "shared": shared,
        "total_a": len(records_a),
        "total_b": len(records_b),
        "jaccard": round(shared / (only_a + only_b + shared), 4) if (only_a + only_b + shared) > 0 else 0,
    }
