#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$PROJECT_DIR"
export NODE_PATH="$PROJECT_DIR/node_modules"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT
npx tsc src/main/sources/ikas/ikas-products-source.ts src/main/sources/google-ads/keyword-planner-csv-source.ts \
  src/main/sources/ikas/ikas-products-request.ts src/main/sources/google-ads/keyword-planner-csv-request.ts \
  src/main/sources/orders/current-orders-csv-request.ts src/main/sources/file-import/file-import-evidence.ts \
  --rootDir src --outDir "$TMP_ROOT/build" --module commonjs --target ES2022 --esModuleInterop --strict --skipLibCheck
node tests/integration/app/file-import-revalidation.integration.cjs "$TMP_ROOT/build" "$TMP_ROOT/work"
