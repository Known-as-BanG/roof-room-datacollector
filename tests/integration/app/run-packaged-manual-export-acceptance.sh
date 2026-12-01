#!/usr/bin/env bash
# Explicit manual packaged acceptance; requires the reviewed local macOS build with its verified packaged-qa-build.json receipt.
# The driver automates the workflow; the user makes only the two native dialog selections (CSV file, export folder).
# Compiles only the Node-side seed helpers. Synthetic workspace and CSV only; no provider, no production data.
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$PROJECT_DIR"
export NODE_PATH="$PROJECT_DIR/node_modules"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT
node "$PROJECT_DIR/node_modules/typescript/bin/tsc" src/main/app/packaged-qa-isolation.ts src/main/storage/database.ts \
  src/main/storage/state-repository.ts --rootDir src --outDir "$TMP_ROOT/build" --module commonjs --target ES2022 \
  --esModuleInterop --strict --skipLibCheck
node tests/integration/app/packaged-manual-export-acceptance.cjs "$TMP_ROOT/build" "$PROJECT_DIR"
