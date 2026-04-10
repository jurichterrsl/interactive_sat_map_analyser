import { useCallback, useEffect, useRef, useState } from "react";
import { fetchAnalysis, fetchGrid } from "../lib/api";
import type { AnalysisResult, BBox, GridResult } from "../types";

const DEBOUNCE_MS = 400;

export function useAnalysis(graphId: string | null, bbox: BBox | null) {
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [grid, setGrid] = useState<GridResult | null>(null);
  const [loading, setLoading] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetch = useCallback(
    (includeGrid = false, resolution = 20) => {
      if (!graphId || !bbox) return;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(async () => {
        setLoading(true);
        try {
          const promises: Promise<unknown>[] = [fetchAnalysis(graphId, bbox)];
          if (includeGrid) promises.push(fetchGrid(graphId, bbox, resolution));
          const [a, g] = await Promise.all(promises);
          setAnalysis(a as AnalysisResult);
          if (includeGrid) setGrid(g as GridResult);
        } catch {
          // ignore
        } finally {
          setLoading(false);
        }
      }, DEBOUNCE_MS);
    },
    [graphId, bbox]
  );

  useEffect(() => {
    fetch();
  }, [fetch]);

  return { analysis, grid, loading, refetch: fetch };
}
