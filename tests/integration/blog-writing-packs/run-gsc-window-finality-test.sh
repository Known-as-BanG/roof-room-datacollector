#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$PROJECT_DIR"
export NODE_PATH="$PROJECT_DIR/node_modules"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT
npx tsc src/main/blog-writing-packs/*.ts \
  src/main/sources/google-search-console/google-search-console-source.ts \
  src/main/sources/google-search-console/google-search-console-validator.ts \
  --rootDir src --outDir "$TMP_ROOT/build" --module commonjs --target ES2022 \
  --esModuleInterop --strict --skipLibCheck
node tests/integration/blog-writing-packs/gsc-window-finality.integration.cjs "$TMP_ROOT/build" "$TMP_ROOT/work"
node --test-name-pattern='GSC|gsc' tests/integration/blog-writing-packs/blog-v2-publication.integration.cjs "$TMP_ROOT/build" "$TMP_ROOT/work"
node --test-name-pattern='GSC|gsc' tests/integration/blog-writing-packs/blog-v2-field-compliance.integration.cjs "$TMP_ROOT/build" "$TMP_ROOT/work"
node --test-name-pattern='GSC|gsc' tests/integration/blog-writing-packs/blog-v2-readiness.integration.cjs "$TMP_ROOT/build" "$TMP_ROOT/work"
