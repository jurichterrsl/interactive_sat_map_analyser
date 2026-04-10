import React from "react";
import type { BaseLayer } from "../types";

interface Props {
  current: BaseLayer;
  onChange: (layer: BaseLayer) => void;
}

const LAYERS: { id: BaseLayer; label: string }[] = [
  { id: "satellite", label: "Satellite" },
  { id: "topo", label: "Topo" },
  { id: "vector", label: "Vector" },
];

export function LayerSwitcher({ current, onChange }: Props) {
  return (
    <div className="flex gap-1 bg-panel-800 rounded p-1 border border-panel-600">
      {LAYERS.map((l) => (
        <button
          key={l.id}
          onClick={() => onChange(l.id)}
          className={`px-3 py-1 text-xs rounded transition-colors ${
            current === l.id
              ? "bg-cyan-500 text-panel-900 font-bold"
              : "text-slate-400 hover:text-slate-200 hover:bg-panel-700"
          }`}
        >
          {l.label}
        </button>
      ))}
    </div>
  );
}
