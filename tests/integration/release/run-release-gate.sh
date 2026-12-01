#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(
  cd "$(dirname "${BASH_SOURCE[0]}")/../../.." &&
    pwd
)"

cd "$PROJECT_DIR"

npx tsc --noEmit
npm run lint

bash \
  tests/integration/m2-gate/run-integrated-m2-gate.sh

bash \
  tests/integration/config/run-query-config-adapters-test.sh

bash \
  tests/integration/app/run-google-trends-desktop-controller-test.sh

bash \
  tests/integration/app/run-google-trends-period-selection-test.sh

bash \
  tests/integration/app/run-application-file-access-test.sh

for TEST_SCRIPT in \
  "$PROJECT_DIR"/tests/integration/google-trends/run-*-test.sh
do
  bash "$TEST_SCRIPT"
done

bash \
  tests/integration/export/run-google-trends-export-manager-test.sh

bash \
  tests/integration/sources/run-non-google-source-slices-test.sh

bash \
  tests/integration/file-import/run-current-orders-csv-test.sh

bash \
  tests/integration/file-import/run-ikas-reviewed-file-import-test.sh

bash \
  tests/integration/file-import/run-keyword-planner-manual-csv-test.sh

bash \
  tests/integration/google-api/run-google-api-adapters-test.sh

bash \
  tests/integration/google-api/run-google-ads-search-reporting-gate.sh

bash \
  tests/integration/google-api/run-google-credential-composition-test.sh

bash \
  tests/integration/google-api/run-ads-reviewed-quick-run-test.sh

bash \
  tests/integration/google-api/run-gsc-reviewed-quick-run-test.sh

bash \
  tests/integration/google-api/run-keyword-planner-reviewed-api-test.sh

bash \
  tests/integration/app/run-desktop-multisource-flow-test.sh

bash \
  tests/integration/app/run-desktop-connection-ipc-test.sh

bash \
  tests/integration/app/run-desktop-connection-main-ipc-test.sh

bash \
  tests/integration/app/run-desktop-credential-availability-composition-test.sh

bash \
  tests/integration/app/run-production-source-composition-test.sh

bash \
  tests/integration/app/run-desktop-retry-export-test.sh

bash \
  tests/integration/export/run-data-package-exporter-test.sh

bash \
  tests/integration/export/run-production-data-package-loader-test.sh

bash \
  tests/integration/blog-writing-packs/run-blog-writing-pack-gate.sh

bash \
  tests/integration/task-packages/run-ads-optimization-pack-gate.sh

bash \
  tests/integration/app/run-ads-optimization-pack-slice-c-gate.sh

bash \
  tests/integration/serpapi/run-serpapi-source-test.sh

bash \
  tests/integration/serpapi/run-serpapi-reviewed-on-demand-test.sh

bash \
  tests/integration/freshness/run-freshness-lifecycle-test.sh

bash \
  tests/integration/serpapi/run-live-serpapi-command-test.sh

bash \
  tests/integration/bitkimark/run-live-bitkimark-command-test.sh

bash \
  tests/integration/bitkimark/run-bitkimark-reviewed-http-xml-test.sh

bash \
  tests/integration/sqlite/run-workspace-connection-mutations-test.sh

bash \
  tests/integration/app/run-workspace-connection-metadata-test.sh

bash \
  tests/integration/google-api/run-google-oauth-credential-acquirer-test.sh

bash \
  tests/integration/app/run-macos-osascript-secret-ingress-test.sh

bash \
  tests/integration/serpapi/run-serpapi-credential-acquirer-test.sh

bash \
  tests/integration/app/run-serpapi-provisioning-security-test.sh

bash \
  tests/integration/app/run-workspace-connection-management-service-test.sh

bash \
  tests/integration/google-api/run-google-workspace-connection-management-test.sh

bash \
  tests/integration/app/run-desktop-connection-write-main-ipc-test.sh

bash \
  tests/integration/app/run-desktop-connection-write-ipc-test.sh

bash \
  tests/integration/app/run-desktop-connection-write-composition-test.sh

bash \
  tests/integration/app/run-desktop-ui-smoke-test.sh

bash tests/integration/app/run-functional-task-recovery-test.sh
bash tests/integration/app/run-functional-task-recovery-ui-test.sh

echo 'PASS RELEASE-GATE-001: deterministic Core, Google Trends, desktop file access, configuration, validation, and export gates completed'
