import React, { useCallback, useRef, useState } from "react";
import type { EdgeColorMode, GraphMeta } from "../types";
import { GRAPH_A_COLOR, GRAPH_B_COLOR } from "../lib/colors";

// ---------------------------------------------------------------------------
// Inline slot upload (shared logic for A and B)
// ---------------------------------------------------------------------------

type SlotUploadState =
  | { phase: "idle" }
  | { phase: "uploading"; pct: number }
  | { phase: "parsing"; message: string }
  | { phase: "error"; message: string };

/** Returns a valid "west,south,east,north" string or null if input is invalid. */
function parseBboxStr(s: string): string | null {
  const parts = s.trim().split(",").map((p) => parseFloat(p.trim()));
  if (parts.length === 4 && parts.every((v) => !isNaN(v))) return s.trim();
  return null;
}

function useSlotUpload(onDone: (graphId: string, name: string) => void, bboxStr: string) {
  const [state, setState] = useState<SlotUploadState>({ phase: "idle" });
  const [dragging, setDragging] = useState(false);

  const handleFile = useCallback(async (file: File) => {
    const name = file.name;
    const isPbf = name.endsWith(".osm.pbf") || name.endsWith(".pbf") || name.endsWith(".pkl");
    setState({ phase: "uploading", pct: 0 });

    try {
      const bbox = parseBboxStr(bboxStr);
      const uploadUrl = `/api/graphs/upload${bbox ? `?bbox=${encodeURIComponent(bbox)}` : ""}`;
      const result = await uploadWithProgress(uploadUrl, file, (pct) =>
        setState({ phase: "uploading", pct })
      );

      if (isPbf) {
        setState({ phase: "parsing", message: "Starting parse…" });
        pollJob(
          result.job_id,
          (msg) => setState({ phase: "parsing", message: msg }),
          (graphId) => { setState({ phase: "idle" }); onDone(graphId, name); },
          (msg) => setState({ phase: "error", message: msg })
        );
      } else {
        setState({ phase: "idle" });
        onDone(result.graph_id!, name);
      }
    } catch (e) {
      setState({ phase: "error", message: e instanceof Error ? e.message : "Upload failed" });
    }
  }, [onDone, bboxStr]);

  return { state, dragging, setDragging, handleFile };
}

function pollJob(
  jobId: string,
  onProgress: (msg: string) => void,
  onDone: (id: string) => void,
  onError: (msg: string) => void
) {
  const iv = setInterval(async () => {
    try {
      const res = await fetch(`/api/upload/${jobId}/status`);
      const data = await res.json();
      if (data.state === "ready" && data.graph_id) { clearInterval(iv); onDone(data.graph_id); }
      else if (data.state === "error") { clearInterval(iv); onError(data.message || "Parse failed"); }
      else onProgress(data.message || "Parsing…");
    } catch { clearInterval(iv); onError("Lost connection"); }
  }, 1500);
}

function uploadWithProgress(
  url: string,
  file: File,
  onProgress: (pct: number) => void
): Promise<{ job_id: string; graph_id?: string; name: string; type: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append("file", file);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { resolve(JSON.parse(xhr.responseText)); }
        catch { reject(new Error("Invalid response")); }
      } else {
        try { reject(new Error(JSON.parse(xhr.responseText).detail || `HTTP ${xhr.status}`)); }
        catch { reject(new Error(`HTTP ${xhr.status}`)); }
      }
    };
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.open("POST", url);
    xhr.send(form);
  });
}

// ---------------------------------------------------------------------------
// Single graph slot (dropdown + bbox input + inline drop zone)
// ---------------------------------------------------------------------------

interface SlotProps {
  label: string;
  color: string;
  accentClass: string;
  graphs: GraphMeta[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onUploaded: (graphId: string, name: string) => void;
}

function GraphSlot({ label, color, accentClass, graphs, selectedId, onSelect, onUploaded }: SlotProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [bboxStr, setBboxStr] = useState("");
  const { state, dragging, setDragging, handleFile } = useSlotUpload(onUploaded, bboxStr);
  const isActive = state.phase === "uploading" || state.phase === "parsing";

  const bboxValid = parseBboxStr(bboxStr) !== null;

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }, [handleFile, setDragging]);

  return (
    <div className="space-y-1.5">
      {/* Header */}
      <div className="flex items-center gap-2">
        <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ background: color }} />
        <span className="text-xs text-slate-400 uppercase tracking-wider">{label}</span>
      </div>

      {/* Dropdown */}
      <select
        className={`w-full bg-panel-700 border text-slate-200 text-xs rounded px-2 py-1 focus:outline-none ${accentClass}`}
        value={selectedId ?? ""}
        onChange={(e) => onSelect(e.target.value || null)}
      >
        <option value="">— none —</option>
        {graphs.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name} ({g.edge_count.toLocaleString()} edges)
          </option>
        ))}
      </select>

      {/* Bbox filter for .pbf uploads */}
      <div>
        <label className="text-xs text-slate-500 block mb-0.5">Crop bbox for .pbf (optional)</label>
        <input
          type="text"
          placeholder="west,south,east,north"
          value={bboxStr}
          onChange={(e) => setBboxStr(e.target.value)}
          className={`w-full bg-panel-700 border text-slate-300 text-xs rounded px-2 py-1 placeholder-slate-600 focus:outline-none transition-colors ${
            bboxStr && !bboxValid
              ? "border-red-700 focus:border-red-500"
              : bboxValid
              ? "border-cyan-700 focus:border-cyan-500"
              : "border-panel-600 focus:border-panel-500"
          }`}
        />
      </div>

      {/* Drop zone */}
      <div
        className={`border border-dashed rounded px-2 py-2 text-center text-xs transition-colors cursor-pointer ${
          dragging
            ? "border-cyan-400 bg-panel-700"
            : isActive
            ? "border-panel-500 bg-panel-700"
            : "border-panel-600 hover:border-panel-500"
        }`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => { if (!isActive) inputRef.current?.click(); }}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".osm.pbf,.pbf,.pkl,.geojson,.json"
          className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ""; }}
        />

        {isActive ? (
          <div className="space-y-1">
            <div className="flex items-center justify-center gap-1">
              <span className="w-1.5 h-1.5 bg-cyan-400 rounded-full animate-pulse" />
              <span className="text-cyan-400">
                {state.phase === "uploading"
                  ? `Uploading… ${state.pct}%`
                  : state.message}
              </span>
            </div>
            {state.phase === "uploading" && (
              <div className="w-full bg-panel-600 rounded-full h-0.5">
                <div className="bg-cyan-500 h-0.5 rounded-full transition-all" style={{ width: `${state.pct}%` }} />
              </div>
            )}
          </div>
        ) : state.phase === "error" ? (
          <span className="text-red-400">{state.message}</span>
        ) : (
          <span className="text-slate-600">drop .osm.pbf / .pkl / .geojson here</span>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// GraphSelector
// ---------------------------------------------------------------------------

interface Props {
  graphs: GraphMeta[];
  primaryId: string | null;
  secondaryId: string | null;
  compareMode: boolean;
  colorMode: EdgeColorMode;
  showNodes: boolean;
  onPrimaryChange: (id: string | null) => void;
  onSecondaryChange: (id: string | null) => void;
  onCompareModeChange: (v: boolean) => void;
  onColorModeChange: (mode: EdgeColorMode) => void;
  onShowNodesChange: (v: boolean) => void;
  onGraphUploaded: (graphId: string, name: string, slot: "a" | "b") => void;
}

export function GraphSelector({
  graphs,
  primaryId,
  secondaryId,
  compareMode,
  colorMode,
  showNodes,
  onPrimaryChange,
  onSecondaryChange,
  onCompareModeChange,
  onColorModeChange,
  onShowNodesChange,
  onGraphUploaded,
}: Props) {
  return (
    <div className="space-y-3">
      {/* Graph A */}
      <GraphSlot
        label="Graph A"
        color={GRAPH_A_COLOR}
        accentClass="border-panel-600 focus:border-cyan-500"
        graphs={graphs}
        selectedId={primaryId}
        onSelect={onPrimaryChange}
        onUploaded={(id, name) => onGraphUploaded(id, name, "a")}
      />

      {/* Compare toggle */}
      <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={compareMode}
          onChange={(e) => onCompareModeChange(e.target.checked)}
          className="accent-cyan-500"
        />
        Compare with Graph B
      </label>

      {/* Graph B */}
      {compareMode && (
        <GraphSlot
          label="Graph B"
          color={GRAPH_B_COLOR}
          accentClass="border-panel-600 focus:border-orange-500"
          graphs={graphs}
          selectedId={secondaryId}
          onSelect={onSecondaryChange}
          onUploaded={(id, name) => onGraphUploaded(id, name, "b")}
        />
      )}

      {/* Color mode */}
      <div>
        <span className="text-xs text-slate-500 uppercase tracking-wider">Edge Color</span>
        <div className="grid grid-cols-2 gap-1 mt-1">
          {(
            [
              ["highway",   "Highway type"],
              ["surface",   "Surface"],
              ["sac_scale", "SAC scale"],
              ["incline",   "Steepness"],
              ["length",    "Length"],
            ] as [EdgeColorMode, string][]
          ).map(([m, label]) => (
            <button
              key={m}
              onClick={() => onColorModeChange(m)}
              className={`py-1 px-2 text-xs rounded transition-colors text-left ${
                colorMode === m ? "bg-panel-600 text-cyan-400" : "text-slate-500 hover:text-slate-300"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Show nodes toggle */}
      <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={showNodes}
          onChange={(e) => onShowNodesChange(e.target.checked)}
          className="accent-cyan-500"
        />
        Show nodes / dead ends
      </label>
    </div>
  );
}
