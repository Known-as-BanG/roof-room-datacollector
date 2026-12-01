#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$PROJECT_DIR"
export NODE_PATH="$PROJECT_DIR/node_modules"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT
npx tsc src/main/app/application-file-access.ts src/main/blog-writing-packs/*.ts src/main/app/desktop-blog-writing-pack*.ts src/preload.ts \
  --rootDir src --outDir "$TMP_ROOT/build" --module commonjs --target ES2022 --esModuleInterop --strict --skipLibCheck
node tests/integration/app/blog-v2-json-access.integration.cjs "$TMP_ROOT/build" "$TMP_ROOT/work"
