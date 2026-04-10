import React, { useCallback, useRef, useState } from "react";
import { uploadGraph } from "../lib/api";

interface Props {
  onUploaded: (graphId: string, name: string) => void;
}

type UploadState =
  | { phase: "idle" }
  | { phase: "uploading"; name: string; pct: number }
  | { phase: "parsing"; name: string; message: string }
  | { phase: "error"; message: string };

async function pollJobStatus(
  jobId: string,
  onProgress: (msg: string) => void,
  onDone: (graphId: string) => void,
  onError: (msg: string) => void
) {
  const interval = setInterval(async () => {
    try {
      const res = await fetch(`/api/upload/${jobId}/status`);
      const data = await res.json();
      if (data.state === "ready" && data.graph_id) {
        clearInterval(interval);
        onDone(data.graph_id);
      } else if (data.state === "error") {
        clearInterval(interval);
        onError(data.message || "Parse failed");
      } else {
        onProgress(data.message || "Parsing…");
      }
    } catch {
      clearInterval(interval);
      onError("Lost connection to backend");
    }
  }, 1500);
}

export function UploadPanel({ onUploaded }: Props) {
  const [state, setState] = useState<UploadState>({ phase: "idle" });
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = useCallback(
    async (file: File) => {
      const name = file.name;
      const isPbf = name.endsWith(".osm.pbf") || name.endsWith(".pbf");

      setState({ phase: "uploading", name, pct: 0 });

      try {
        // Use XMLHttpRequest for upload progress tracking
        const result = await uploadWithProgress(file, (pct) => {
          setState({ phase: "uploading", name, pct });
        });

        if (isPbf) {
          // PBF: poll until backend parse completes
          setState({ phase: "parsing", name, message: "Starting parse…" });
          pollJobStatus(
            result.job_id,
            (msg) => setState({ phase: "parsing", name, message: msg }),
            (graphId) => {
              setState({ phase: "idle" });
              onUploaded(graphId, name);
            },
            (msg) => setState({ phase: "error", message: msg })
          );
        } else {
          // GeoJSON: done immediately
          setState({ phase: "idle" });
          onUploaded(result.graph_id, name);
        }
      } catch (e) {
        setState({
          phase: "error",
          message: e instanceof Error ? e.message : "Upload failed",
        });
      }
    },
    [onUploaded]
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      const file = e.dataTransfer.files[0];
      if (file) handleFile(file);
    },
    [handleFile]
  );

  const label =
    state.phase === "idle"
      ? "Drop .osm.pbf or .geojson here"
      : state.phase === "uploading"
      ? `Uploading ${state.name}… ${state.pct}%`
      : state.phase === "parsing"
      ? state.message
      : null;

  const isActive = state.phase === "uploading" || state.phase === "parsing";

  return (
    <div>
      <div
        className={`border-2 border-dashed rounded p-3 text-center transition-colors ${
          dragging
            ? "border-cyan-400 bg-panel-700"
            : isActive
            ? "border-panel-500 bg-panel-700"
            : "border-panel-600 hover:border-panel-500 cursor-pointer"
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => {
          if (!isActive) inputRef.current?.click();
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".osm.pbf,.pbf,.geojson,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
            e.target.value = "";
          }}
        />

        {isActive ? (
          <div className="space-y-1">
            <div className="flex items-center justify-center gap-1">
              <span className="w-2 h-2 bg-cyan-400 rounded-full animate-pulse inline-block" />
              <span className="text-xs text-cyan-400">{label}</span>
            </div>
            {state.phase === "uploading" && (
              <div className="w-full bg-panel-600 rounded-full h-1">
                <div
                  className="bg-cyan-500 h-1 rounded-full transition-all"
                  style={{ width: `${state.pct}%` }}
                />
              </div>
            )}
          </div>
        ) : (
          <span className="text-xs text-slate-500">{label}</span>
        )}
      </div>

      {state.phase === "error" && (
        <div className="text-xs text-red-400 mt-1 px-1">{state.message}</div>
      )}
    </div>
  );
}

/** XHR-based upload with progress percentage. */
function uploadWithProgress(
  file: File,
  onProgress: (pct: number) => void
): Promise<{ job_id: string; graph_id?: string; name: string; type: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append("file", file);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error("Invalid response from server"));
        }
      } else {
        try {
          const err = JSON.parse(xhr.responseText);
          reject(new Error(err.detail || `HTTP ${xhr.status}`));
        } catch {
          reject(new Error(`HTTP ${xhr.status}`));
        }
      }
    };

    xhr.onerror = () => reject(new Error("Network error"));
    xhr.open("POST", "/api/graphs/upload");
    xhr.send(form);
  });
}
