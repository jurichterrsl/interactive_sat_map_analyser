import { useCallback, useEffect, useState } from "react";
import { MapView } from "./components/MapView";
import { LayerSwitcher } from "./components/LayerSwitcher";
import { GraphSelector } from "./components/GraphSelector";
import { AnalysisPanel } from "./components/AnalysisPanel";
import { Legend } from "./components/Legend";
import { fetchGraphs, fetchStatus, fetchAnalysis, fetchGrid, fetchCompare } from "./lib/api";
import type {
  AnalysisResult,
  BaseLayer,
  BBox,
  CompareResult,
  EdgeColorMode,
  GraphMeta,
  GridResult,
  LoadState,
} from "./types";

export default function App() {
  // ---------- server state ----------
  const [loadState, setLoadState] = useState<LoadState>("idle");
  const [loadMessage, setLoadMessage] = useState("");
  const [graphs, setGraphs] = useState<GraphMeta[]>([]);

  // ---------- selection ----------
  const [primaryId, setPrimaryId] = useState<string | null>(null);
  const [secondaryId, setSecondaryId] = useState<string | null>(null);
  const [baseLayer, setBaseLayer] = useState<BaseLayer>("satellite");
  const [colorMode, setColorMode] = useState<EdgeColorMode>("highway");
  const [showNodes, setShowNodes] = useState(false);
  const [compareMode, setCompareMode] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [heatmapOpacity, setHeatmapOpacity] = useState(0.5);
  const [panelOpen, setPanelOpen] = useState(true);

  // ---------- map viewport (used by analysis panel only) ----------
  const [bbox, setBBox] = useState<BBox | null>(null);
  const [zoom, setZoom] = useState(12);

  // ---------- analysis ----------
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [secondaryAnalysis, setSecondaryAnalysis] = useState<AnalysisResult | null>(null);
  const [grid, setGrid] = useState<GridResult | null>(null);
  const [compareResult, setCompareResult] = useState<CompareResult | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisDirty, setAnalysisDirty] = useState(true);

  const refreshAnalysis = useCallback(() => {
    if (!primaryId || !bbox) return;
    (async () => {
      setAnalysisLoading(true);
      try {
        const promises: Promise<unknown>[] = [fetchAnalysis(primaryId, bbox)];
        if (showHeatmap) promises.push(fetchGrid(primaryId, bbox, 20));
        if (compareMode && secondaryId) {
          promises.push(fetchAnalysis(secondaryId, bbox));
          promises.push(fetchCompare(primaryId, secondaryId, bbox));
        }
        const [a, ...rest] = await Promise.all(promises);
        setAnalysis(a as AnalysisResult);
        let idx = 0;
        if (showHeatmap) { setGrid(rest[idx++] as GridResult); } else { setGrid(null); }
        if (compareMode && secondaryId) {
          setSecondaryAnalysis(rest[idx++] as AnalysisResult);
          setCompareResult(rest[idx++] as CompareResult);
        } else {
          setSecondaryAnalysis(null);
          setCompareResult(null);
        }
        setAnalysisDirty(false);
      } catch { /* ignore */ } finally {
        setAnalysisLoading(false);
      }
    })();
  }, [primaryId, secondaryId, bbox, showHeatmap, compareMode]);

  useEffect(() => {
    setAnalysisDirty(true);
  }, [primaryId, secondaryId, bbox, showHeatmap, compareMode]);

  useEffect(() => {
    if (!showHeatmap) setGrid(null);
  }, [showHeatmap]);

  useEffect(() => {
    if (!compareMode) {
      setSecondaryAnalysis(null);
      setCompareResult(null);
    }
  }, [compareMode]);

  // ---------- server status polling ----------
  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    async function poll() {
      try {
        const status = await fetchStatus();
        setLoadState(status.state as LoadState);
        setLoadMessage(status.message);
        if (status.state === "ready" || status.state === "no_pbf") {
          clearInterval(interval);
          const gs = await fetchGraphs();
          setGraphs(gs);
          if (gs.length > 0 && !primaryId) setPrimaryId(gs[0].id);
        } else if (status.state === "error") {
          clearInterval(interval);
        }
      } catch { /* backend not ready yet */ }
    }
    poll();
    interval = setInterval(poll, 2000);
    return () => clearInterval(interval);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Called when a file is uploaded directly into a slot drop zone
  const handleGraphUploaded = useCallback(
    async (graphId: string, _name: string, slot: "a" | "b") => {
      const gs = await fetchGraphs();
      setGraphs(gs);
      if (slot === "a") {
        setPrimaryId(graphId);
      } else {
        setSecondaryId(graphId);
        setCompareMode(true);
      }
    },
    []
  );

  const handleViewportChange = useCallback(
    ({ bbox: b, zoom: z }: { bbox: BBox; zoom: number }) => {
      setBBox(b);
      setZoom(z);
    },
    []
  );

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-panel-900">
      {/* Left panel */}
      <div
        className={`flex flex-col bg-panel-800 border-r border-panel-600 transition-all duration-200 overflow-hidden ${
          panelOpen ? "w-72" : "w-0"
        }`}
      >
        <div className="flex flex-col h-full overflow-y-auto p-3 space-y-4 min-w-72">
          <div>
            <h1 className="text-sm font-bold text-cyan-400 tracking-wide">Road Graph Analyser</h1>
            <p className="text-xs text-slate-500 mt-0.5">OSM quality analysis tool</p>
          </div>

          {/* Backend parse status */}
          {loadState !== "ready" && loadState !== "no_pbf" && (
            <div className={`text-xs px-2 py-1 rounded border ${
              loadState === "error"
                ? "bg-red-900/30 border-red-700 text-red-400"
                : "bg-panel-700 border-panel-600 text-slate-400"
            }`}>
              {loadState === "loading" && (
                <span className="inline-block w-2 h-2 bg-cyan-400 rounded-full mr-1 animate-pulse" />
              )}
              {loadMessage || "Connecting…"}
            </div>
          )}

          <div>
            <span className="text-xs text-slate-500 uppercase tracking-wider">Base Map</span>
            <div className="mt-1">
              <LayerSwitcher current={baseLayer} onChange={setBaseLayer} />
            </div>
          </div>

          <div>
            <span className="text-xs text-slate-500 uppercase tracking-wider">Graphs</span>
            <div className="mt-1">
              <GraphSelector
                graphs={graphs}
                primaryId={primaryId}
                secondaryId={secondaryId}
                compareMode={compareMode}
                colorMode={colorMode}
                showNodes={showNodes}
                onPrimaryChange={setPrimaryId}
                onSecondaryChange={setSecondaryId}
                onCompareModeChange={setCompareMode}
                onColorModeChange={setColorMode}
                onShowNodesChange={setShowNodes}
                onGraphUploaded={handleGraphUploaded}
              />
            </div>
          </div>

          <div>
            <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showHeatmap}
                onChange={(e) => setShowHeatmap(e.target.checked)}
                className="accent-cyan-500"
              />
              <span className="uppercase tracking-wider">Heatmap Overlay</span>
            </label>
            {showHeatmap && (
              <div className="mt-1 flex items-center gap-2">
                <span className="text-xs text-slate-500">Opacity</span>
                <input
                  type="range" min="0.1" max="0.9" step="0.05"
                  value={heatmapOpacity}
                  onChange={(e) => setHeatmapOpacity(Number(e.target.value))}
                  className="flex-1 accent-cyan-500"
                />
                <span className="text-xs text-slate-400 w-8">{Math.round(heatmapOpacity * 100)}%</span>
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500 uppercase tracking-wider">Analysis — viewport</span>
              <button
                type="button"
                onClick={refreshAnalysis}
                disabled={!primaryId || !bbox || analysisLoading}
                className="text-[11px] px-2 py-1 rounded border border-panel-600 text-slate-300 hover:text-cyan-400 disabled:text-slate-600 disabled:border-panel-700 disabled:cursor-not-allowed"
              >
                {analysisLoading ? "Computing..." : analysisDirty ? "Compute" : "Refresh"}
              </button>
            </div>
            <div className="mt-1">
              <AnalysisPanel
                analysis={analysis}
                secondaryAnalysis={secondaryAnalysis}
                compareResult={compareResult}
                loading={analysisLoading}
                compareMode={compareMode}
              />
            </div>
          </div>

          <div>
            <span className="text-xs text-slate-500 uppercase tracking-wider">Legend</span>
            <div className="mt-1">
              <Legend colorMode={colorMode} compareMode={compareMode} showHeatmap={showHeatmap} />
            </div>
          </div>
        </div>
      </div>

      {/* Panel toggle */}
      <button
        className="absolute top-1/2 -translate-y-1/2 z-10 bg-panel-700 border border-panel-600 text-slate-400 hover:text-slate-200 rounded-r px-1 py-3 text-xs transition-all"
        style={{ left: panelOpen ? "288px" : "0px" }}
        onClick={() => setPanelOpen((v) => !v)}
      >
        {panelOpen ? "◀" : "▶"}
      </button>

      {/* Map */}
      <div className="flex-1 relative">
        <MapView
          baseLayer={baseLayer}
          primaryId={primaryId}
          secondaryId={secondaryId}
          colorMode={colorMode}
          showNodes={showNodes}
          showHeatmap={showHeatmap}
          grid={grid}
          heatmapOpacity={heatmapOpacity}
          compareMode={compareMode}
          onViewportChange={handleViewportChange}
          zoom={zoom}
        />
      </div>
    </div>
  );
}
