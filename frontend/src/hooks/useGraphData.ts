import { useEffect, useRef, useState } from "react";
import { fetchEdges } from "../lib/api";
import type { BBox } from "../types";

const DEBOUNCE_MS = 300;

/**
 * Fetches edges for the current viewport (bbox + zoom).
 *
 * Uses a string key so identical viewports don't re-fetch, and object
 * reference changes to bbox don't cause spurious re-requests.
 */
export function useGraphData(
  graphId: string | null,
  bbox: BBox | null,
  zoom: number,
) {
  const [edges, setEdges] = useState<GeoJSON.FeatureCollection | null>(null);
  const [loading, setLoading] = useState(false);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastKeyRef = useRef<string>("");

  useEffect(() => {
    if (!graphId || !bbox) return;

    // Round to ~100 m precision to avoid refetching on sub-pixel pan jitter
    const key = [
      graphId,
      bbox.west.toFixed(3),
      bbox.south.toFixed(3),
      bbox.east.toFixed(3),
      bbox.north.toFixed(3),
      zoom.toFixed(0),
    ].join("|");

    if (key === lastKeyRef.current) return;
    lastKeyRef.current = key;

    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(async () => {
      if (abortRef.current) abortRef.current.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      try {
        const data = await fetchEdges(graphId, bbox, zoom);
        if (!ctrl.signal.aborted) setEdges(data);
      } catch {
        // aborted or network error — keep previous data visible
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, DEBOUNCE_MS);
  }, [graphId, bbox, zoom]);

  return { edges, loading };
}
