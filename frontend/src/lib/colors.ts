/** Color assignments for highway types. */
export const HIGHWAY_COLORS: Record<string, string> = {
  motorway: "#e74c3c",
  motorway_link: "#e74c3c",
  trunk: "#e67e22",
  trunk_link: "#e67e22",
  primary: "#f1c40f",
  primary_link: "#f1c40f",
  secondary: "#2ecc71",
  secondary_link: "#2ecc71",
  tertiary: "#1abc9c",
  tertiary_link: "#1abc9c",
  unclassified: "#3498db",
  residential: "#9b59b6",
  living_street: "#d35400",
  service: "#7f8c8d",
  track: "#8e44ad",
  path: "#27ae60",
  footway: "#16a085",
  cycleway: "#2980b9",
  pedestrian: "#8e44ad",
  steps: "#c0392b",
  road: "#95a5a6",
};

/** Surface categories — exactly as the user specified. */
export const SURFACE_COLORS: Record<string, string> = {
  paved:      "#94a3b8",  // slate  — hard engineered surface
  unpaved:    "#a16207",  // amber-brown
  asphalt:    "#475569",  // dark slate
  gravel:     "#d97706",  // amber
  compacted:  "#92400e",  // dark amber
  ground:     "#713f12",  // dark brown
  grass:      "#16a34a",  // green
};
export const SURFACE_NO_LABEL   = "#1e293b";  // very dark — no tag at all
export const SURFACE_OTHER      = "#0ea5e9";  // cyan — tagged but unlisted value

/** SAC scale (Swiss Alpine Club hiking difficulty). */
export const SAC_SCALE_COLORS: Record<string, string> = {
  hiking:                     "#22c55e",  // green  — easy trail
  mountain_hiking:            "#84cc16",  // lime
  demanding_mountain_hiking:  "#eab308",  // yellow
  alpine_hiking:              "#f97316",  // orange
  demanding_alpine_hiking:    "#ef4444",  // red
  difficult_alpine_hiking:    "#9f1239",  // dark red
};
export const SAC_NO_LABEL = "#1e293b";  // no sac_scale tag

/** Incline categories. */
export const INCLINE_COLORS: Record<string, string> = {
  none:       "#334155",  // dark slate  — no incline tag
  unknown:    "#7c3aed",  // purple — tagged but unparseable
  flat:       "#22c55e",  // green    ≤ 2 %
  gentle:     "#84cc16",  // lime     2–8 %
  moderate:   "#eab308",  // yellow   8–15 %
  steep:      "#f97316",  // orange   15–25 %
  very_steep: "#ef4444",  // red      > 25 %
};

// ---------------------------------------------------------------------------
// MapLibre match expressions
// ---------------------------------------------------------------------------

/** Build a MapLibre `match` expression for highway colors. */
export function highwayMatchExpression(): unknown[] {
  const expr: unknown[] = ["match", ["get", "highway"]];
  for (const [tag, color] of Object.entries(HIGHWAY_COLORS)) {
    expr.push(tag, color);
  }
  expr.push("#94a3b8");
  return expr;
}

/** MapLibre expression for surface colors. */
export function surfaceMatchExpression(): unknown[] {
  // Coalesce so missing/null → "" which we treat as no-label
  const expr: unknown[] = ["match", ["coalesce", ["get", "surface"], ""]];
  for (const [tag, color] of Object.entries(SURFACE_COLORS)) {
    expr.push(tag, color);
  }
  expr.push("", SURFACE_NO_LABEL);   // explicit empty = no tag
  expr.push(SURFACE_OTHER);          // fallback = other label
  return expr;
}

/** MapLibre expression for SAC scale colors. */
export function sacScaleMatchExpression(): unknown[] {
  const expr: unknown[] = ["match", ["coalesce", ["get", "sac_scale"], ""]];
  for (const [tag, color] of Object.entries(SAC_SCALE_COLORS)) {
    expr.push(tag, color);
  }
  expr.push("", SAC_NO_LABEL);       // no tag
  expr.push("#6366f1");              // other/unknown value
  return expr;
}

/** MapLibre expression for incline category colors. */
export function inclineMatchExpression(): unknown[] {
  const expr: unknown[] = ["match", ["coalesce", ["get", "incline_category"], "none"]];
  for (const [cat, color] of Object.entries(INCLINE_COLORS)) {
    expr.push(cat, color);
  }
  expr.push(INCLINE_COLORS.none);    // fallback
  return expr;
}

/** Interpolate red→green for 0→1 density values. */
export function densityColor(normalized: number): string {
  const r = Math.round(239 - normalized * (239 - 34));
  const g = Math.round(68 + normalized * (197 - 68));
  const b = Math.round(68 - normalized * (68 - 94));
  return `rgb(${r},${g},${b})`;
}

export const GRAPH_A_COLOR  = "#22d3ee";
export const GRAPH_B_COLOR  = "#fb923c";
export const DEAD_END_COLOR = "#ef4444";
