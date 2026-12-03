#!/bin/bash
# Serves the site on http://localhost:8765
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-8765}"
echo "Untapped Conferences is at http://localhost:${PORT}  (Ctrl+C stops it)"
( sleep 1 && command -v open >/dev/null && open "http://localhost:${PORT}" ) &
exec python3 -m http.server "$PORT"
