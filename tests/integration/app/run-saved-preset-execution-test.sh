#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$PROJECT_DIR"
export NODE_PATH="$PROJECT_DIR/node_modules"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT
npx tsc src/main/app/desktop-multisource-controller.ts src/main/app/desktop-execution-service.ts \
  src/main/core/collection-orchestrator.ts src/main/core/source-registry.ts src/main/core/collection-validator-registry.ts src/main/core/run-manager.ts \
  src/main/sources/google-ads/configuration-source.ts src/main/sources/google-ads/configuration-validator.ts src/main/sources/google-api/api-helpers.ts \
  src/main/storage/database.ts src/main/storage/state-repository.ts src/main/storage/storage-manager.ts src/main/export/production-data-package-loader.ts \
  src/main/sources/orders/current-orders-csv-source.ts src/main/sources/orders/current-orders-csv-validator.ts src/shared/run-monitoring.ts \
  --rootDir src --outDir "$TMP_ROOT/build" --module commonjs --target ES2022 --esModuleInterop --strict --skipLibCheck
node tests/integration/app/saved-preset-execution.integration.cjs "$TMP_ROOT/build" "$TMP_ROOT/work"
