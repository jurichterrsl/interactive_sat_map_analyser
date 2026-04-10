#!/usr/bin/env bash
# Start both backend and frontend dev servers.
# Usage: ./start.sh [/path/to/file.osm.pbf]

set -e

PBF_PATH="${1:-}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Backend
cd "$SCRIPT_DIR/backend"
if [ -n "$PBF_PATH" ]; then
  echo "[backend] Starting with PBF: $PBF_PATH"
  PBF_PATH="$PBF_PATH" uvicorn main:app --reload --port 8000 &
else
  echo "[backend] Starting without PBF (upload GeoJSON via UI)"
  uvicorn main:app --reload --port 8000 &
fi
BACKEND_PID=$!

# Frontend
cd "$SCRIPT_DIR/frontend"
echo "[frontend] Starting Vite dev server on port 5173"
npm run dev &
FRONTEND_PID=$!

echo ""
echo "  Backend:  http://localhost:8000"
echo "  Frontend: http://localhost:5173"
echo ""
echo "Press Ctrl+C to stop both servers."

trap "kill $BACKEND_PID $FRONTEND_PID 2>/dev/null; exit 0" INT TERM
wait
