import React from "react";
import {
  HIGHWAY_COLORS,
  SURFACE_COLORS, SURFACE_NO_LABEL, SURFACE_OTHER,
  SAC_SCALE_COLORS, SAC_NO_LABEL,
  INCLINE_COLORS,
  GRAPH_A_COLOR, GRAPH_B_COLOR, DEAD_END_COLOR,
} from "../lib/colors";
import type { EdgeColorMode } from "../types";

interface Props {
  colorMode: EdgeColorMode;
  compareMode: boolean;
  showHeatmap: boolean;
}

function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-2 py-0.5">
      <span className="w-5 h-1.5 rounded-full flex-shrink-0" style={{ background: color }} />
      <span className="text-slate-400 text-xs truncate">{label}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-2">
      <div className="text-slate-500 text-xs uppercase tracking-wider mb-1">{title}</div>
      {children}
    </div>
  );
}

export function Legend({ colorMode, compareMode, showHeatmap }: Props) {
  return (
    <div className="bg-panel-800 border border-panel-600 rounded p-2 text-xs space-y-1 max-h-72 overflow-y-auto">

      {showHeatmap && (
        <Section title="Road Density">
          <div className="flex items-center gap-1">
            <span className="text-slate-500 text-xs">low</span>
            <div className="flex-1 h-2.5 rounded" style={{
              background: "linear-gradient(to right, #ef4444, #f97316, #facc15, #22c55e)",
            }} />
            <span className="text-slate-500 text-xs">high</span>
          </div>
        </Section>
      )}

      {compareMode ? (
        <Section title="Graphs">
          <Swatch color={GRAPH_A_COLOR} label="Graph A" />
          <Swatch color={GRAPH_B_COLOR} label="Graph B" />
        </Section>
      ) : colorMode === "highway" ? (
        <Section title="Highway type">
          {Object.entries(HIGHWAY_COLORS).map(([tag, color]) => (
            <Swatch key={tag} color={color} label={tag} />
          ))}
        </Section>
      ) : colorMode === "surface" ? (
        <Section title="Surface">
          {Object.entries(SURFACE_COLORS).map(([tag, color]) => (
            <Swatch key={tag} color={color} label={tag} />
          ))}
          <Swatch color={SURFACE_OTHER}    label="<other label>" />
          <Swatch color={SURFACE_NO_LABEL} label="<no label>" />
        </Section>
      ) : colorMode === "sac_scale" ? (
        <Section title="SAC scale">
          {Object.entries(SAC_SCALE_COLORS).map(([tag, color]) => (
            <Swatch key={tag} color={color} label={tag.replace(/_/g, " ")} />
          ))}
          <Swatch color={SAC_NO_LABEL} label="<no label>" />
        </Section>
      ) : colorMode === "incline" ? (
        <Section title="Steepness">
          <Swatch color={INCLINE_COLORS.flat}       label="flat  (≤ 2 %)" />
          <Swatch color={INCLINE_COLORS.gentle}     label="gentle  (2–8 %)" />
          <Swatch color={INCLINE_COLORS.moderate}   label="moderate  (8–15 %)" />
          <Swatch color={INCLINE_COLORS.steep}      label="steep  (15–25 %)" />
          <Swatch color={INCLINE_COLORS.very_steep} label="very steep  (> 25 %)" />
          <Swatch color={INCLINE_COLORS.unknown}    label="<other label>" />
          <Swatch color={INCLINE_COLORS.none}       label="<no label>" />
        </Section>
      ) : colorMode === "length" ? (
        <Section title="Edge length">
          <div className="flex items-center gap-1">
            <span className="text-slate-500 text-xs">short</span>
            <div className="flex-1 h-2.5 rounded" style={{
              background: "linear-gradient(to right, #22d3ee, #6366f1, #ef4444)",
            }} />
            <span className="text-slate-500 text-xs">long</span>
          </div>
        </Section>
      ) : null}

      <div className="flex items-center gap-2 border-t border-panel-600 pt-1 mt-1">
        <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ background: DEAD_END_COLOR }} />
        <span className="text-slate-400">Dead ends</span>
      </div>
    </div>
  );
}
