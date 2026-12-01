#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$PROJECT_DIR"
export NODE_PATH="$PROJECT_DIR/node_modules"
TMP_ROOT="$(mktemp -d "$PROJECT_DIR/.tmp-blog-v2-ui.XXXXXX")"
VITE_PID=""
cleanup() {
  if [ -n "$VITE_PID" ]; then kill "$VITE_PID" >/dev/null 2>&1 || true; fi
  rm -rf "$TMP_ROOT"
}
trap cleanup EXIT
npx tsc src/main/blog-writing-packs/*.ts src/main/app/desktop-blog-writing-pack*.ts \
  --rootDir src --outDir "$TMP_ROOT/build" --module commonjs --target ES2022 \
  --esModuleInterop --strict --skipLibCheck
UI_TEST_PORT="$(node -e 'const net=require("node:net"); const s=net.createServer(); s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close();});')"
npx vite --config vite.renderer.config.ts --host 127.0.0.1 --port "$UI_TEST_PORT" --strictPort >"$TMP_ROOT/vite.log" 2>&1 &
VITE_PID=$!
node "${1:-tests/integration/app/desktop-blog-v2-ui.integration.cjs}" "$TMP_ROOT/build" "$TMP_ROOT/work" "http://127.0.0.1:$UI_TEST_PORT"
