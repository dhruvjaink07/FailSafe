#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ ! -f .env ]]; then
  echo "Missing .env in $ROOT_DIR. Copy .env.example or run 'neon link && neon env pull' first."
  exit 1
fi

if [[ ! -f web/.env.local ]]; then
  cp web/.env.example web/.env.local
  echo "Created web/.env.local from web/.env.example"
fi

# Prefer project .venv for Python ML (gRPC :50051 + Flask :5000 supervised by cmd/controller).
if [[ -z "${PYTHON_EXEC:-}" ]]; then
  if [[ -x "$ROOT_DIR/.venv/bin/python" ]]; then
    export PYTHON_EXEC="$ROOT_DIR/.venv/bin/python"
  elif command -v python3 >/dev/null 2>&1; then
    export PYTHON_EXEC="$(command -v python3)"
  fi
fi

PIDS=()
cleanup() {
  echo ""
  echo "Stopping FailSafe services..."
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  wait 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "Starting Go controller (:8000) + Python ML gRPC (:50051) & Flask (:5000)..."
go run ./cmd/controller &
PIDS+=($!)

echo "Starting Next.js Web UI (:3000)..."
if command -v pnpm >/dev/null 2>&1; then
  pnpm --dir "$ROOT_DIR/web" dev &
else
  npx -y pnpm@9 --dir "$ROOT_DIR/web" dev &
fi
PIDS+=($!)

echo "FailSafe running -> UI: http://localhost:3000 | API: http://127.0.0.1:8000 | ML: http://127.0.0.1:5000"
echo "Press Ctrl+C to stop all services."

# Portable bash wait (macOS ships bash 3.2 without `wait -n`).
while true; do
  for pid in "${PIDS[@]}"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      wait "$pid" || true
      exit 1
    fi
  done
  sleep 2
done
