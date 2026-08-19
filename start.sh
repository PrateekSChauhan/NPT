#!/usr/bin/env bash
# Starts the Drilling NPT Dashboard on localhost and opens it in the browser.
#   ./start.sh          -> http://localhost:8000
#   ./start.sh 8080     -> http://localhost:8080
set -euo pipefail
cd "$(dirname "$0")"

PORT="${1:-8000}"

# Rebuild the served dataset from the workbook if it is missing or out of date.
if [ -f data/ONGC_NPT_Workshop_Dataset.xlsx ] &&
   { [ ! -f data/dataset.json ] || [ data/ONGC_NPT_Workshop_Dataset.xlsx -nt data/dataset.json ]; }; then
  echo "Workbook changed — rebuilding dataset…"
  python3 tools/prepare_dataset.py
fi

( sleep 1.2; open "http://localhost:${PORT}/" 2>/dev/null || true ) &
exec python3 tools/serve.py "$PORT"
