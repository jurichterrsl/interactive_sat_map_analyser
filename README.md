# Road Graph Quality Analyser

Interactive tool for visualising and analysing OSM road graphs on top of
satellite / topo imagery (swisstopo). Upload `.osm.pbf`, `.pkl`, or `.geojson`
files and inspect edge attributes, road density heatmaps, connectivity metrics,
and more — all in the browser.

## Prerequisites

| Dependency | Version | Notes |
|---|---|---|
| Python | 3.10+ | Backend runtime |
| Node.js | 18+ | Frontend build toolchain |
| npm | 9+ | Comes with Node.js |
| osmium-tool | (optional) | Only needed if you want bbox-cropped PBF loading |

## Installation

```bash
# Clone the repository
git clone <repo-url> && cd interactive_sat_map_analyser

# Backend — create a virtual environment and install dependencies
cd backend
python -m venv .venv
source .venv/bin/activate      # on Windows: .venv\Scripts\activate
pip install -r requirements.txt
cd ..

# Frontend — install Node dependencies
cd frontend
npm install
cd ..
```

## Starting the application

### Option A — single command (recommended)

```bash
./start.sh /path/to/your_file.osm.pbf
```

This launches both the backend (port 8000) and frontend dev server (port 5173),
then open **http://localhost:5173** in a browser.  
Press `Ctrl+C` to stop both.

### Option B — separate terminals

**Terminal 1 — Backend:**

```bash
cd backend
source .venv/bin/activate
PBF_PATH=/path/to/your_file.osm.pbf uvicorn main:app --reload --port 8000
```

The `PBF_PATH` environment variable is optional. If omitted, the backend starts
with no graph loaded and you can upload files through the UI.

You can also pass a bounding-box crop via the `BBOX` environment variable:

```bash
PBF_PATH=data.osm.pbf BBOX="8.4,47.3,8.6,47.4" uvicorn main:app --reload --port 8000
```

**Terminal 2 — Frontend:**

```bash
cd frontend
npm run dev
```

Then open **http://localhost:5173**.

## Project structure

```
interactive_sat_map_analyser/
├── backend/
│   ├── main.py              # FastAPI app, tile + analysis endpoints
│   ├── osm_parser.py        # .osm.pbf parser, OSM tag extraction, zoom filters
│   ├── graph_loader.py      # Graph registry (OSM / GeoJSON / pickle sources)
│   ├── spatial_index.py     # Bbox spatial index (GPU via cudf or CPU numpy)
│   ├── analysis.py          # Viewport analysis, grid density, graph comparison
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── App.tsx           # Root component, state management
│   │   ├── components/
│   │   │   ├── MapView.tsx   # Map rendering, vector tile layer management
│   │   │   ├── GraphSelector.tsx  # Graph slot selection + file upload
│   │   │   ├── AnalysisPanel.tsx  # Viewport statistics display
│   │   │   ├── Legend.tsx         # Color legend for active mode
│   │   │   ├── HeatmapOverlay.tsx # Grid density overlay
│   │   │   ├── LayerSwitcher.tsx  # Satellite / topo / vector base map toggle
│   │   │   └── UploadPanel.tsx    # Standalone upload drop zone
│   │   ├── lib/
│   │   │   ├── colors.ts    # All color maps + MapLibre match expressions
│   │   │   └── api.ts       # Backend HTTP client functions
│   │   ├── hooks/
│   │   │   └── useGraphData.ts  # (GeoJSON edge fetcher, unused by tile path)
│   │   └── types.ts          # Shared TypeScript interfaces
│   ├── vite.config.ts        # Dev server + API proxy config
│   └── package.json
└── start.sh                  # Convenience launcher for both servers
```

## Adding a new edge color mode

Edge colouring is driven by OSM tag values that the backend includes in each
vector tile feature's properties. Adding a new colour mode requires changes in
four files:

### 1. Extract the OSM tag (backend)

In `backend/osm_parser.py`, the `_WayHandler.way()` method extracts tags from
each OSM way. Add your new tag to the dict built on each way:

```python
# osm_parser.py — inside _WayHandler.way()
self.ways.append({
    ...
    "my_new_tag": w.tags.get("my_new_tag", ""),
})
```

Then make sure it is included in edge properties in `_build_edges()`:

```python
# osm_parser.py — inside _build_edges(), in the edge_records append
"props": {
    ...
    "my_new_tag": w["my_new_tag"],
},
```

> **Note:** After changing the parser, delete any `.pkl` cache file so the PBF
> is re-parsed with the new tag on next startup.

### 2. Define the colour map and MapLibre expression (frontend)

In `frontend/src/lib/colors.ts`:

```typescript
export const MY_TAG_COLORS: Record<string, string> = {
  value_a: "#22c55e",
  value_b: "#eab308",
  value_c: "#ef4444",
};
export const MY_TAG_NO_LABEL = "#1e293b";

export function myTagMatchExpression(): unknown[] {
  const expr: unknown[] = ["match", ["coalesce", ["get", "my_new_tag"], ""]];
  for (const [tag, color] of Object.entries(MY_TAG_COLORS)) {
    expr.push(tag, color);
  }
  expr.push("", MY_TAG_NO_LABEL); // no tag
  expr.push("#6366f1");            // fallback for unknown values
  return expr;
}
```

### 3. Register the paint case (frontend)

In `frontend/src/components/MapView.tsx`, add a case to the `edgePaint()`
switch:

```typescript
case "my_new_tag":
  return { "line-color": myTagMatchExpression(), "line-width": width, "line-opacity": 0.9 };
```

### 4. Add the union type value and UI button (frontend)

In `frontend/src/types.ts`, extend the `EdgeColorMode` union:

```typescript
export type EdgeColorMode = "highway" | "length" | "surface" | "sac_scale" | "incline" | "my_new_tag";
```

In `frontend/src/components/GraphSelector.tsx`, add a button entry to the color
mode grid:

```typescript
["my_new_tag", "My Tag Label"],
```

### 5. Add a legend section (optional but recommended)

In `frontend/src/components/Legend.tsx`, add an `else if` branch for your new
mode following the pattern of existing modes (e.g. the `surface` or `sac_scale`
sections).

## Features

- **Vector tile rendering** — backend serves MVT tiles on demand; the frontend
  consumes them via MapLibre GL for smooth pan/zoom at any scale.
- **Multiple colour modes** — highway type, surface, SAC scale, steepness
  (incline), and edge length, switchable from the sidebar.
- **Heatmap overlay** — grid-based road density visualisation with adjustable
  opacity.
- **Graph comparison** — load two graphs (Graph A / Graph B) and compare with
  Jaccard similarity, overlay, and per-graph statistics.
- **Analysis panel** — viewport-scoped metrics (edge count, road density,
  connectivity, dead ends, length distribution) computed on demand.
- **File upload** — drag-and-drop `.osm.pbf`, `.pkl`, or `.geojson` files
  directly into graph slots, with optional bounding-box cropping for PBF files.
- **Pickle cache** — parsed graphs are cached as `.pkl` files for fast
  subsequent loads.
- **Base map switching** — swisstopo satellite, topo, or vector base layers.
