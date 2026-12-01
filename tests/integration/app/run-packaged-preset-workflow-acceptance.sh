#!/usr/bin/env bash
# Explicit manual packaged acceptance; requires the reviewed local macOS build with its verified packaged-qa-build.json receipt.
# Compiles only the Node-side seed helpers; the packaged app itself drives the preset workflow. No provider, no production data.
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$PROJECT_DIR"
export NODE_PATH="$PROJECT_DIR/node_modules"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT
node "$PROJECT_DIR/node_modules/typescript/bin/tsc" src/main/app/packaged-qa-isolation.ts src/main/storage/database.ts \
  src/main/storage/state-repository.ts --rootDir src --outDir "$TMP_ROOT/build" --module commonjs --target ES2022 \
  --esModuleInterop --strict --skipLibCheck
node tests/integration/app/packaged-preset-workflow.acceptance.cjs "$TMP_ROOT/build" "$PROJECT_DIR"
