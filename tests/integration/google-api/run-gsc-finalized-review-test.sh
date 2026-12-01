#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$PROJECT_DIR"
export NODE_PATH="$PROJECT_DIR/node_modules"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT
npx tsc src/main/app/desktop-multisource-controller.ts \
  src/main/sources/google-search-console/google-search-console-source.ts \
  src/main/sources/google-search-console/google-search-console-validator.ts \
  src/main/sources/google-search-console/gsc-finality-evidence.ts \
  src/main/storage/database.ts src/main/storage/state-repository.ts \
  src/main/app/desktop-gsc-discovery-execution.ts src/main/core/collection-orchestrator.ts \
  --rootDir src --outDir "$TMP_ROOT/build" --module commonjs --target ES2022 --strict --skipLibCheck
node tests/integration/google-api/gsc-finalized-review.integration.cjs "$TMP_ROOT/build" "$TMP_ROOT/work"

node tests/integration/google-api/gsc-managed-discovery.integration.cjs "$TMP_ROOT/build" "$TMP_ROOT/work"
