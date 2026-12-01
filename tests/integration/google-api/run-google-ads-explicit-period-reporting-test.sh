#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$PROJECT_DIR"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT
npx tsc src/main/app/desktop-action-conversions-review.ts src/main/app/desktop-search-terms-period-review.ts src/main/sources/google-ads/search-reporting-request.ts src/main/sources/google-ads/action-conversions.ts src/main/sources/google-ads/search-terms-request.ts --rootDir src --outDir "$TMP_ROOT/build" --module commonjs --target ES2022 --strict --skipLibCheck
NODE_PATH="$PROJECT_DIR/node_modules" node tests/integration/google-api/google-ads-explicit-period-reporting.integration.cjs "$TMP_ROOT/build"
