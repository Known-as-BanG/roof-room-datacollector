#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$PROJECT_DIR"
export NODE_PATH="$PROJECT_DIR/node_modules"
TMP_ROOT="$(mktemp -d)"
VITE_PID=""
cleanup() {
  if [ -n "$VITE_PID" ]; then kill "$VITE_PID" >/dev/null 2>&1 || true; fi
  rm -rf "$TMP_ROOT"
}
trap cleanup EXIT
npx tsc src/main/app/desktop-multisource-controller.ts src/main/app/desktop-execution-service.ts \
  src/main/core/collection-orchestrator.ts src/main/core/source-registry.ts src/main/core/collection-validator-registry.ts src/main/core/run-manager.ts \
  src/main/sources/google-ads/configuration-source.ts src/main/sources/google-ads/configuration-validator.ts src/main/sources/google-api/api-helpers.ts \
  src/main/sources/google-ads/keyword-planner-csv-source.ts src/main/sources/google-ads/keyword-planner-csv-validator.ts \
  src/main/storage/database.ts src/main/storage/state-repository.ts src/main/storage/storage-manager.ts src/main/export/production-data-package-loader.ts \
  --rootDir src --outDir "$TMP_ROOT/build" --module commonjs --target ES2022 --esModuleInterop --strict --skipLibCheck
UI_TEST_PORT="$(node -e 'const net=require("node:net");const s=net.createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close();});')"
npx vite --config vite.renderer.config.ts --host 127.0.0.1 --port "$UI_TEST_PORT" --strictPort >"$TMP_ROOT/vite.log" 2>&1 &
VITE_PID=$!
for _ in $(seq 1 60); do curl -fsS "http://127.0.0.1:$UI_TEST_PORT/" >/dev/null 2>&1 && break; sleep 1; done
node tests/integration/app/preset-run-execution-ui.integration.cjs "$TMP_ROOT/build" "http://127.0.0.1:$UI_TEST_PORT" "$TMP_ROOT/work"
