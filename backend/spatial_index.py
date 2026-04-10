"""
Spatial index for fast bounding-box queries over road graph edges.

Tries GPU (cudf/cupy) first; falls back to numpy STRtree automatically.
"""
from __future__ import annotations

import numpy as np
from typing import Optional

try:
    import cudf
    import cupy as cp
    _GPU = True
except ImportError:
    _GPU = False


class SpatialIndex:
    """
    Stores edge bounding boxes and answers bbox-intersection queries.

    GPU path  : vectorised comparison on GPU via cudf — O(n) but parallelised
    CPU path  : numpy vectorised comparison — same algorithm, no GPU overhead
    """

    def __init__(self) -> None:
        self._bboxes_np: Optional[np.ndarray] = None   # (N, 4) float32: minx miny maxx maxy
        self._bboxes_gpu = None                         # cudf.DataFrame version
        self._use_gpu = False

    def build(self, geometries: list) -> None:
        """Build index from a list of Shapely geometries."""
        if not geometries:
            self._bboxes_np = np.empty((0, 4), dtype=np.float32)
            return
        bboxes = np.array([g.bounds for g in geometries], dtype=np.float32)
        self._init_from_array(bboxes)

    def build_from_array(self, bboxes: np.ndarray) -> None:
        """Fast init from a pre-computed (N, 4) float32 bbox array.
        Skips iterating over Shapely geometries — used when loading from cache.
        """
        self._init_from_array(bboxes)

    def _init_from_array(self, bboxes: np.ndarray) -> None:
        self._bboxes_np = bboxes
        if _GPU:
            try:
                self._bboxes_gpu = cudf.DataFrame(
                    {
                        "minx": cudf.Series(bboxes[:, 0]),
                        "miny": cudf.Series(bboxes[:, 1]),
                        "maxx": cudf.Series(bboxes[:, 2]),
                        "maxy": cudf.Series(bboxes[:, 3]),
                    }
                )
                self._use_gpu = True
            except Exception as exc:
                print(f"[spatial_index] GPU init failed ({exc}), using CPU")
                self._use_gpu = False

    def query(self, west: float, south: float, east: float, north: float) -> np.ndarray:
        """Return array of indices whose bbox overlaps the query rectangle."""
        if self._bboxes_np is None or len(self._bboxes_np) == 0:
            return np.array([], dtype=np.int64)

        if self._use_gpu:
            return self._query_gpu(west, south, east, north)
        return self._query_cpu(west, south, east, north)

    def _query_cpu(self, west, south, east, north) -> np.ndarray:
        b = self._bboxes_np
        mask = (b[:, 0] <= east) & (b[:, 2] >= west) & (b[:, 1] <= north) & (b[:, 3] >= south)
        return np.where(mask)[0]

    def _query_gpu(self, west, south, east, north) -> np.ndarray:
        b = self._bboxes_gpu
        mask = (b["minx"] <= east) & (b["maxx"] >= west) & (b["miny"] <= north) & (b["maxy"] >= south)
        # Transfer result index back to CPU
        return mask.to_pandas()[mask.to_pandas()].index.to_numpy()

    @property
    def backend(self) -> str:
        return "gpu (cudf)" if self._use_gpu else "cpu (numpy)"
