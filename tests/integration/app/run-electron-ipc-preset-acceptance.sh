#!/usr/bin/env bash
# Isolated Electron runtime acceptance. Launches the real main process against a disposable --user-data-dir with a
# renderer dev server on 127.0.0.1:5173. No packaging, no provider, no production data, no export.
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$PROJECT_DIR"
export NODE_PATH="$PROJECT_DIR/node_modules"
ISO="$(mktemp -d "${TMPDIR:-/tmp}/rr-electron-acceptance-XXXXXX")"
CDP_PORT="${RR_CDP_PORT:-9229}"
RENDERER_PORT=5173
cleanup() {
  pkill -f "user-data-dir=$ISO/user-data" >/dev/null 2>&1 || true
  sleep 2
  pkill -9 -f "user-data-dir=$ISO/user-data" >/dev/null 2>&1 || true
  if [ -n "${VITE_PID:-}" ]; then kill "$VITE_PID" >/dev/null 2>&1 || true; fi
  rm -rf "$ISO"
}
trap cleanup EXIT
if lsof -tiTCP:$RENDERER_PORT -sTCP:LISTEN >/dev/null 2>&1 || lsof -tiTCP:$CDP_PORT -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Renderer or DevTools port is already in use; refusing to attach to another process." >&2; exit 1
fi
# Build the main/preload bundles for the current source (forge's build step; its start command is expected to stop afterwards).
npx electron-forge start >"$ISO/forge-build.log" 2>&1 || true
mkdir -p .vite/build/config && cp config/query-groups.yaml .vite/build/config/query-groups.yaml
npx vite --config vite.renderer.config.ts --host 127.0.0.1 --port $RENDERER_PORT --strictPort >"$ISO/renderer.log" 2>&1 &
VITE_PID=$!
for _ in $(seq 1 60); do curl -fsS "http://127.0.0.1:$RENDERER_PORT/" >/dev/null 2>&1 && break; sleep 1; done
npx electron .vite/build/main.js --user-data-dir="$ISO/user-data" --remote-debugging-port="$CDP_PORT" >"$ISO/electron.log" 2>&1 &
for _ in $(seq 1 60); do curl -fsS "http://127.0.0.1:$CDP_PORT/json/version" >/dev/null 2>&1 && break; sleep 1; done
node tests/integration/app/electron-ipc-preset.acceptance.cjs "$ISO" "$CDP_PORT" ws_development_migration
