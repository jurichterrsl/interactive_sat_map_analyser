import React from "react";
import type { AnalysisResult, CompareResult } from "../types";

interface Props {
  analysis: AnalysisResult | null;
  secondaryAnalysis: AnalysisResult | null;
  compareResult: CompareResult | null;
  loading: boolean;
  compareMode: boolean;
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex justify-between items-baseline py-0.5 border-b border-panel-600">
      <span className="text-slate-400 text-xs">{label}</span>
      <span className="text-cyan-400 text-xs font-mono">{value}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-3">
      <h3 className="text-xs text-slate-500 uppercase tracking-wider mb-1">{title}</h3>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

function HighwayBar({
  tag,
  count,
  total,
}: {
  tag: string;
  count: number;
  total: number;
}) {
  const pct = total > 0 ? (count / total) * 100 : 0;
  return (
    <div className="flex items-center gap-2 py-0.5">
      <span className="text-slate-400 text-xs w-28 truncate">{tag}</span>
      <div className="flex-1 bg-panel-600 rounded-full h-1.5">
        <div
          className="bg-cyan-500 h-1.5 rounded-full"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-slate-500 text-xs w-10 text-right">{count}</span>
    </div>
  );
}

export function AnalysisPanel({
  analysis,
  secondaryAnalysis,
  compareResult,
  loading,
  compareMode,
}: Props) {
  if (loading) {
    return (
      <div className="text-slate-500 text-xs italic py-2">Computing metrics…</div>
    );
  }

  if (!analysis) {
    return (
      <div className="text-slate-500 text-xs italic py-2">
        Select a graph to see analysis.
      </div>
    );
  }

  const hwTotal = Object.values(analysis.highway_distribution).reduce((a, b) => a + b, 0);
  const sortedHw = Object.entries(analysis.highway_distribution).sort(([, a], [, b]) => b - a);

  return (
    <div className="space-y-1">
      <Section title="Overview">
        <Stat label="Edges (viewport)" value={analysis.edge_count.toLocaleString()} />
        <Stat label="Total length" value={`${analysis.total_length_km} km`} />
        <Stat label="Area" value={`${analysis.area_km2} km²`} />
        <Stat
          label="Edge density"
          value={`${analysis.edge_density_per_km2}/km²`}
        />
        <Stat
          label="Road density"
          value={`${analysis.length_density_km_per_km2} km/km²`}
        />
      </Section>

      <Section title="Connectivity">
        <Stat
          label="Components"
          value={analysis.connectivity.component_count}
        />
        <Stat
          label="Largest comp."
          value={`${(analysis.connectivity.largest_component_ratio * 100).toFixed(1)}%`}
        />
        <Stat label="Dead ends" value={analysis.dead_ends.count} />
      </Section>

      <Section title="Edge Lengths">
        <Stat label="Min" value={`${analysis.length_stats.min_m} m`} />
        <Stat label="Max" value={`${analysis.length_stats.max_m} m`} />
        <Stat label="Mean" value={`${analysis.length_stats.mean_m} m`} />
        <Stat label="Median" value={`${analysis.length_stats.median_m} m`} />
      </Section>

      <Section title="Road Types">
        {sortedHw.slice(0, 8).map(([tag, count]) => (
          <HighwayBar key={tag} tag={tag} count={count} total={hwTotal} />
        ))}
      </Section>

      {compareMode && compareResult && (
        <Section title="Comparison">
          <Stat label="Jaccard similarity" value={compareResult.jaccard.toFixed(3)} />
          <Stat label="Only in A" value={compareResult.only_in_a} />
          <Stat label="Only in B" value={compareResult.only_in_b} />
          <Stat label="Shared" value={compareResult.shared} />
          <Stat label="Total A" value={compareResult.total_a} />
          <Stat label="Total B" value={compareResult.total_b} />
        </Section>
      )}

      {compareMode && secondaryAnalysis && (
        <Section title="Graph B Overview">
          <Stat label="Edges" value={secondaryAnalysis.edge_count.toLocaleString()} />
          <Stat label="Total length" value={`${secondaryAnalysis.total_length_km} km`} />
          <Stat label="Dead ends" value={secondaryAnalysis.dead_ends.count} />
          <Stat
            label="Road density"
            value={`${secondaryAnalysis.length_density_km_per_km2} km/km²`}
          />
        </Section>
      )}
    </div>
  );
}
