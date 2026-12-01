# RoofRoom Data Collector — Test Strategy

**Status:** Canonical verification strategy
**Primary rule:** Normal automated tests and CI never call live providers

---

## 1. Goal

Use the smallest deterministic evidence set that proves the changed boundary reliably.

Testing protects:

- evidence preservation;
- Run/Job/Attempt correctness;
- persistence/migration integrity;
- source semantics;
- null/zero behavior;
- requested/observed separation;
- validation;
- credential/IPC boundaries;
- package integrity;
- resume/retry/cancellation behavior.

---

## 2. Test levels

### Unit

Pure parsing, validation, mapping, serialization, state transitions, helpers.

### Integration

SQLite, filesystem, Core orchestration, source adapters, credentials, IPC, package stores/exporters, local HTTP.

### Renderer/UI

User-visible intent/state/remediation/action availability.

### Packaging/runtime

Electron composition, packaged resources, signing/runtime startup, safe open/reveal behavior.

### Live-provider acceptance

Explicit, separate, minimal, quota-aware proof of current provider behavior.

Never routine regression.

Google Ads customer metadata uses
`tests/integration/google-api/run-customer-metadata-test.sh`: strict mock-only
request/context/parser checks plus disposable SQLite Core acquisition, validation,
reopen and accepted-reference integrity/lineage rejection. Missing/conflicting
observations retain rejected Attempt evidence. This gate never reads production
credentials, calls providers, imports production captures or proves live acceptance.

Growth dual-window planning uses
`tests/integration/google-api/run-growth-search-terms-test.sh`: disposable Core
metadata evidence, accepted-reference validation, explicit account binding,
missing/invalid/conflicting/tampered proof, membership drift, account-calendar
midnight/month/leap/DST boundaries under a different host timezone, frozen
next-day Start and tamper rejection, distinct 7/30 Job/raw identities and
independent mocked collection outcomes. Existing standalone Ads Review and
metadata gates, desktop multi-source flow, and preset catalog/seed regressions
cover compatibility. No production evidence or credentials are used.

The six-report W30 desktop task uses the same Growth gate for exactly six unchanged v2 native Job/query identities, owning account and ACCEPTED timezone evidence, zero-write Review, saved-preset preservation, scope tampering, same-day Start and expiry/account drift after asynchronous proof reading. `bash tests/integration/app/run-six-report-review-ui-test.sh` exercises the actual React renderer with the controller and synthetic readiness/proof: successful scope/query display and a blocked metadata Review, without Start or writes. This localhost test is not packaged or provider acceptance. Any optional packaged check follows section 18 and records credential/readiness limitations separately.

The W7, WP30 and W90 six-SEARCH window tasks are covered by `bash tests/integration/app/run-six-report-windows-test.sh` (resolved dates and six schema-v2 Jobs), by the Growth gate's per-window Review/Start freeze tests, and by the three renderer reachability checks in `bash tests/integration/app/run-six-report-review-ui-test.sh`. All are offline; none is packaged or provider acceptance.

Explicit Google Ads periods use `bash tests/integration/google-api/run-google-ads-explicit-period-reporting-test.sh` (exact request dates, account-timezone completed-day status), `bash tests/integration/export/run-google-ads-evidence-export-test.sh` (CSV/XLSX rows, null versus zero, pending labels, separate actions) and `bash tests/integration/app/run-explicit-period-review-test.sh` (controller Review, tamper and next-day rejection, SQLite reservation). No live provider is used.

Action-specific conversion reporting uses `bash tests/integration/google-api/run-google-ads-action-conversions-test.sh` for strict v4 input/query/parser rules, null-versus-zero, date-basis isolation, ownership/grain/date checks and disposable Core → persisted raw → validation → reopen → actual normalized/raw export. It preserves independent rejected native unsupported errors and accepted NO_DATA without fallback or fabricated rows. `bash tests/integration/app/run-action-conversions-review-test.sh` covers accepted action reference integrity/lineage, 18 frozen scopes, advertiser-local W7/W30/WP30, leap boundary, actual SQLite Start reservation, tampered action/basis/account/proof/source set and next-day rejection. `bash tests/integration/app/run-action-conversions-ui-test.sh` exercises the actual renderer with real controller connection views, native action names/categories, all selected Jobs and blocked evidence; Start/provider/preset writes are forbidden there. No gate imports production evidence or accesses providers. Direct six-report source/validation/Review regressions protect legacy schemas without a broad suite.

Change History configuration uses the same disposable ACCEPTED metadata fixtures
in `run-growth-search-terms-test.sh` for account timezone versus a different host
timezone, invalid/expired/overlong/mixed periods, proof integrity/conflicts,
Review/Start tampering, eligible next-day Start and expiry during asynchronous
proof reading. `google-ads-change-history/run-google-ads-change-history-gate.sh`
checks the six-field absolute GAQL, exclusive next-day bound, required LIMIT,
end-day/fractional-second/month/leap/year boundaries, pre-request expiry and
missing timezone proof, and 9999/10000/10001-row coverage behavior. The validator
test sums multiple envelopes and preserves rejected raw bytes. Deterministic
checks establish configuration behavior, not live API acceptance or web-history
completeness. No normal test reads production metadata or calls Google Ads.

---

## 3. Verification-depth rule

### Local/pure change

```text
focused deterministic test
```

### Shared/reused contract

```text
focused test
+ affected regressions
```

### Persistence / filesystem / IPC / credential / package-integrity change

```text
focused integration
+ affected regressions
```

### Slice/checkpoint boundary

Run the relevant broader deterministic gate.

### Release/runtime boundary

Run release/package/runtime verification only when that boundary is part of the claim.

### Live behavior

Use the smallest separately authorized live acceptance that cannot be proven locally.

Do not run broader gates merely for reassurance.

---

## 4. Default development loop

```text
inspect relevant live code + directly affected contract
→ smallest failing deterministic test where practical
→ observe RED
→ minimum compatible implementation
→ observe GREEN
→ affected regressions if required
→ diff/check
```

Do not repeatedly rerun unchanged gates.

---

## 5. Live-provider policy

Normal unit, integration, regression, release-gate, and CI commands must not call:

- Google Trends;
- GSC;
- Google Ads;
- Keyword Planner;
- SerpApi (legacy source, offline contract v2 and real-controller Review runners: `tests/integration/serpapi/run-serpapi-v2-contract-test.sh` and `run-serpapi-v2-review-test.sh`);
- any future provider.

A live command must be:

- explicitly authorized;
- bounded;
- quota-aware;
- non-destructive;
- separate from deterministic verification;
- stopped on auth/manual/rate-limit/quota/security intervention.

Do not assert unstable exact business metrics.

---

## 6. Fixture policy

Provider fixtures should preserve enough sanitized structure to prove:

- source/dataset identity;
- acquisition/source mode where relevant;
- encoding/media shape;
- parser behavior;
- validation behavior;
- provider limitations needed by the test.

Never commit credentials, cookies, tokens, production secrets, or unnecessary private account identifiers.

---

## 7. Shared Core coverage

Relevant Core tests cover:

- Workspace ownership;
- one-active-Run enforcement;
- multi-source Run membership;
- source-keyed Job identity;
- nullable GT-only query groups;
- immutable Attempts;
- retry atomicity;
- reconciliation/resume/cancellation;
- migrations and integrity;
- artifact state/storage/checksum;
- provenance;
- validator dispatch;
- credentials/readiness;
- freshness;
- renderer/main privilege boundaries;
- package/export eligibility.

Use fake source-neutral collaborators where provider behavior is irrelevant.

---

## 8. Source coverage

Managed GSC prerequisites use `tests/integration/google-api/run-gsc-finalized-review-test.sh`
and `tests/integration/app/run-gsc-finalized-review-ui-test.sh`. Reuse the existing
injected ApiRequester and real disposable SQLite/Core source/validator lifecycle:
test exact-scope reuse and authorized refresh, refusal/readiness/provider failures,
LOW_DATA/rejected native evidence, delayed concurrent reads, post-consent and late
Products-check drift, tampered/raw-repackaged Start, unchanged historical records,
Saved Presets and Last Run Settings. The real renderer checks updated Review in
all three Start consumers without report reservation. No live provider or
production credential/data access belongs in these gates. Packaged native consent
and provider acceptance remain separate explicitly authorized checks.

Each implemented source adds only the tests needed for its own contract:

- request/input mapping;
- parser/normalizer;
- source validation;
- missing/null/zero semantics;
- malformed/non-data behavior;
- provider operational error mapping;
- raw preservation;
- provenance;
- Core integration;
- UI/IPC only where exposed;
- package/export eligibility.

Detailed trust semantics belong in `VALIDATION_SPEC.md`.

---

## 9. Acquisition-mode coverage

### Browser export

Test verified interaction contract, bounded waits, provider-state mapping, byte capture, browser ownership, fail-closed behavior.

### Official API

Mock/sanitize requests, pagination/streaming, responses, auth/quota mapping, cancellation, raw preservation, provenance.

### File import

Use controlled fixture files for path validation, original-byte preservation, format detection, encoding/workbook parsing, malformed input, null semantics.

Persistent İkas lifecycle: `NODE_OPTIONS=--experimental-sqlite bash
tests/integration/file-import/run-ikas-reviewed-file-import-test.sh` covers actual
disposable Core import, active-pointer persistence/reopen, no-file Review, strict
IPC, explicit historical activation, failed/cancelled/successful replacement,
Workspace isolation, corruption, frozen Start, local-calendar/DST age without
expiration, original Blog membership and Run-scoped export isolation. Pending
explicit import intent survives database/application restart and sibling retry.
The mixed-import case also publishes/reloads actual Blog v1 dataset, workbook and
manifest files: original-import Products rows/provenance are retained, the mixed
Run reports Products MISSING with an empty Products worksheet, and explicit v2
membership retains the original identity while incomplete fields block publication.
`NODE_OPTIONS=--experimental-sqlite bash
tests/integration/app/run-ikas-snapshot-ui-test.sh` exercises actual React,
handler/controller and synthetic accepted evidence: explicit activation, 0/7-day
timestamp display, restart, no-picker Review, Workspace switch and invalid evidence.
Quick Run, Home preset and preset-editor Review distinguish executable Jobs from
reused accepted import identity and explain the Run-export/Blog-selection boundary;
invalid evidence must not be presented as accepted reuse.
It blocks external requests and never presses Start/imports/reads credentials.
These gates do not open production storage or establish packaged acceptance.

### HTTP/XML

Use fixtures or local HTTP for content mismatch, XML parsing, relationships, duplicates, optional fields, raw-response preservation.

GA4 Content metric batching uses `bash tests/integration/google-analytics-4/run-google-analytics-4-gate.sh`
(request/source-runtime/validation/parser compatibility plus the batching subgate).
Synthetic cases cover 8/10/13/20/21/35 metrics, invalid configurations, independent
pagination, key-based joins, absent/zero observations, duplicates, exact group/schema
provenance, NO_DATA and later-group HTTP/transport failure. Future metric-schema
fixtures must keep saved v2/v3 evidence readable. The Blog GA4 compliance gate
protects legacy field meanings/presence. The general raw-evidence export gate uses
disposable SQLite Runs for grouped native/normalized export and rejected partial
candidates in one failed Attempt. No gate reads production state/credentials or
calls a live provider. Use the existing Node 24 runtime (or the required SQLite
flag on older Node) for SQLite integration; no runtime installation is needed.

### Third-party API

Mock success/no-results/errors/quota/request context/raw evidence.

---

## 10. Credential and security coverage

Where affected, prove:

- secrets never cross renderer IPC;
- secrets do not appear in logs/config/exports/findings/packages;
- safeStorage/credential references behave correctly;
- masked native secret ingress does not place secrets in argv/temporary files/clipboard;
- cancellation/failure preserves prior valid credential state;
- source readiness reflects real configuration state.

---

## 11. Freshness coverage

Where affected, prove:

- freshness is deterministic;
- readiness/freshness are separate;
- accepted completed evidence advances last success;
- failed/rejected/candidate evidence does not;
- on-demand sources do not become refresh loops;
- clock logic is controllable.

---

## 12. Package coverage

### Production Data Package

Prove accepted-only loading, source separation, integrity/provenance, no raw mutation.

For general Run export destination selection, focused deterministic
IPC/filesystem and renderer checks must prove:

- Each export invocation opens destination-parent selection; cancellation creates
  no output and retains no misleading success or previous-Run receipt.
- The selected Run produces an identifiable child beneath the chosen parent;
  separate Blog/Ads Runs remain separate folders with no automatic cross-Run merge.
- Existing output is refused without silent overwrite; unsafe or inaccessible
  destinations produce meaningful errors through the privileged boundary.
- Exported raw bytes match authoritative size/SHA-256 and preserve exact
  Workspace/Run/Job/Attempt/Artifact/Validation provenance; source evidence and
  historical Attempts remain unchanged.
- Otherwise eligible general raw export remains available despite unrelated
  specialized Blog/Ads completeness blockers, while real acceptance/integrity
  failures still block and missing evidence is never fabricated.
- Completion reports the actual destination and truthful collection/export
  success, warning, partial, missing-evidence or failure status.

Verify the native directory picker and any general-export Open/Reveal behavior
in the actual runtime only when those interactions are implemented and in scope.
Synthetic or specialized-package Open/Reveal checks do not establish general
export behavior. Live collection → accepted evidence → Run export requires a
separately approved exact provider/Workspace/scope and production export; prior
bounded acceptance does not prove expanded source coverage. Documentation-only
changes need documentation checks, not application or packaging QA.

### `ADS_OPTIMIZATION_PACK v1`

Prove exact compatibility, current/previous window rules, no reconstruction, deterministic evidence reuse, immutable publication, safe manifest/table/workbook validation, trusted desktop Review/Start/Open contracts.

### `BLOG_WRITING_PACK v1`

Prove fixed recipe filtering, truthful coverage, Keyword Planner provenance separation, immutable publication, package/data consistency, workbook structure, trusted Build/Open/Reveal, and no acquisition/retry side effects.

---

## 13. Resume/retry/cancellation coverage

Where supported, prove:

- accepted work is not recollected unnecessarily;
- interrupted state reconciles before new work;
- retry creates a new Attempt;
- retry ownership/active-slot changes are atomic;
- earlier evidence remains preserved;
- quota/manual conditions do not loop;
- cancellation does not fabricate provider interruption.

---

## 14. UI / IPC coverage

Test only behavior exposed by the changed slice:

- safe source/connection state;
- remediation actions;
- reviewed inputs;
- start/resume/retry/cancel intent;
- progress;
- accepted-evidence opening;
- package review/build/open/reveal;
- rejection of invalid renderer inputs.

Privileged objects and secrets must not cross IPC.

---

## 15. Evidence claims

Keep distinct:

```text
test exists
test ran
test passed
release gate passed
package built
packaged runtime accepted
live provider accepted
```

Historical PASS evidence is historical.

Do not claim a later changed implementation passed unless the relevant gate was rerun.

Current verification state belongs in `PROJECT_HANDOFF.md`.

---

## 16. Release/checkpoint gate

At a release or substantial shared checkpoint, require the relevant combination of:

- shared Core deterministic coverage;
- affected source suites;
- credential/security coverage where changed;
- freshness coverage where changed;
- UI/IPC coverage where changed;
- package/export integrity;
- type/lint/build checks where required by the boundary;
- packaging/runtime checks when claimed;
- explicit live acceptance only when separately authorized.

No live provider request belongs inside the ordinary deterministic release gate.

---

## 17. Governing test rule

> **Prove the changed boundary with the minimum sufficient deterministic evidence; use live providers only for explicit proof that cannot be established locally.**

## 18. Manual isolated packaged QA

Packaged QA is explicit and separate from routine deterministic/release gates.
First run `bash tests/integration/app/run-packaged-qa-isolation-test.sh` and the
directly affected regressions. Before `npm run package -- --platform=darwin --arch=arm64`,
check that its output target does not overwrite an existing build and preserve any
existing generated `.vite` files. Keep the approved local ad-hoc signing settings for QA builds (the installed
production app may be signed with the user's local Apple Development identity through
`ROOFROOM_MAC_SIGN_IDENTITY` so the keychain grant survives reinstalls);
do not use make, publish, Developer ID signing or notarization for this check.

Independently inspect the actual packaged `app.asar` startup order: QA isolation
must execute before application bootstrap. Only after verifying that boundary,
record a private `packaged-qa-build.json` alongside the `.app`, containing
`schema_version: 1`, the canonical `executable` path, `executable_sha256`,
`asar_sha256` and `verified_isolation_entry: true`. This is a review receipt for
that exact build, never an automatic launch-time stamp. Rebuilt/replaced packages
need fresh verification; missing or mismatched receipts must reject before spawn.

`bash scripts/qa/run-packaged-qa.sh` launches only the expected local macOS output
executable after receipt validation. It explicitly creates a private canonical
temporary root with a marker/token; the early packaged main hook validates the
contract before assigning appData, userData, sessionData/cache, temp, logs, crashes
and downloads. Database, credentials, browser profiles and general export derive
from isolated userData. Invalid/partial/conflicting QA settings fail closed, and
ordinary launches do no QA filesystem/path work. No HOME override establishes
isolation. Effective path diagnostics stay inside the disposable root without tokens.

`bash tests/integration/app/run-packaged-raw-export-acceptance.sh` is an explicit
manual acceptance command requiring that reviewed local build. It prepares the
existing mocked XML/API JSON/XLSX and NO_DATA/LOW_DATA fixtures through native
validation/persistence in disposable state, then uses the real packaged renderer,
preload IPC, loader and filesystem exporter. Preparation in compiled Node code
does not establish packaged provider acquisition. No live collection, OAuth or
real credential workflow is permitted. The QA default-session network guard is
additional protection; it does not intercept Node fetch or Playwright.

Keep runtime/export receipts, raw evidence and screenshots in the disposable root
for review. Only launcher-owned QA processes may be stopped. General export has no
dedicated open/reveal action; do not claim those interactions from another flow.
Packaged synthetic delivery never establishes live-provider or release acceptance.

The three-fix Collector v1 integration uses
`bash tests/integration/app/run-collector-v1-integration-test.sh`: injected Ads
responses and an opaque CSV share one disposable persisted Run. Its explicit
`packaged-collector-v1.acceptance.cjs <compiled-build-root> <candidate-root>`
companion uses that reviewed candidate, real renderer/IPC and native destination
selection to check both export modes, missing/null goals, rejected HTTP evidence,
byte/provenance integrity, overwrite refusal and normal Quit. It seeds evidence
with compiled sources/Core; it does not establish packaged provider acquisition.
Use absolute arguments and the project dependency path for the compiled modules.


`bash tests/integration/app/run-ads-b-trends-binding-test.sh` verifies the saved
Ads B versioned binding, exact groups/settings, unbound defaults, unpersisted markers,
multi-source Job planning, copied/renamed and legacy preset ownership, and Start
tamper rejection. It uses synthetic state and intercepts reservation.
`bash tests/integration/app/run-preset-duplication-ui-test.sh` uses the real renderer
with the real controller and synthetic storage to verify visible saved-source flags,
Save/Duplicate/Review consistency, one-source/five-Job planning, and retained
original/Keyword Planner/orders configuration. Only localhost is permitted; no
provider, import, export or production Run is created.


`bash tests/integration/app/run-trends-only-start-test.sh` verifies real disposable
SQLite Review/Start with retained disabled Growth settings (no Ads connection or
metadata dependency), exact five Trends Jobs, active Growth authorization, stale
proof/account/scope rejection and Trends tamper rejection. No collector executor
or provider is instantiated; synthetic reservations never touch production.
