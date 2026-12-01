# RoofRoom Data Collector — Project Specification

**Status:** Canonical product and Release 1.0 scope
**Scope:** Stable product boundary, source scope, integrity requirements, package boundaries, and release acceptance

---

## 1. Product definition

RoofRoom Data Collector is a local-first, modular, multi-source desktop evidence collector.

Its governing workflow is:

```text
Collect
→ Preserve
→ Validate
→ Normalize where deterministic
→ Document
→ Package
→ Export
```

Normalization and packaging are downstream representations. They never replace authoritative raw provider evidence.

RoofRoom collects trustworthy provider evidence for downstream use.

The primary workflow is Workspace → saved preset or supported sources/datasets →
review account/property/keywords/dates and other source parameters → collection
Run → accepted evidence with provenance → that Run's export folder. The user
manually imports delivered files into ChatGPT Projects for external analysis.
Supported, authorized APIs should replace repetitive provider-site visits where
available. Explicit imports and controlled provider exports remain valid alternatives.

It is not an analysis, SEO, advertising, merchandising, scoring, recommendation, strategy, or decision engine.
In-app LLM analysis, content generation, business decisions and automatic ChatGPT
uploads are outside the product boundary.

---

## 2. Product goals

RoofRoom should:

1. reduce repetitive acquisition/import work;
2. support independent source modules behind one source-neutral Core;
3. prefer verified and supported acquisition paths;
4. preserve original provider evidence whenever practical;
5. keep every accepted dataset traceable through Workspace, Run, Job, Attempt, artifact, validation, request, and observation context;
6. validate before canonical acceptance;
7. surface unsupported, malformed, blocked, partial, or unavailable outcomes truthfully;
8. preserve retry/resume history;
9. preserve provider-native meaning and missing-value semantics;
10. produce provenance-preserving packages/exports without becoming an analysis layer.

Reliability, auditability, reproducibility, and recoverability take priority over collection speed.

---

## 3. Product architecture boundary

RoofRoom is:

> **One desktop application with multiple independent source modules sharing one Core.**

Core owns shared lifecycle, privileged infrastructure, persistence, evidence lifecycle, credential boundaries, freshness, validation coordination, packages/export eligibility, and desktop coordination.

Source modules own provider-specific acquisition, parsing, normalization, semantic validation, readiness requirements, and provider error mapping.

Google Trends is the reference browser-export source, not the generic product model.

Detailed ownership belongs in `ARCHITECTURE.md`.

---

## 4. Release 1.0 source scope

Release 1.0 includes the source families whose acquisition paths passed approved feasibility gates.

Current implementation status belongs in `PROJECT_HANDOFF.md`.

### Google Trends

- dataset: Interest Over Time;
- acquisition: controlled Playwright + provider CSV export;
- values `0..100` are relative interest, not search volume;
- comparison-group context remains significant;
- Search Term and Topic remain distinct.

### Google Search Console

Official Search Analytics API.

Supported logical datasets include:

- query-only `QUERY`;
- Query × Page `QUERY_PAGE`.

Reviewed task shapes include adjacent 28-day query windows and Query × Page 28-day, 90-day, and long-window collection.

Preserve property identity, dimensions, requested dates, returned dimensions, provider limitations, raw pages, and native clicks/impressions/CTR/position.

### Google Ads SEARCH reporting

Official Google Ads REST SearchStream.

Approved family:

```text
google-ads-search-reporting
```

SEARCH-only datasets:

- `CAMPAIGN_PERFORMANCE`
- `AD_GROUP_PERFORMANCE`
- `KEYWORD_PERFORMANCE`
- `SEARCH_TERMS`
- `AD_PERFORMANCE`
- `RSA_ASSET_PERFORMANCE`

The legacy `google-ads-search-terms` / `search_term_view` path remains compatible.

Performance Max and materially different Google Ads modes/resources require separate scope and evidence.

### Keyword Planner historical metrics

Primary: official Google Ads API.
Fallback: manual provider CSV import.

Preserve keyword, average monthly searches, competition/index, monthly history, and returned bid metrics.

API and file-import provenance remain distinct.

API-only 3-month and YoY change fields may be derived deterministically from accepted monthly history under the locked data contract; they must be labelled derived and remain null when comparison evidence is unavailable or invalid.

Manual CSV change fields remain provider-exported source evidence.

### İkas Products

Manual Products XLSX import.

The implemented mode is `FILE_IMPORT`, not direct API acquisition. Direct İkas API
collection is desired future feasibility/scope work; API availability, access and
dataset mapping must be established before an implementation commitment.

Preserve the original workbook and evidence-backed production mapping.

Blank stock or unavailable values remain missing.

### Bitkimark public site

Bounded standard HTTP + sitemap/XML.

Preserve request/final URL context, response metadata, raw XML, sitemap relationships, `loc`, and nullable `lastmod`.

Do not infer a content change merely from `lastmod`.

### SERP

On-demand SerpApi acquisition.

Preserve query context, location/language/device, retrieval time, raw provider JSON/metadata, organic evidence, and provider-returned features.

Do not convert this evidence into intent, commercial-fit, page-type, SEO, or marketing recommendations inside the Collector.

### Google Analytics 4 — separately approved extension

The approved `docs/superpowers/specs/2026-10-03-google-analytics-4-source-design.md`
extends the earlier release baseline. The local source implements official Google
Analytics Data API `runReport` acquisition for `GA4_CONTENT_PERFORMANCE` (Content
v1/v2 contracts) and `GA4_PAID_FUNNEL`, with source-owned normalization and distinct
semantics. This corrects the former blanket GA4 exclusion; it does not expand scope
to arbitrary GA4 reports, event-grain acquisition or Orders/economics. Current
verification and delivery limits belong in `PROJECT_HANDOFF.md`; source code or
deterministic checks alone do not establish runtime or live-provider acceptance.

### Excluded / future

Semrush is a future scope/feasibility item, not implemented acquisition or an active
Release 1.0 commitment.

Merchant Center, unsupported Google Ads modes, arbitrary crawling/imports,
continuous SERP tracking and other providers require separate approved scope and
feasibility. No new Release 1.0 source commitment follows from this reconciliation.

---

## 5. Acquisition policy

Preferred order:

```text
supported official API
→ supported first-party export/UI
→ controlled browser automation
→ explicit file import or manual intervention where required
```

Conceptual acquisition modes:

```text
BROWSER_EXPORT
OFFICIAL_API
FILE_IMPORT
HTTP_XML
THIRD_PARTY_API
```

Source, dataset, source mode, and acquisition mode remain separate concepts.

---

## 6. Workspace and lifecycle boundary

A Workspace is the first-class brand/business owner of Runs.

A Run may contain Jobs from multiple sources.

A Job is the independent execution/resume/retry unit.

A retry creates a new immutable Attempt.

One Workspace may have at most one active Run under the implemented active-status contract.

All supported acquisition modes use the same trust lifecycle:

```text
intent
→ readiness
→ Run / Jobs
→ Attempt
→ acquire/import
→ preserve raw candidate
→ parse
→ validate
→ accept/warn/reject
→ normalize where deterministic
→ document/provenance
→ package eligible evidence
→ export
```

---

## 7. Security and provider policy

RoofRoom must not:

- store user passwords in ordinary application data;
- expose OAuth tokens, API keys, client secrets, or equivalent secrets to renderer state;
- put secrets in ordinary config, logs, exports, or documentation;
- depend on the user's normal browser profile;
- copy sessions without explicit consent;
- bypass CAPTCHA, 2FA, anti-bot protections, quotas, or rate limits;
- use CAPTCHA solvers or proxy rotation for evasion.

Authentication, configuration, access, manual intervention, quota, and provider failures are operational states, not dataset-validation outcomes.

---

## 8. Data-integrity rules

### Raw evidence

Raw provider/file evidence remains authoritative and immutable whenever practical.

Normalized, metadata, validation, package, and export artifacts remain separate.

### Missing is not zero

Missing, withheld, absent, unavailable, and numeric zero are different states.

Missing remains null/absent/blank according to the representation.

### Source semantics

Do not invent generic `score`, `demand`, `search_volume`, `commercial_value`, or equivalent fields that erase provider meaning.

### Requested versus observed

Requested context and provider-proven observed context remain distinct.

Never copy a requested value into an observed field merely because the provider omitted evidence.

### Execution versus validation

A successful API response, browser action, download, import, parse, or file write does not automatically prove a trustworthy dataset.

---

## 9. Credential, readiness, and freshness boundary

Credentials remain behind privileged Core/main-process boundaries.

Workspace connection state exposes only safe metadata and readiness.

Freshness remains independent from:

- credential readiness;
- execution;
- validation.

On-demand, manual-import, due, stale, fresh, and unknown states must not be collapsed into execution status.

---

## 10. Package boundaries

### Production Data Package

General accepted-raw Run export is the primary Collector delivery capability.
It packages one selected Run's eligible evidence, preserving independent source
Jobs and provenance without cross-source analysis or automatic cross-Run merging.
A Blog collection Run and an Ads collection Run produce separate delivery folders.
Each folder may contain multiple native raw files, manifests and appropriate
supporting artifacts. No new cross-Run consolidation is requested.

General export success is independent of specialized Blog/Ads completeness rules.
Missing Blog v2 mandatory fields, freshness or finality cannot by themselves block
an otherwise eligible general accepted-raw export. Actual acceptance, identity,
byte integrity and export eligibility remain mandatory; partial/warning/failure
outcomes must stay truthful. Specialized packages retain their own stricter rules.

**General Run export destination selection:** on
every general Run export invocation, ask for a destination parent directory and
create an identifiable Run-specific child inside it. Cancelling creates no export.
Do not silently overwrite existing output. Preserve original application-owned
evidence and historical Attempts; verify paths/integrity/provenance behind the
privileged boundary. Report the actual exported location and collection/export
status, including partial, warning, missing-evidence and failure outcomes.
Application-owned export storage alone does not satisfy native destination
selection. `TEST_STRATEGY.md` defines the focused acceptance boundary;
`PROJECT_HANDOFF.md` records implementation and verification status.

### Task Packages

Task Packages assemble compatible accepted evidence. They do not authenticate, call providers, retry, or own acquisition.

`ADS_OPTIMIZATION_PACK v1` follows this boundary.

Its name does not authorize optimization recommendations; the package contains provider-native evidence and deterministic provenance only.

### Blog Writing Pack

`BLOG_WRITING_PACK v1` is a fixed single-Run derived package over accepted evidence.

It records truthful coverage and excludes out-of-recipe evidence.

It does not recollect, retry, create Attempts, mutate Run/Job state, or perform blog-topic/page-type recommendations.

Existing specialized Blog v2 multi-Run drafts, readiness and JSON publication
mechanics remain distinct from general Run exports. Preserve their frozen
requirements/evidence and mandatory source/freshness/finality/integrity blockers;
do not reinterpret incomplete specialized delivery as success. Their detailed
contract stays in `DATA_CONTRACTS.md`. Further specialized field-compliance work
is separately approved work, not a prerequisite for general Collector delivery.

---

## 11. Desktop product boundary

The desktop may:

- manage Workspaces;
- show safe source readiness/connection state;
- manage reusable presets/settings;
- review supported collection tasks;
- start explicit work;
- show progress and remediation;
- resume/retry/cancel where Core reports the action eligible;
- open accepted evidence;
- build/open/reveal supported packages.

Renderer remains presentation and user intent only.

Privileged filesystem, database, browser, provider clients, credentials, and package verification remain in main/Core.

---

## 12. Storage and provenance

SQLite stores operational state and references, not an analytical warehouse.

Canonical raw evidence remains in application-owned storage.

Accepted evidence must remain traceable to relevant:

- Workspace;
- source/dataset/mode;
- Run;
- Job;
- Attempt;
- raw artifact;
- checksum where available;
- retrieval/import time;
- validation;
- requested and observed context.

Exact persisted contracts belong in `DATA_CONTRACTS.md`.

---

## 13. Testing policy

Normal automated tests and CI must not call live providers.

Use deterministic fixtures, mocks, fake sources, local files, and controlled local dependencies.

Live/provider acceptance is explicit, limited, separately authorized, and quota-aware.

Detailed verification depth belongs in `TEST_STRATEGY.md`.

---

## 14. Source implementation gate

A new source or materially different provider mode enters through:

```text
feasibility/acquisition proof
→ source contract
→ implementation approval
→ one vertical slice
→ deterministic regression
→ limited explicit live acceptance where required
```

Historical documentation alone does not create implementation scope.

---

## 15. Release acceptance rule

A claimed Release 1.0 capability is complete only when the relevant implementation:

- uses the shared lifecycle;
- preserves canonical raw evidence and provenance;
- preserves missing/null semantics;
- validates source-specific meaning;
- keeps operational failure separate from dataset quality;
- preserves retry/resume history;
- exposes safe desktop/IPC behavior;
- packages/exports only eligible evidence;
- has deterministic regression coverage;
- has live/provider evidence only where that claim is explicitly made.

Unsupported or unverified modes must fail visibly.

### Collector v1 — Definition of Done

Collector v1 is functionally **DONE** when all seven criteria are demonstrated for
the agreed supported acquisition and delivery scope:

1. **Collection:** A user selects a Workspace and supported source/dataset or saved
   preset, reviews provider-specific inputs and starts a Run through an implemented,
   authorized acquisition path.
2. **Evidence preservation:** Actual provider responses or native source files
   remain attributable to Workspace, Source, Dataset, Run, Job, Attempt, Artifact
   and Validation. Requested values are not observations; missing is not zero.
3. **Run-scoped export:** Eligible evidence from one selected Run exports without
   automatically combining unrelated Runs. Blog and Ads Runs have separate delivery
   folders; one Run may contain several source-specific raw files.
4. **Export destination:** Every general Run export invocation offers native
   parent-directory selection and creates an identifiable Run-specific child.
   Cancellation creates no export; existing output is not silently overwritten;
   unsafe destinations fail safely; canonical raw evidence remains unchanged.
5. **Integrity and truthful outcomes:** Exported native raw bytes have verified
   integrity and provenance. Manifests distinguish collected evidence from
   unavailable, missing, failed, partial, NO_DATA and LOW_DATA outcomes where
   applicable. Export completion never fabricates complete source coverage.
6. **Verification:** Relevant focused deterministic checks and affected regressions
   pass. The actual packaged Electron collection/export boundary is verified where
   required for this milestone, including destination selection, cancellation,
   separate Run folders and integrity. Existing supported behavior does not regress.
7. **Downstream usability:** Delivered files support manual import into ChatGPT
   Projects. RoofRoom performs no LLM analysis, strategy, scoring, recommendations
   or automatic ChatGPT upload.

This is a fixed functional delivery milestone, not a requirement for perfect
implementation or unlimited source coverage. These are acceptance criteria, not
a claim that the current application satisfies them. Current status belongs in
`PROJECT_HANDOFF.md`; verification depth remains in `TEST_STRATEGY.md`.

Record evidence states distinctly for each claimed capability:

- **PLANNED:** Approved requirement; behavior is not implemented.
- **IMPLEMENTED:** Required behavior exists in the relevant code.
- **DETERMINISTICALLY VERIFIED:** Relevant tests passed against that implementation.
- **RUNTIME / PACKAGED VERIFIED:** Applicable actual desktop/package behavior passed.
- **LIVE-PROVIDER VERIFIED:** Separately authorized real source acquisition passed.
- **DELIVERY VERIFIED:** Claimed end-to-end delivered files, integrity, provenance
  and outcomes were independently verified.

Claim only the state demonstrated by available evidence. Functional implementation
does not establish live-provider acceptance; deterministic tests do not establish
packaged behavior. Missing live-provider permission or authorization is a separate
acceptance gap: stop at the demonstrated level rather than repeat speculative
coding. An unmet mandatory milestone criterion still prevents declaring it DONE.

#### Explicit non-goals for Collector v1 completion

New Semrush acquisition, direct İkas API acquisition, additional unapproved
sources/datasets, complete specialized Blog v2 seven-family delivery, additional
Ads package requirements and new fixed date-window task variants are not automatic
completion prerequisites. Neither are automatic ChatGPT integration, AI analysis
or recommendations, arbitrary UI polish, repository-wide refactoring, further code
reduction without an actual defect or approved cleanup task, or live-provider/
packaged verification unrelated to the claimed milestone.

Any separately approved work retains its own scope. All previously approved
specialized Blog/Ads contracts, source semantics and historical compatibility
remain intact; this milestone does not delete or relax them.

---

## 16. Authority routing

| Need | Authority |
|---|---|
| Current state / next action | `PROJECT_HANDOFF.md` |
| Architecture | `ARCHITECTURE.md` |
| Persistence / nulls / provenance | `DATA_CONTRACTS.md` |
| Validation | `VALIDATION_SPEC.md` |
| Verification depth | `TEST_STRATEGY.md` |
| Source onboarding | `SOURCE_MODULE_GUIDE.md` |
| Historical decisions | `DECISIONS.md` |

---

## 17. Governing product rule

> **Collect trustworthy evidence, preserve its meaning and provenance, and package it without manufacturing facts or decisions.**
