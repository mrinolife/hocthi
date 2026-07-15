#!/usr/bin/env bash
# Idempotent starter for Hoc Thi (port 8808). Safe from cron.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-8808}"
if curl -s -o /dev/null --max-time 3 "http://127.0.0.1:$PORT/healthz" 2>/dev/null; then
  exit 0  # already up
fi
cd "$DIR"
export HOST="${HOST:-0.0.0.0}"   # phone access over Tailscale
export PORT
nohup python3 server.py >> "$DIR/hocthi.log" 2>&1 &
echo "[hocthi] started pid $! on :$PORT ($(date -Is))" >> "$DIR/hocthi.log"
