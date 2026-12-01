# RoofRoom Data Collector — Data Contracts

**Status:** Canonical contracts reconciled with schema v8 and current source/package contracts
**Scope:** Persisted IDs/states, null semantics, provenance, source-native meaning, and package evidence rules

---

## 1. Contract principles

1. Preserve source meaning.
2. Missing is not zero.
3. Raw evidence is immutable whenever practical.
4. Requested and observed context remain distinct.
5. Execution and validation are separate domains.
6. Source, dataset, source mode, and acquisition mode are separate.
7. Stable machine IDs and human labels are different concerns.
8. Documentation does not perform a migration.

---

## 2. Serialization

Persisted JSON/database fields use `snake_case`.

Dates:

```text
YYYY-MM-DD
```

Persisted timestamps:

```text
UTC ISO 8601 ending in Z
```

Provider-native calendar dates remain dates unless the provider contract proves otherwise.

---

## 3. Current source identities

Implemented source/module identities include:

| `source_id` | Acquisition | Main dataset(s) |
|---|---|---|
| `google-trends` | `BROWSER_EXPORT` | `INTEREST_OVER_TIME` |
| `google-search-console-query` | `OFFICIAL_API` | `QUERY` |
| `google-search-console-query-page` | `OFFICIAL_API` | `QUERY_PAGE` |
| `google-ads-search-terms` | `OFFICIAL_API` | `SEARCH_TERMS` |
| `google-ads-search-reporting` | `OFFICIAL_API` | six SEARCH reporting datasets |
| `google-ads-customer-metadata` | `OFFICIAL_API` | `CUSTOMER_METADATA` (backend evidence path) |
| `google-keyword-planner` | `OFFICIAL_API` | `KEYWORD_HISTORICAL_METRICS` |
| `google-keyword-planner-csv` | `FILE_IMPORT` | `KEYWORD_HISTORICAL_METRICS` |
| `ikas-products` | `FILE_IMPORT` | `PRODUCTS` |
| `bitkimark-sitemap` | `HTTP_XML` | `SITEMAP_URLS` |
| `serpapi` | `THIRD_PARTY_API` | `GOOGLE_SERP` |

Google Trends query-group IDs match the live implementation contract and remain GT-specific.

Current Run IDs:

```text
rr_<UTC timestamp>_<6 lowercase hex>
```

Current Workspace IDs:

```text
ws_<UTC timestamp>_<6 lowercase hex>
```

---

## 4. Current persisted statuses

### Run

```text
PENDING
RUNNING
MANUAL_ACTION_REQUIRED
RETRY_REQUIRED
COMPLETED
COMPLETED_WITH_WARNINGS
FAILED
CANCELLED
```

### Execution

```text
PENDING
RUNNING
VALIDATING
COMPLETED
FAILED
CANCELLED
MANUAL_ACTION_REQUIRED
RETRY_PENDING
```

### Validation

```text
NOT_RUN
VALID
LOW_DATA
NO_DATA
INVALID_SCHEMA
ERROR_NOT_DATA
DATE_MISMATCH
QUERY_MISMATCH
```

Operational auth/config/quota/provider/import failures are not automatically validation statuses.

---

## 5. Readiness and freshness domains

Source readiness and desktop remediation are separate from freshness.

Safe readiness may represent states such as ready, configuration required, connection required, file required, manual action required, unavailable, or error according to the implemented boundary.

Freshness is source-neutral and conceptually includes:

```text
FRESH
DUE
STALE
IMPORT_NEEDED
ON_DEMAND
UNKNOWN
```

Do not collapse readiness, freshness, execution, and validation into one state.

---

## 6. Workspace / Run / Job / Attempt

```text
Workspace
└── Run
    └── Job
        ├── Attempt 1
        └── Attempt N
```

### Workspace

Stores first-class brand/business identity.

### Run

Requires `workspace_id`.

May contain Jobs from multiple sources.

One Workspace may have at most one active Run in the implemented active-status set.

### Job

Independent execution/resume/retry unit.

Identity within a Run:

```text
source_id + job_key
```

`query_group_id` is nullable and GT/legacy-specific.

Non-GT Jobs use no fake query group.

### Attempt

Immutable execution history.

Retry creates a new Attempt and preserves previous attempts/artifacts/validations/error evidence.

---

## 7. Artifact contract

Current kinds include:

```text
RAW_SOURCE_FILE
METADATA_JSON
VALIDATION_JSON
NORMALIZED_CSV
EXPORT_XLSX
LOG_FILE
```

Current states:

```text
CANDIDATE
ACCEPTED
ACCEPTED_WITH_WARNING
REJECTED
SUPERSEDED
```

Artifact provenance includes Run/Job/Attempt/source identity, path, media type, byte size, SHA-256 where available, and timestamps.

Raw evidence is never rewritten into normalized output.

---

## 8. SQLite boundary

Current schema version:

```text
8
```

Implemented tables:

```text
schema_migrations
workspaces
runs
jobs
attempts
artifacts
validations
saved_collection_presets
workspace_last_run_settings
workspace_source_connections
```

There is no general analytical warehouse.

Credential secrets remain outside SQLite.

Freshness is derived from accepted completed Job history.

---

## 9. Evidence lifecycle

```text
provider/file bytes
→ RAW_SOURCE_FILE / CANDIDATE
→ parse
→ source validation
→ ACCEPTED | ACCEPTED_WITH_WARNING | REJECTED
→ optional deterministic normalization
→ metadata / validation / package / export artifacts
```

Rejected raw evidence remains preserved when practical.

Only eligible accepted evidence enters normal packages/exports.

---

## 10. Provenance baseline

Accepted evidence must remain traceable to relevant:

```text
workspace_id
run_id
job_id
attempt
source_id
source_mode
dataset_type
acquisition mode
raw_artifact_id
raw_relative_path
byte_size / sha256 where available
retrieved_at / imported_at
validation_status
requested context
observed context where proven
application/schema version
```

Provider-specific provenance may add fields required by that source.

Do not force unrelated provider metadata into a generic record.

---

## 11. Requested versus observed

Examples:

```text
requested dates      / observed dates
requested dimensions / returned dimensions
requested country    / observed country
requested mode       / observed mode
requested device     / observed device
```

Requested values must not populate observed fields without provider evidence.

Unavailable observed values remain missing.

---

## 12. Missing and numeric semantics

Canonical missing representations:

```text
JSON   → null or absent optional field
SQLite → NULL
CSV    → blank
XLSX   → empty cell
```

True numeric zero remains zero only when actually returned or deterministically derived under an approved contract.

Do not turn parse failures, blanks, withheld values, absent stock, or unavailable provider metrics into zero.

Provider-native units remain explicit.

---

## 13. Source-native semantics

### Google Trends

`relative_interest` is provider-native 0–100 relative interest.
The provider's `<1` cell (above zero, below one) is kept as `relative_interest: null` with
`relative_interest_bound: LESS_THAN_ONE`; it is never coerced to 0 or 1. Empty cells stay null with no bound.

Comparison-group context remains part of identity/meaning.

Do not convert it to absolute search counts.

The Interest Over Time CSV parser recognizes the observed `Category:` and Turkish
`Kategori:` preambles and maps the observed weekly `Hafta` header to internal `Week`.
It preserves the provider's category text and raw bytes. Source validation accepts
exact `Tüm kategoriler` as the verified Turkish equivalent of requested All Categories
(`All categories` provider label); geography/query/date/value checks remain strict.
Unknown preamble or temporal labels and unverified category equivalents fail closed.

The desktop Interest Over Time task accepts configured `query_group_ids` only;
names and terms resolve from trusted configuration, never renderer query text.
Omitted IDs select all configured groups. Omitted `date_mode` retains the existing
rolling 24-calendar-month policy; `EXPLICIT` requires valid ordered ISO dates and
cannot also specify a rolling policy. Review freezes the selected groups, terms
and exact requested range. Start rechecks that scope at the Review resolution
time, including when source task IDs were cleared but the root reviewed task
still identifies Google Trends. Invalid, unknown, duplicate or altered selections
fail before reservation. Requested dates remain distinct from observed bucket starts.

The persisted `BITKIMARK_ADS_B_V1` query-group binding selects the application-owned
approved Ads B terms with ordered GT01–GT05 selectors and rolling 24 calendar months.
Explicit saved copies retain that input version independently of display name or
the original preset. New copies omit the legacy parent `preset_id`; existing
records need no rewrite. Review verifies the current saved origin's persisted
marker and records that preset's own ID in the resolved binding. Start rechecks
that current owner/marker and approved scope; unpersisted/unknown bindings, missing
owners and altered reviewed terms fail closed. Unbound presets retain shared-group
resolution. Inline renderer text is still not a trusted definition.

Preset duplication preserves the editor's explicit included flags and configuration;
it never infers a source selection from the preset name. The editor represents
saved source configurations even when no current catalog task matches them, and
can reversibly change their included flag without discarding native inputs.
Displayed task counts include only enabled configurations. Existing presets,
Runs and evidence are never silently migrated or rewritten.

### Google Search Console

Keep `QUERY` and `QUERY_PAGE` contracts distinct.

GSC country scope provenance: Newly reviewed `google-search-console-query` and `google-search-console-query-page` executions freeze `country_filter: "TUR"` in the resolved source configuration and each planned Job `source_context`. The provider request uses the corresponding native `country` dimension filter without changing dataset dimensions. Historical Jobs without `source_context.country_filter` remain unfiltered; absence must not be interpreted as `"TUR"` or as a measured value. Unsupported explicit country values are invalid. The reviewed request scope and raw provider responses remain separately traceable.

Preserve clicks, impressions, CTR, position, dimensions, property/search-type/date context, raw response pages, and provider limitations.

#### Finality discovery and frozen two-current-Job Review

`gsc-finality-discovery` is a separate support-evidence task on the existing
`google-search-console-query-page` source (`FINALITY_DISCOVERY`, not a performance
report). Its one native `all`/`date`/`web`/`TUR` request scans 56 Pacific calendar
dates through the current Pacific date. This is a bounded discovery horizon,
never a presumed lag, comparison dataset or reporting interval. The raw artifact
is a version-1 source-owned envelope containing the exact request, unchanged
native response JSON and collector-observed UTC receipt. Normal Run/Job/Attempt,
Artifact, metadata and Validation records bind it. A valid positive
`first_incomplete_date` validates the boundary evidence; absent metadata/empty
responses remain retained `LOW_DATA` evidence without an invented cutoff.
Empty date rows with independently valid positive metadata do not create zero
observations or invalidate the boundary. Malformed scope/metadata is invalid.

The `gsc-finalized-current-28-days` desktop Review reads only
same-Workspace, exact-property accepted discovery artifacts, reverifies their
bytes/hash/size and completed Attempt/Validation lineage, and freezes the latest
receipt's evidence identity. A newer inconclusive receipt blocks fallback to an
older positive cutoff. For cutoff F, both reports request [F-28, F-1], inclusive;
the discovery request must cover that interval. The exact URL-prefix or Domain
property, `web`, `TUR`, Pacific calendar, endpoints and proof reference are frozen.
Only `google-search-console-query` / `gsc-query-current-28` and
`google-search-console-query-page` / `gsc-query-page-current-28-days` are included.
The existing comparison task is separate and is never implicitly included.

For this enabled task in presets or Quick Run, each fresh Review/Start checks the
exact accepted scope and Pacific-day validity. Valid proof is reused without
acquisition. Missing, expired or mismatched proof triggers one managed discovery
prerequisite only after main-owned native consent for the exact Workspace,
property, Web/TUR scope and date interval. Readiness, binding and day are rechecked
after asynchronous consent/readback before reservation. Overlapping requests for
the same Workspace/property share proof loading and discovery, without duplicate
consent or acquisition. Disabled GSC settings do not trigger the prerequisite.

Discovery remains a separate ordinary support Run/Job/Attempt using the existing
source, executor and validator. It uses createRunFromJobPlans and does not replace
Saved Presets or Last Run Settings. Report planning resumes only after the normal
accepted-evidence reader verifies fresh positive proof. Denial, unavailable
readiness, operational failure, rejected/corrupt or inconclusive evidence leave a
clear blocker and preserve all native/history records; no fallback or retry loop.

Start uses the existing frozen-intent/reservation path and a main-owned copy of
the last issued finalized Review in that session. Modified/unissued intent and
raw repackaging cannot authorize discovery or report reservation. Property, scope,
proof drift or a changed Pacific day requires a renewed Review. Start rechecks
after other asynchronous prerequisites, directly before reservation. Its safe IPC
response is either the ordinary DesktopRunState or `{ review_required: DesktopReview }`.
When proof needs refreshing, discovery is managed first; a fresh Review is then
returned and shown in Quick Run, Home and preset-editor flows for confirmation,
with exact GSC scope/dates. No report Run is created by that renewal response.
After restart the user must obtain a fresh Review; stale in-memory intent is not
persisted as authority. Review cannot
silently substitute dates, another property or a newer evidence identity. Both
scoped sources reuse the version-2 final/all companion before their report
request and require its positive boundary to match the frozen cutoff. Changed,
missing or inconsistent proof blocks report acquisition without retargeting.
Successful native supporting responses in this blocked case remain a clearly
labelled `gsc-finality-blocked.json` candidate (`report_acquired: false`) with
companion metadata; validation fails and no performance dataset is accepted.
The legacy `query_page_request_started_at` field records report-request start for
both scoped grains. Native report dimensions, metrics and default final semantics
are unchanged. This establishes latest-at-acquisition evidence, not a Blog
publication-time freshness policy or exhaustive query/page coverage.

Both native report adapters retain 25,000-row pages and the existing 100-page
bound. A full last page at that bound is uncertain extraction: native candidate
pages and already acquired companion metadata are preserved with
`gsc_pagination.status = PAGE_CAP_REACHED`, and validation fails instead of
accepting a complete dataset. Provider-intrinsic top-row/privacy/dimension limits
remain even below the collector cap. Missing observations are never zero-filled.

#### Query × Page finality evidence boundary

Google documents inclusive Pacific-time request dates and finalized returned data
for `dataState=final` or omission. `first_incomplete_date` is documented for
`dataState=all` with date grouping when the range contains incomplete points;
dates without data are omitted. See the [Search Analytics query reference](https://developers.google.com/webmaster-tools/v1/searchanalytics/query).
Query/page grouping can drop data; see [Google's data limitations](https://developers.google.com/webmaster-tools/v1/how-tos/all-your-data).

These guarantees do not independently establish the latest eligible 28-day
interval or complete daily coverage. Absence of `first_incomplete_date` is not
coverage proof. Query × Page requests keep query/page dimensions, use the supported
`web` search type explicitly, and preserve full raw response pages. They continue
to omit `dataState`; that default guarantee is distinct from an explicitly captured
request mode. Historical missing property/type/date evidence is never backfilled.

**Date observations and whole-window proof (2026-10-23):** the existing separate
`final`/date request for the exact selected 28 days preserves observed/missing date
keys. Legacy version 1 evidence showing all 28 keys establishes date presence,
not whole-window finality. Missing rows are unreported dates, never numeric zero
or automatically incomplete dates. Query × Page observations remain separate.

New version 2 companion evidence adds one `all`/date request for the same selected
property, web type and optional country scope, from selected start through the
collector's current `America/Los_Angeles` date. Its exact request, unmodified JSON
response and observed UTC response receipt are preserved. A valid positive
`metadata.first_incomplete_date` after selected end supports that every selected
day precedes the provider's incomplete boundary. This inference from Google's
documented first-incomplete-date semantics does not depend on dates having rows.
Absent metadata cannot supply that inference. No finalization lag is assumed.

New source collections with an explicit frozen `site_url` and exactly 28 requested
dates acquire the final/date response and all/date probe before Query × Page
collection in the same Attempt. The supported
search type is `web`; unsupported explicit types fail before acquisition. The
companion keeps the same optional country scope, requested property/type/endpoints/
state/grouping, unmodified response body and collector-observed UTC response receipt.
The existing native Attempt metadata stores it as
`acquisition_metadata.gsc_date_coverage`, separate from the Query × Page raw array.
Its envelope binds Run, Job, Attempt, frozen context and raw artifact identity.
Version 2 records `query_page_request_started_at` with
`COLLECTOR_OBSERVED_REQUEST_START` origin. A cutoff received after that start cannot
retroactively establish finality of earlier collected aggregates. Request-start
and supporting response receipts after the evaluation instant also block.

Accepted loading checks this envelope and response shape. New drafts freeze the
metadata's Attempt/path/SHA-256/byte-size reference in optional `gsc_date_coverage`;
readiness and publication reverify it without attaching later evidence to older
drafts. Supporting metadata is copied byte-exactly through the existing publication
metadata mechanism if publication otherwise becomes eligible. There is no join to
another Run or automatic evidence selection. Legacy absence stays absence.

Source-owned inspection reports actual observed/missing dates and finality status:
SUPPORTED, INCOMPLETE_WINDOW, MISSING_PROOF, MISSING_BOUNDARY, INVALID_PROOF,
CONTEXT_MISMATCH or FUTURE_EVIDENCE. Positive proof can satisfy whole-window finality
even with no date rows; it creates no observations or metrics. Property/type/window/
country mismatch, invalid timing or contradictory Query × Page metadata blocks.
Malformed all/date responses remain raw supporting evidence, produce INVALID_PROOF,
and do not invalidate independent native Query × Page rows. Unavailable supporting
requests are not retried and do not grant proof. The legacy final/date/envelope
trust checks remain strict; native validity and Blog eligibility stay separate.
Unbound or non-28-day Jobs retain their acquisition behavior without new date proof.
Supported desktop Query × Page Quick Runs require an explicit property selection
from the safe Workspace connection view. The selector starts blank, Review is
unavailable until selection, and a changed selection invalidates Review. Review
and Start reject missing, invalid, changed, or conflicting property identities;
the exact selected `site_url` is frozen in each Query × Page Job and is used by
both the Query × Page request and its companion date request. URL-prefix paths
and `sc-domain:` identities are not rewritten. Desktop Query × Page Jobs cannot
fall back to the active connection when their frozen property is absent. Taskless
legacy Jobs retain their prior configured-property compatibility, without gaining
a fabricated property observation or Blog coverage proof. Query-only Job behavior
is unchanged.

Blog v2's mandatory `gsc_finality` blocker describes missing or unsupported
**selected-window finality**. Exact endpoints, finalized returned rows and legacy
date presence alone cannot clear it. With verified proof, publication context reports
`finality: SELECTED_WINDOW_FINALIZED`; otherwise it reports NOT_ESTABLISHED.
The selected 28-day window must also end immediately before the captured incomplete
boundary to satisfy the latest interval at that receipt; historical finalized
windows receive `gsc_latest_window` / WINDOW_MISMATCH without retargeting dates.

The remaining evidence-policy decision is how the selected interval is established
as the **latest eligible** one at actual package creation. Historical complete
date evidence does not establish that claim. A separate mandatory
`gsc_latest_window` blocker preserves this publication-time limitation even when
selected-window finality is verified. No finalization lag, assumed
availability date, cutoff lifetime or probe freshness threshold is approved.
The Query × Page row-loss limitation remains explicit; date evidence does not
resolve it. Missing support remains blocked; 30-day aggregates cannot be reduced
into unsupported 28-day observations.

### Google Ads SEARCH reporting

Approved SEARCH-only datasets:

```text
CAMPAIGN_PERFORMANCE
AD_GROUP_PERFORMANCE
KEYWORD_PERFORMANCE
SEARCH_TERMS
AD_PERFORMANCE
RSA_ASSET_PERFORMANCE
```

Preserve dataset/resource identity, provider-native units, date/segment context, and raw SearchStream evidence.

Existing `google-ads-search-reporting` tasks acquire dataset schema v2 by default. Historical schema v1 Job contexts remain readable for preserved evidence, but current provider reacquisition must not run under a v1 context. The separate Google Ads — Conversion-Date Performance task explicitly acquires schema v3 only for `CAMPAIGN_PERFORMANCE`, `AD_GROUP_PERFORMANCE`, and `KEYWORD_PERFORMANCE`; other v3 dataset selections fail before provider access.

For `CAMPAIGN_PERFORMANCE`, `AD_GROUP_PERFORMANCE`, and `KEYWORD_PERFORMANCE`, schema v2 additionally preserves provider-native:

- `conversions_from_interactions_rate`
- `cost_per_conversion`
- `conversions_value_per_cost`
- `search_top_impression_share`
- `search_absolute_top_impression_share`

`search_top_impression_share` and `search_absolute_top_impression_share` remain distinct from `top_impression_percentage` and `absolute_top_impression_percentage`.

`cost_per_conversion` preserves the provider field as a numeric value and is not renamed into the `_micros` canonical field family.

Schema v3 retains all standard v2 conversion fields and adds four distinct provider-native numeric fields: `conversions_by_conversion_date`, `conversions_value_by_conversion_date`, `all_conversions_by_conversion_date`, and `all_conversions_value_by_conversion_date`. A provider `null` remains null and a true zero remains zero. A missing selected v3 metric fails validation rather than becoming zero. Raw SearchStream artifacts and immutable Job context preserve the source, account, exact requested dates, and schema version. Accepted v3 rows remain available through the Production Data Package loader; they do not satisfy `ADS_OPTIMIZATION_PACK v2` schema-v2 requirements.

The conversion-date desktop task fixes the three v3 datasets and uses the existing Google Ads reporting connection. Review resolves the connected customer ID and exact dates into its Job plans without changing reusable configuration. Start rejects a changed account. A selection that attempts colliding v2/v3 Jobs under the same `source_id + job_key` is blocked before Run creation.

The unsaved desktop task `google-ads-search-reporting-30-days` fixes exactly the six existing schema-v2 Jobs. Review resolves the owning reporting connection and all qualifying ACCEPTED same-advertiser customer metadata; no host timezone or live metadata lookup is used. It freezes the last 30 completed advertiser-local calendar days, account, timezone proof and existing native queries in the existing reviewed intent. Job contexts retain their strict eight-field contract. Start revalidates that scope, current owning account and advertiser calendar day before reservation; a changed day requires a new Review instead of advancing frozen dates. Review does not write presets, Runs or evidence. Credential readiness remains separate from planning and provider acceptance.

The same six-SEARCH schema-v2 workflow also has three fixed unsaved window tasks: `google-ads-search-reporting-7-days` (`TODAY_MINUS_7_TO_YESTERDAY`), `google-ads-search-reporting-previous-30-days` (the 30 completed days immediately before the W30 range, computed by shifting the W30 range back 30 calendar days) and `google-ads-search-reporting-90-days` (`TODAY_MINUS_90_TO_YESTERDAY`). Each uses the same Review, frozen-intent, account, timezone-proof, native-query and Start revalidation rules as the W30 task and plans exactly six unchanged schema-v2 Jobs. On reference date 2026-10-27 they resolve to 2026-10-20..26, 2026-08-28..09-26 and 2026-07-29..10-26. Supplied dates, Jobs or accounts are rejected. These tasks do not change the W30 range, evidence or persistence, and NO_DATA remains a valid provider result rather than a failed acquisition.

#### Action-specific conversion reporting (schema v4)

The `google-ads-action-conversions` task (Quick Run or persistent Saved Preset, approved 2026-11-12) reuses the existing `google-ads-search-reporting` connection, transport and evidence/export lifecycle. Three separate dataset types are `ACTION_CONVERSIONS_CAMPAIGN`, `ACTION_CONVERSIONS_AD_GROUP`, and `ACTION_CONVERSIONS_KEYWORD`, using campaign/ad_group/keyword_view. Existing six-report schema-v2 defaults and historical v1/v2/v3 evidence remain unchanged. These v4 datasets do not satisfy specialized six-report recipe inputs.

Users explicitly select an ACCEPTED/VALID same-Workspace/account `CONVERSION_ACTIONS` raw artifact, exact native action resources, grains, windows and date bases. Main reuses the existing accepted-evidence loader to verify bytes/hash and Run/Job/Attempt/Artifact/Validation lineage. Review freezes selected native action identity/settings and artifact provenance plus accepted advertiser timezone evidence; it does not recollect metadata. Native `PURCHASE` category does not prove a confirmed commercial purchase: names, categories and owners remain separate observations, with no cross-action sum, deduplication or inferred reclassification.

W7/W30 end yesterday in advertiser-local time; WP30 is the immediately preceding 30 days. On reference date 2026-10-27 these resolve to 2026-10-20..26, 2026-09-27..10-26 and 2026-08-28..09-26 respectively. Each grain/window/date-basis has a distinct immutable Job key `<dataset_type>__<window_id>__<date_basis>` and raw filename. All three grains/windows and both bases produce 18 Jobs; selected actions are segmented within each native response, not combined.

v4 context includes the existing source/dataset/resource/customer/SEARCH/date identity plus `action_resources`, `date_basis`, `window_id`, and accepted `time_zone`. `INTERACTION_DATE` selects only conversions/conversions_value/all_conversions/all_conversions_value; `CONVERSION_DATE` selects only the four by_conversion_date counterparts. Both use native date/action segments. Results preserve exact native action resource/name/category, account/currency/timezone, campaign/adgroup/criterion keys and nullable native metrics. Missing fields remain null, observed zero remains zero, and an omitted action/date row is never generated. The raw metadata records exact query, API version and HTTP status. Unsupported native query combinations retain rejected raw bytes and explicit `UNSUPPORTED` metadata/findings; they are not NO_DATA or retried with fallback semantics.

Start re-reads accepted action/timezone evidence and compares the frozen configuration, selected actions, Jobs, queries, account, source set and advertiser day before reservation. A new day requires Review again. A Saved Preset stores the same explicit inputs (customer, accepted artifact ID, exact resource lines, grains, date bases, and either windows or explicit dates) and must be its only included source. Review and Start revalidate the accepted evidence and advertiser day exactly as for Quick Run; a changed day or artifact requires Review again. Blog v2 specialized reporting-window requirements are unchanged. Official reference: https://developers.google.com/google-ads/api/docs/conversions/reporting and v25 fields for metrics/segments/campaign/ad_group/keyword_view. Deterministic compatibility does not establish live-provider acceptance.

#### Explicit Google Ads periods and CSV/XLSX delivery (P0)

- `google-ads-search-terms-period` (Quick Run or Saved Preset, approved 2026-11-12, must be the only included source) reviews one explicit inclusive SEARCH_TERMS period. Its single Job is dataset schema v2 plus `period_time_zone` (accepted advertiser time zone; valid for SEARCH_TERMS only). The GAQL filter is `segments.date BETWEEN` the requested dates. SELECT includes `customer.currency_code`; rows carry `currency_code` (null when absent). Cost and CPC stay native micros.
- Action-specific reporting accepts `date_mode: 'EXPLICIT'` with `requested_date_start`/`requested_date_end` in place of `windows`. Those Jobs use `window_id: 'EXPLICIT'` and key `<dataset_type>__EXPLICIT__<date_basis>`.
- Completed-day semantics: the requested period is never shortened or replaced. Review records `period_status_at_review` (`PENDING_FINAL_DAY` when the requested end is on or after the advertiser-local reference day). Export labels each row `day_status_at_acquisition` (`INCOMPLETE_AT_ACQUISITION` when its date is on or after the advertiser-local day at acquisition) and each table `period_status_at_acquisition`. Start on a different advertiser day requires Review again.
- Delivery: package writers (normal and raw Run export) add `google-ads-search-terms-period.csv`, `google-ads-action-performance.csv`, `google-ads-conversion-actions.csv` for tables that have rows, plus `google-ads-evidence_<run>.xlsx` with sheets `SEARCH_TERMS_PERIOD`, `ACTION_PERFORMANCE`, `CONVERSION_ACTIONS`. Missing values stay blank; true zeros stay `0`. Each action resource remains its own row, and purchase and add-to-cart are never summed or reclassified.
- Configuration rows are a current snapshot: `snapshot_kind = CURRENT_CONFIGURATION_SNAPSHOT` with `snapshot_acquired_at`, never historical configuration.
- Google Ads Search Reporting acquisitions record the collector-observed `response_received_at` (UTC, origin `COLLECTOR_OBSERVED_RESPONSE_RECEIPT`) in acquisition metadata; export `acquired_at` and `snapshot_observed_at` then use that receipt with `acquisition_timestamp_origin = PROVIDER_RESPONSE_RECEIPT`. Historical artifacts and Configuration snapshots without a receipt keep `artifact_created_at` as an explicit `ARTIFACT_CREATED_AT_PROXY_NO_PROVIDER_RECEIPT` proxy, never backfilled. CSV tables carry `acquisition_timestamp_origin` and `artifact_created_at`.

#### v25 FROM-specific optional metric availability

The native SEARCH queries omit only these unsupported resource/metric pairs:

| FROM resource | Unavailable native SELECT fields |
| --- | --- |
| `campaign` | `metrics.conversions_value_per_cost` |
| `ad_group` | `metrics.conversions_value_per_cost`, `metrics.search_budget_lost_impression_share`, `metrics.search_click_share` |
| `keyword_view` | `metrics.search_budget_lost_impression_share` |

Supported occurrences remain selected. This applies to existing v2 and v3 builders;
source, schema, Job identity, remaining fields, filters and dates are unchanged.
A canonical optional null is not a fabricated observation: consult the exact
request/resource availability and preserved native key presence to distinguish
unavailable, absent and explicit provider null. Observed zero stays zero. Historical
raw observations remain readable and are never blanked or recalculated because a
new query omits a field. No ROAS or share replacement is synthesized.

Reporting failures reuse the source-owned Ads error mapper. The existing failure
code/message retains HTTP status, safe category/provider enum codes, sanitized
request ID and up to three unique field-location strings as bounded JSON. Each
location has at most eight elements; only known SearchStream request field names
are allowed, with optional nonnegative int32 indexes. Unknown or malformed paths
are omitted. Provider free-text messages, triggers, credentials and request headers
are not copied into ordinary logs or renderer errors. Historical failures are not
backfilled.

Review/Start still freezes exact native queries. The existing retry path does not
revalidate a persisted Run's frozen Review query against a changed builder. A
query-corrected retry of a pre-correction frozen Run therefore has no demonstrated
reviewed identity compatibility: require a separately reviewed new Run and explicit
live authorization. Preserve the old Run and accepted evidence; do not silently
combine evidence across Runs.

Legacy `google-ads-search-terms` remains compatible.

### Google Ads customer metadata evidence

`google-ads-customer-metadata` is a separate backend-only official-API source,
not a seventh performance report or fifteenth configuration snapshot. Its single
`CUSTOMER_METADATA` Job freezes explicit numeric `customer_id`, `resource_mode:
customer`, `source_mode: OFFICIAL_API` and `dataset_schema_version: 1`.
`createGoogleAdsCustomerMetadataJobPlan` supplies that bounded plan. The existing
Ads connection/requester supplies authentication; collection refuses a different
connected account before any request. There is no new credential or migration.

Each source collection call makes only `SELECT customer.id, customer.time_zone
FROM customer`; it has no source-local retry and requires original successful
response bytes. Core owns normal Attempt/raw Artifact/validation/metadata
persistence. Acquisition metadata records the fixed query, HTTP status and actual
response receipt instant. Missing raw bytes fail; malformed observations are
preserved as rejected raw evidence rather than discarded or fabricated.

Validation requires exact context/lineage and byte integrity, a Core acquisition
receipt, exactly one native SearchStream customer matching the selected ID, and
a provider-observed named IANA timezone. Preserve the original timezone separately
from its ICU-canonical name. Fixed offsets, locale abbreviations, invalid names,
missing metadata, duplicate/conflicting rows and identity mismatches are invalid;
an empty lookup is not accepted NO_DATA. No host/locale/request timezone is used.

`readAcceptedGoogleAdsCustomerMetadata` resolves only an explicit Workspace/Run/
Job/Artifact/customer reference through the existing accepted-raw loader. It
requires COMPLETED/VALID Job, ACCEPTED raw Artifact, completed owning Attempt and
matching VALID Validation, verifies SHA-256/size and source context, rechecks the
native observations, and rejects identity drift during reading. Its serializable
reference includes Attempt/Validation IDs, raw hash/size, acquisition timestamp,
provider timezone and canonical timezone. It neither chooses the latest record
nor resolves conflicts across records. Growth planning applies the policy below.

#### Change History period and coverage

New `google-ads-change-history` Reviews require verified ACCEPTED same-Workspace,
same-advertiser customer metadata through the existing integrity/lineage reader.
Missing, conflicting or corrupt timezone proof blocks planning. Review resolves
the rolling policy in `customer.time_zone`, or validates explicit inclusive dates,
and freezes the advertiser, dates, timezone and metadata references in the Job.
Start re-reads the proof at the frozen Review instant and rejects scope/proof drift;
immediately before reservation it checks the current account-calendar retention
window. Expired dates require another Review, never replacement dates. Collection
also checks eligibility before the provider requester, including delayed Jobs.

The period is at most 30 inclusive account-calendar days and has no future end
date. For date-only requests, the earliest start is the account-calendar day
following the instant 30 elapsed days before the current clock. The cutoff day's
midnight is already outside retention; merely allowing current date minus 30 is
unsafe. Review, Start and collection use the same rule, including across DST.
Existing saved `TODAY_MINUS_30_TO_YESTERDAY` intent resolves source-locally to the
fully retained completed days through yesterday (normally 29 days; DST can change
that count). The resolved scope is `EXPLICIT` with its exact dates visible in
Review and frozen in the Job. Explicit expired dates are rejected, never trimmed;
saved preset intent and other sources' 30-day policies are unchanged. The six
existing fields and schema version remain unchanged. GAQL uses absolute date-only
`>= start` and `< day-after-inclusive-end` bounds plus `LIMIT 10000`; no relative
`DURING` window or before/after fields are introduced. These bounds include every
timestamp on the end day, including fractional seconds, and exclude the next day.
See Google's [Change Event](https://developers.google.com/google-ads/api/docs/change-event)
and [GAQL date ranges](https://developers.google.com/google-ads/api/docs/query/date-ranges).

At 10000 or more rows across all response envelopes, validation rejects the
candidate with an explicit uncertain-coverage finding (`INVALID_SCHEMA`, the
existing fail-closed contract status). Core retains the raw candidate/Attempt;
it cannot become accepted COMPLETE evidence. No automatic pagination or new
provider request occurs. Even uncapped results do not prove equivalence to all
rows visible in the Google Ads web Change History. Historical accepted evidence
is not rewritten; new execution requires the verified Review context.

Change History retains actual non-2xx provider response bytes as rejected raw
candidates through the existing Attempt/Artifact/Validation lifecycle. Acquisition
metadata records HTTP status, the safe response-header request ID when available,
API version, exact collector query and sanitized Google Ads diagnostics. Provider
message/trigger text stays in the native raw response, not ordinary metadata.
HTTP errors validate as `ERROR_NOT_DATA` even if the body resembles an empty
success; they cannot become accepted evidence or verified `NO_DATA`. Transport or
OAuth failures without native response bytes do not fabricate an Artifact.
The legacy successful parsed-body fallback is explicitly labelled as serialized,
not native response bytes. No historical evidence is rewritten.

#### Growth Search Terms Review

New Google Ads Growth factory configurations select exactly two legacy Search
Terms tasks (7 and 30 completed days) under a `tasks` array, with no selected
customer. Review requires an explicit numeric advertiser matching the Workspace
Ads connection. The source-owned Growth resolver enumerates ACCEPTED metadata
references for that Workspace/account, verifies each through the reader above,
and blocks missing, invalid or conflicting timezone proof. It never selects the
latest conflicting record. Every consistent reference is retained in deterministic
artifact-ID order; membership changes during reading also block.

Review resolves the calendar date at its own instant in the verified account
timezone, then applies the existing 7/30 calendar-day policies. It freezes both
absolute inclusive ranges, advertiser, timezone and complete `metadata_evidence`
references in the resolved source and each Job context. Reusable inputs remain
rolling requests. Start re-reads the accepted proof, checks the current connection,
and recomputes only at the frozen Review instant; changed evidence, account or
scope requires another Review, with no reservation or collection first.

The two Job keys are `google-ads-search-terms-7-days` and
`google-ads-search-terms-30-days`. Their contexts retain the existing Search Terms
task/resource contract plus `window_task_id`, timezone and proof. Only these
validated window identities use corresponding distinct raw filenames; standalone
filenames and all non-overwrite protections remain unchanged. Jobs, Attempts,
raw artifacts, validations and outcomes remain independent. HOME Review shows
both windows and the account timezone. No persisted presets are migrated or
overwritten by this planning change. Standalone tasks and `ADS_OPTIMIZATION_PACK
v2` retain their existing semantics; this is not full Growth Rebuild readiness.

The October 23 one-time temporary capture remains external, unaccepted metadata.
Its matching raw hash and local successful-check receipt do not supply a reserved
Core Run/Job/Attempt or an accepted Artifact/Validation linkage. This source has
no file-import or automatic-promotion route for that capture. Qualifying metadata
must instead originate in a separately authorized Core acquisition for the
explicit advertiser. Planning never acquires or promotes evidence automatically.

The dedicated `google-ads-search-terms` query additionally selects native
`customer.id` and `customer.time_zone` with its existing SEARCH fields and exact
absolute date endpoints. The shared `google-ads-search-reporting` Search Terms
descriptor retains its existing query. This adds no account lookup, calendar
default or reconstructed provider observation. The source retains returned
`customer.id` / `customer.timeZone` in its raw SearchStream artifact; existing
storage and Artifact SHA-256/size, Run/Job/Attempt/Validation identity and frozen
Blog membership bind that observation. No additional acquisition sidecar is needed.

When a Job explicitly freezes `customer_id`, collection already requires it to
match the active Workspace connection. Native validation of nonempty account-bound
responses also requires matching provider account identity and valid, consistent
timezone evidence through the source-owned account inspector. Empty results retain
NO_DATA without inventing account/timezone observations. Legacy Jobs with no
frozen selection retain their existing validation/read behavior and are not
retroactively bound. Native validation is not a Blog reporting-window verdict.
At publication, the Ads inspector requires observed account identity to agree
with that frozen selection and a valid, consistent provider timezone. Missing
metadata, missing explicit selection and conflicting observations block. Legacy
Jobs/artifacts remain readable without assigning account/timezone retroactively.
Only native SearchStream rows establish this metadata; arbitrary customer fields
attached to legacy flat rows do not create supported account observations.
Desktop Search Terms task detail provides an initially blank account selector using
the existing safe Workspace account view. The user explicitly selects the customer;
the connected account only supplies an available choice and never fills request
identity. Quick Run, preset/generic planning and Start require explicit numeric
`customer_id` in source configuration and freeze it in every new Search Terms Job.
Provided per-Job accounts must agree before managed Jobs are reconstructed. Review
and Start verify the supplied account against the Workspace connection, including
unchanged reusable/resolved account scope. Missing/invalid/conflicting selections
block new Job creation; no account is copied from a prior Job or provider response.
Stored presets with explicit selection retain it; older unbound configurations
must receive an explicit selection. Source execution uses the frozen Job customer
and retains its existing changed-connection guard. Historical Jobs are unchanged.
Existing 7/14/17/30-day desktop date policies are unchanged; only exact last-30-day
account-calendar evidence can satisfy the independent Blog publication check.

Legacy `google-ads-search-terms` tasks also support an explicit inclusive range:
reusable input supplies `date_mode: EXPLICIT`, `requested_date_start` and
`requested_date_end`, without a rolling `date_policy`. Missing mode preserves the
existing rolling task policy. Invalid calendar dates, reversed ranges, unknown
modes and mixed explicit/rolling input fail closed without date substitution.
Resolved explicit source/Job context and the Run snapshot use `date_policy:
EXPLICIT`; the reference date remains the actual Review date. Review displays the
selected account, SEARCH_TERMS dataset, SEARCH campaign type, search_term_view
resource and absolute inclusive endpoints before Start. Managed reviewed scope is
rederived at its original Review timestamp and checked before reservation, together
with current Workspace account binding. No geography, language, device or network
filter is inferred, and no Core Run/Job/Attempt or provider retry policy changes.

`publication_time_context` keeps requested account/endpoints marked
`FROZEN_JOB_CONTEXT`, provider customer IDs, original timezone names and actual
performance dates separately. Its canonical `time_zone` and expected `start_date`
/ `end_date` derive from the explicit PACKAGE_CREATED_AT UTC reference in that
account timezone: yesterday through thirty calendar dates before today inclusive.
Calendar-date arithmetic crosses DST independently of elapsed day length. Exact
requested endpoint equality and observed-date bounds are checked independently.
Only actual dated rows appear in `observed_performance_dates`; sparse/missing
dates are never expanded to zero-activity observations or claimed complete daily
coverage. Raw source bytes and normalized performance mappings are unchanged.

Performance Max is outside this contract.

### Google Ads configuration — Negatives v1

`google-ads-configuration` is an `OFFICIAL_API` current-configuration snapshot source.

Approved dataset schema v1 datasets are exactly:

- `CAMPAIGN_NEGATIVE_KEYWORDS`
- `AD_GROUP_NEGATIVE_KEYWORDS`
- `SHARED_NEGATIVE_KEYWORDS`
- `CAMPAIGN_NEGATIVE_KEYWORD_LISTS`
- `ACCOUNT_NEGATIVE_KEYWORD_LISTS`

The immutable Job context contains exactly source identity, dataset type, provider resource mode, customer ID, and `dataset_schema_version: 1`. This source is not date-windowed and does not support custom date ranges.

The adopted v1 boundary is keyword negatives only. Campaign-direct and ad-group-direct negatives preserve provider criterion identity and require SEARCH campaign scope, provider criterion type `KEYWORD`, and `negative: true`. Shared negative keyword members remain separate shared-criterion evidence. Campaign-list and account-list attachments remain separate provider attachment evidence.

Direct criteria, shared members, campaign-list attachments, and account-list attachments are independent evidence datasets. Do not reconstruct one dataset from another. In particular, an account attachment does not prove or reconstruct the members of its referenced shared set.

Raw Google Ads SearchStream response bytes remain authoritative. Provider identities and provider-native status/type values remain evidence; `REMOVED` is preserved. Optional unavailable provider fields normalize to `null`, never empty strings, zero, or synthetic values. Keyword `system_serving_status` is required for every non-`REMOVED` criterion; a native `REMOVED` criterion that omits it normalizes to `null`, while a present empty value is still rejected.

A structurally valid SearchStream response that normalizes to zero rows may validate as `NO_DATA`. Malformed envelopes or semantic normalization failures fail closed and must not be converted into `NO_DATA`. Missing remains distinct from zero.

This source reuses the existing canonical Google Ads Workspace connection and authenticated requester. It does not create a separate `google-ads-configuration` credential or connection record.

Negatives v1 is not part of an adopted package, preset, analysis, recommendation, or export recipe contract.


### Google Ads configuration — Campaign Settings v1

Campaign Settings v1 adds these provider-native snapshot datasets:

- `CAMPAIGN_SETTINGS`
- `CAMPAIGN_BUDGETS`
- `CAMPAIGN_TARGETING_CRITERIA`

They remain under the existing Google Ads configuration source and Workspace Google Ads connection boundary.

CAMPAIGN_SETTINGS grain: one row per Campaign resource.

Scope is Search-only where required by the provider contract.

Preserved provider-native evidence includes campaign identity, status, advertising channel type, keyword match type, bidding configuration, network settings, geo routing, and returned AI Max-related fields.

CAMPAIGN_BUDGETS grain: one row per CampaignBudget resource.

Budget evidence preserves amount micros, delivery method, explicit shared state, reference count, and provider-native resource relationships.

CAMPAIGN_TARGETING_CRITERIA grain: one row per CampaignCriterion resource.

Accepted targeting types:
- LOCATION
- LANGUAGE
- DEVICE
- AD_SCHEDULE

Targeting evidence preserves provider-native criterion identity, negative LOCATION evidence, observed LOCATION references, resolver provenance, and lossless raw evidence bundle contents.

Human-readable geo fields require provider resolver evidence.

Missing raw evidence, malformed evidence bundles, and reconstructed evidence are not accepted.

REMOVED snapshots remain historical provider observations. No effective-current state is synthesized.

### Google Ads configuration — Conversion Configuration v1

`google-ads-configuration` also owns six provider-native Conversion Configuration schema-v1 snapshot datasets:

- `CONVERSION_ACTIONS` → `CONVERSION_ACTION`
- `CUSTOMER_CONVERSION_GOALS` → `CUSTOMER_CONVERSION_GOAL`
- `CONVERSION_GOAL_CAMPAIGN_CONFIGS` → `CONVERSION_GOAL_CAMPAIGN_CONFIG`
- `CAMPAIGN_CONVERSION_GOALS` → `CAMPAIGN_CONVERSION_GOAL`
- `CUSTOM_CONVERSION_GOALS` → `CUSTOM_CONVERSION_GOAL`
- `CUSTOMER_CONVERSION_TRACKING_SETTINGS` → `CUSTOMER`

Together with the five Negatives v1 datasets, the current `google-ads-configuration` family contains exactly eleven independent dataset types.

Conversion Configuration v1 is a current-configuration snapshot contract. It has no requested date window and keeps `supports_custom_date_range: false`.

Raw Google Ads SearchStream response bytes remain authoritative. Normalized rows preserve provider resource identity, lifecycle/status values, real `false` and zero values, and nullable optional evidence without fabricating replacements.

For `CUSTOMER_CONVERSION_GOALS` and `CAMPAIGN_CONVERSION_GOALS`, `biddable` is a
nullable observation: absent or JSON-null native fields normalize to `null`, never
inferred `false`, zero or an effective bidding setting. Observed `true` and `false`
remain unchanged; present non-boolean values remain invalid. Queries still select
the field. A populated otherwise-valid row remains a row, not `NO_DATA`; original
raw evidence and historical validation decisions are not rewritten.

`CONVERSION_ACTIONS` preserves provider-native action identity, status/type/category/origin, ownership, counting and goal flags, lookback settings, attribution settings, default value/currency settings, and Google Analytics 4 linkage where returned. `include_in_conversions_metric` is preserved only as legacy provider evidence; RoofRoom does not reinterpret it as a current effective-goal decision.

`CUSTOM_CONVERSION_GOALS.conversion_action_resource_names` preserves provider-returned membership exactly. A provider-returned empty array remains `[]`; missing or unproven membership must not be normalized into an empty array.

Requested `customer_id` is immutable request context and must not be copied into observed ownership or conversion-customer fields without provider evidence.

RoofRoom does not derive an effective campaign conversion-goal model from these datasets. It does not infer goal precedence, bidding behavior, or optimization intent.

Conversion Configuration v1 is not part of an adopted package, preset, analysis, recommendation, or export recipe contract.

The family reuses the existing canonical Google Ads Workspace connection and authenticated requester. It does not add a configuration-specific credential, connection type, or Developer Token requirement.

### Keyword Planner

Preserve provider-native monthly history.

For API evidence, `change_3_month` and `change_yoy` may be deterministic RoofRoom-derived fields under the locked month-comparison rules.

They remain null if required evidence is missing or baseline is zero.

Do not widen provider requests merely to manufacture YoY.

For manual CSV, provider-exported change fields remain source-native imported evidence.

### İkas

Preserve original XLSX and exact evidence-backed field mapping.

Blank sale price/stock remain missing.

Do not create storefront URLs when unavailable.

#### Persistent accepted manual import (2026-10-25)

The latest successfully accepted explicit manual Products import remains selected
for its Workspace until an explicit successful replacement or explicit activation
of other accepted evidence. No age-based expiration or automatic provider refresh.
This supersedes the October 6 Run-local-only file-selection lifecycle, without
changing native field mapping, source validation or Blog field eligibility.

The source-owned `data/active-imports/<workspace_id>.json` version-1 manifest
contains only the selected original Workspace/Run/Job/Attempt/Artifact/Validation,
hash/size, original source filename and successful Attempt `completed_at` as
`imported_at`. Core SQLite ownership/acceptance stays unchanged; no schema migration
or startup backfill selects historical evidence. Existing accepted imports require
explicit activation. File selection alone never changes the active pointer.

Desktop execution records an atomic pending Run/Job import intent before Core
execution. Successful completed-Run acceptance activates that explicit intent,
including after retry/continuation/restart. Failed/cancelled replacement preserves
the previous pointer. A delayed older import cannot replace a newer import;
explicit historical activation remains possible. All original evidence is retained.

Every active read verifies accepted completed-Run lineage, Workspace, native XLSX,
size/hash and stable pointer. Missing/corrupt/invalid evidence blocks reuse without
historical fallback. Review freezes the original reference; Start revalidates it
and rejects changed scope/pointer before reservation. Reuse plans no new İkas Job
or Attempt. A mixed Run contains only newly acquired Jobs, with the original
import reference in its configuration; a reuse-only Review needs no new Run.
Saved legacy paths do not silently initiate replacement imports.

Review distinguishes executable Job count from reused accepted imports, displaying
the original filename, Run and Artifact identity. Import READY does not establish
Blog field compliance or publication. General Run export and Blog v1 retain their
Run boundary; Blog v2 requires explicit selection of the original accepted import
and all existing field/provenance/publication checks.

Preset Editor Save Changes imports an explicitly selected Products XLSX through
the existing Core FILE_IMPORT path, then stores its verified `saved_snapshot`
reference in that preset's existing reusable configuration. Only explicit Change
(new file plus Save Changes) or Remove (plus Save Changes) changes the association;
unrelated saves and Workspace active-snapshot changes do not retarget it. Remove
stores a null association, blocking Workspace fallback. Review/Start verify the
saved reference and reuse the original evidence without another İkas acquisition.
The preset displays `READY — X gün önce yüklendi` from the successful import
Attempt completion time, with no age expiration or separate activation step.

UI shows READY, filename, actual successful import timestamp, and nonblocking age
in the user's local calendar days (including 0, DST-safe). Age never changes source
readiness. General export contains only its own Run's artifacts; reused raw is
never copied/relabelled into it. Blog v2 still explicitly selects the original
accepted evidence under the existing same-Workspace cross-Run rules.

### Güncel Siparişler CSV

`current-orders-csv` / `current-orders-csv-import` / `ORDERS_CSV` uses FILE_IMPORT.
The user supplies already-anonymized CSV bytes. Core retains the original file, SHA-256, immutable Run/Job/Attempt lineage, acquisition filename and import timestamp.
Reusable configuration chooses exactly one `file_path` or `accepted_import_artifact_id`. For `file_path`, Review requires a readable regular file and records its SHA-256 and byte size in the reviewed configuration (`file_evidence`). Start refuses a missing, unreadable or changed file before reservation ("Review again"), and the source fails a Job whose file no longer matches the reviewed identity (`FILE_CHANGED_AFTER_REVIEW`) instead of silently importing it. Accepted reuse is same-Workspace, completed VALID orders raw evidence and verifies stored size/hash; its new acquisition metadata links the original import. No external file is needed after acceptance/restart.
Orders are opaque: no normalized order rows or business metrics. The existing native raw-evidence delivery snapshot includes original CSV bytes, source/Run/Job/Attempt/Validation/hash identity and acquisition metadata. No second export attachment mechanism or schema migration is added.

### Bitkimark

Preserve request/response metadata, raw XML, sitemap relationships, `loc`, nullable `lastmod`.

### SERP

Preserve request context, raw JSON/provider metadata, organic result evidence, and provider-returned features.

Do not add analysis/recommendation fields.

**SerpApi contract versions.** Contexts without `contract_version` are the accepted legacy contract: desktop, TR/tr, organic top ten, PAA rows, and no location or `num`. Their request and normalization are unchanged. Contract version 2 is opt-in and requires an explicit `device` (`desktop` or `mobile`, never a silent default), `num=10`, a stable `query_id`, and an optional `location`.

Version-2 sections are split into `requested_sections` (required; each must have a verified normalizer or the request is refused by name) and `optional_sections` (preserved when returned; never blocking). Normalized from the official schemas: organic results (position, title, URL, domain, snippet), `related_questions` (question, snippet as answer, link as source), `related_searches` (query, link, `block_position`), `ads` sponsored results (title, link, description, `source` as advertiser, `displayed_link`, `tracking_link`, `position`, `block_position`, `sitelinks`, `extensions`; items without title and link stay raw-only), `answer_box` and `answer_box_list` for the documented `organic_result`, `calculator_result` and `time` types, `inline_images`, `inline_videos` (including `key_moments`), and `ai_overview` embedded `paragraph` and `heading` text blocks with references. Shopping, local results, organic dates and other SERP features are preserved raw-only when returned.

Each Job records a per-section status that is exclusive: `NORMALIZED`, `PARTIALLY_NORMALIZED`, `RETURNED_RAW_ONLY` (returned and preserved in the raw JSON, not normalized), `EMPTY_OBSERVED` (returned with no content at any depth), `DEFERRED_NOT_FETCHED` (an AI Overview `page_token` without embedded text; the second provider request that Google's documentation describes is not made), or `NOT_RETURNED` (the key is absent). Raw-only and absent evidence is never reported as normalized, and no position, date, answer, snippet, advertiser or feature is derived when the provider does not return it. Sponsored results are never inferred from organic results.

---

## 14. Workspace configuration contracts

Saved Collection Presets and Last Run Settings are Workspace-owned reusable configuration.

A reviewed Run persists its own immutable resolved snapshot.

Run reservation and Last Run Settings update are atomic under the implemented contract.

Workspace source connections store only safe metadata and opaque credential references.

Secret material remains behind the credential-store boundary.

---

## 15. Package contracts

### Production Data Package

Indexes accepted source datasets separately and preserves exact Run/Job/source/artifact/checksum/request provenance.

No cross-source row join is implied.

The ordinary normalized loader includes both GA4 datasets (legacy Content v1,
Content v2, grouped Content v3 and Paid Funnel) using the source-owned immutable-context/raw-bundle
checks and normalizer. All fourteen Google Ads configuration snapshot datasets
use their existing source-owned context checks and normalizers; targeting reads
the preserved SearchStream/geo-resolver bundle, retaining observed location
identity and names. Missing LOCATION resolver evidence fails normalization.
Verified NO_DATA remains an empty dataset. No GA4 field, reporting window, currency
or snapshot metric is inferred to fill absent provider observations. The raw-only
fallback below remains independent of optional normalization.

The primary general Collector export delivers collected provider evidence. It is
independent of specialized Blog v2 field meanings, mandatory source families,
marketing periods and analytical coverage. Historical approved Blog requirements
remain authoritative for Blog packages; they do not govern this general export.

The general desktop path adds `raw/` and `RAW_EVIDENCE.json` (schema version 1)
alongside the existing `MANIFEST.json`, `FAILURES.json`, `DATASETS.json`, normalized
dataset JSON and applicable Keyword Planner companion files. Existing normalized
and specialized package writer contracts are unchanged. Raw files copy the exact
accepted Artifact bytes, retaining the recorded native filename/extension and
media type; no response is regenerated from normalized rows.

Each raw index entry records a safe package-relative path, actual byte size and
SHA-256, Workspace/Run/Source/Dataset/Job/Attempt/Artifact/Validation identities,
accepted validation status and artifact acquisition time. Dataset identity comes
from frozen source context or the existing native normalizer; unavailable identity
stays null. Requested and existing acquisition contexts are sanitized collector
metadata, separate from raw response bytes. Existing observed receipt timestamps
are preserved when present; artifact acquisition time never supplies a missing
response receipt. The original Attempt metadata hash is recorded when available,
but sanitized context is not claimed to be a byte-exact metadata-file copy.
Credentials, authorization/cookies/session secrets and unrestricted import paths
are excluded from exported context; analytics `session_filter` is retained.

Only completed Jobs with actual VALID/LOW_DATA/NO_DATA accepted raw artifacts and
matching persisted completed Attempt/Validation associations can produce raw
files. Existing metadata, when present, must bind that same evidence. Missing
legacy acquisition context stays null. Corrupt, missing, unaccepted or mismatched
raw evidence fails the export. Missing optional normalization instead records
`normalization_status: UNAVAILABLE` and omits normalized rows without inventing
them. The index separately records every Job's execution/validation outcome and
Attempt identities/error codes, including failures and unfinished/cancelled work;
no missing raw file or zero row is manufactured. `SUCCESSFUL_ONLY` keeps its
existing normalized failure-list behavior; the raw index retains actual outcomes.

The desktop export result reports delivered raw file count first, with optional
normalized dataset file count separately (`dataset_count` remains its compatibility
alias). Failed/cancelled Job and unavailable raw evidence counts reflect the whole
Run in both export modes. Missing optional normalization never counts as missing
raw evidence. Accepted `NO_DATA` and `LOW_DATA` files remain actual delivered files
and are counted separately. Successful filesystem publication is distinct from
collection completeness: a Run with unavailable evidence or a status other
than completed/completed-with-warnings is incomplete; accepted empty/low-data or
persisted completion warnings remain warnings. Legacy results without raw counts
display their count as unavailable, rather than reporting a fabricated zero.

General desktop export accepts terminal Runs and stable `RETRY_REQUIRED` Runs
with at least one completed Job whose accepted raw Artifact has actual
`VALID`/`LOW_DATA`/`NO_DATA` Validation provenance. Partial export requires settled
Jobs and Attempts, no active execution owner, and the production raw loader.
It never changes Run, Job, Attempt, Artifact or Validation state. Pending, running,
manual-action and unsettled retry work remain ineligible for partial export.

Export captures Run/Job/Attempt/Artifact/Validation records before asynchronous
file loading and rejects changed evidence afterward. The desktop excludes
same-Run retry/resume/continue/cancel and concurrent export while exporting, then
rechecks the captured Run/Jobs before publication. Package construction uses the
captured records and verified in-memory raw bytes. Both modes retain every Job's
actual status and Attempt links/errors in `RAW_EVIDENCE.json`; failed/missing Jobs
receive no fabricated file or normalized row. `SUCCESSFUL_ONLY` may omit the legacy
`FAILURES.json` entries but never the raw index's Job history or failure counts.

Manifest and raw index carry `collection_status`; every partial export is
`INCOMPLETE`, independently of mode, and retains `run_status: RETRY_REQUIRED` in
the manifest. Loaded raw snapshots also carry a deterministic `snapshot_id`
derived from captured persisted evidence records. Partial snapshots use
`exports/partial/<snapshot_id>/<all|successful_only>`. The same snapshot/mode
refuses overwrite; later histories use distinct destinations without modifying
published snapshots. Terminal raw exports use `exports/raw/<all|successful_only>`,
leaving earlier normalized-only `exports/<all|successful_only>` deliveries intact.
Specialized Blog/package eligibility remains unchanged.

Raw companions are
published through private staging, exclusive file creation, copy hash/size readback,
reservation and rename. Unsafe paths/symlinks and existing output targets are
rejected. Failure before commit removes staging; reservation cleanup failure after
a verified commit does not falsely report export failure. Accepted files and
Attempts are never modified. No source acquisition, Blog rule, migration or new
package architecture is introduced by this additive path.

### `ADS_OPTIMIZATION_PACK v2`

Active recipe version is 2 and requires exactly the six approved Google Ads SEARCH reporting datasets at dataset schema v2.

Historical recipe/schema v1 packages remain readable. They are not compatible CURRENT evidence or PREVIOUS baselines for the active v2 recipe.

Task Package manifest format remains `manifest_version: 1`. Supported recipe/schema pairs are exactly `1/1` and `2/2`; mixed pairs fail closed.

Current window semantics are code-defined and exact.

Evidence reuse is permitted only when compatibility is proven.

A broader populated DAILY artifact may be filtered only using real date rows.

A broader `NO_DATA` result cannot prove a narrower window.

PREVIOUS comes from a verified immutable prior package, never from reconstruction.

No interpolation, subtraction, averaging, allocation, or historical configuration backfill may manufacture evidence.

Package manifests/tables/workbooks are derived outputs; raw artifacts remain canonical.

### `BLOG_WRITING_PACK v1`

Fixed logical families:

```text
INTEREST_OVER_TIME
QUERY_PAGE
SEARCH_TERMS
KEYWORD_HISTORICAL_METRICS
PRODUCTS
SITEMAP_URLS
GOOGLE_SERP
```

Out-of-recipe evidence is excluded before loading.

Zero accepted in-recipe datasets is `NOT_READY`.

Otherwise coverage is truthful per family; overall package is complete only when every expected family is covered.

Verified `NO_DATA` may satisfy coverage without fabricated rows.

Keyword Planner API/manual provenance remains distinct.

Blog packaging is local-only and creates no provider call, retry, Attempt, Run/Job transition, or schema migration.

### `BLOG_WRITING_PACK v2` approved delivery requirements (2026-10-17)

Authority: the user's approved-contract consolidation request. These requirements
define intended Blog v2 delivery semantics; approval is not evidence of source
support, implementation, deterministic verification, or real-provider acceptance.
They supplement the existing approved multi-Run selection/draft contract below.
The repository records that design through the draft/readiness contracts and
completed slice plans; no standalone Blog v2 design file is present at this checkpoint.
Blog v1, Ads Growth and other package/source contracts remain unchanged.

#### Approved source requirements

1. **Google Ads Search Terms:** require the last **30 completed calendar days**
   in the Ads account timezone. Preserve exact requested start/end dates and actual
   observed performance dates separately. Missing days never imply activity or
   synthetic zero rows.
2. **Google Search Console Query × Page:** require the last **28 consecutive days
   whose finality is supported by actual GSC evidence**. Do not invent a fixed
   finalization lag. Preserve exact request dates and supporting finality evidence.
   Existing 30-day aggregate evidence cannot be reconstructed into 28-day evidence.
   The source-owned finality boundary above supports positive provider cutoff
   evidence without requiring rows for every date. Latest-interval eligibility at
   actual publication remains independently blocked; historical finalized windows
   cannot substitute for the latest interval supported at the captured receipt.
3. **Keyword Planner:** require actual monthly observations for the last
   **12 completed calendar months**. Preserve additional current-month evidence
   only when Google actually provides it, and
   label any available partial-month observation separately. Current-month absence
   does not invalidate supported evidence for the 12 completed months. Never invent
   monthly history from `average_monthly_searches`. Preserve requested versus
   returned keywords, native competition semantics (category versus index), actual
   currency context and bid units (API micros versus manual currency units).
4. **İkas Products:** keep product and variant identity separate; `variant_id`
   never substitutes for `product_id`. Preserve all provider-observed categories.
   A singular `category` is allowed only when uniquely observed or explicitly
   designated primary by the provider. Blog `price` means **verified current sale
   price**. Preserve list price, sale price and variant-level prices separately;
   never choose an arbitrary variant price. Preserve actual provider currency
   context. `availability`, `stock_status` and `product_status` have separate
   meanings; do not derive one from another without an approved provider-supported
   rule. These definitions do not establish such a rule or prove import support.
5. **Sitemap URLs:** `url` comes from observed Sitemap `loc`. `page_type` requires
   observed evidence or a separately approved deterministic mapping; URL patterns
   alone do not approve classifications. `title` requires an observed HTML page
   title. `status` requires that individual page's observed HTTP response status;
   sitemap-document fetch status is not page status. Additional controlled page
   evidence acquisition is approved **in principle only**. Its implementation and
   live execution are outside this task and require a separate scope.
6. **Google SERP snapshot:** `query` is the request dimension verified by the
   provider. `capture_date` is the date derived from actual RoofRoom response
   acquisition time; preserve its original UTC timestamp and keep distinct provider
   timestamps separate. A requested snapshot date does not establish capture time.
   `position` is the provider's **organic position**, never absolute mixed-result
   SERP rank. Preserve provider-observed URLs and titles. `domain` may be derived
   deterministically from an observed URL with explicit derived provenance. Use
   the existing **Google / TR / tr / desktop / first-ten organic results** profile;
   PAA evidence remains separate. Required queries must be explicitly selected,
   never automatically generated. Accepted SERP evidence must be **no more than
   7 days old at package creation**, checked against actual acquisition time.
7. **GA4 Content Performance:** require the last **28 completed calendar days**
   in the explicitly selected GA4 property's timezone. Blog `total_users` means
   actual GA4 `totalUsers`; `activeUsers` cannot substitute. The historical
   `users` alias remains for compatibility. `average_engagement_time`
   means **engagement seconds per session**, derived as
   `userEngagementDuration / sessions` only when both provider metrics are present
   and `sessions > 0`. Otherwise use null with appropriate evidence and compliance
   semantics; null must not disguise missing provider capability or observations.
   This expression is derived, never a raw GA4 metric. Preserve `keyEvents`,
   `engagedSessions`, `engagementRate` and `sessions` in their native meanings.
   Preserve **all actually returned landing-page rows across complete verified
   pagination**, with no arbitrary top-N limit. Do not invent missing pages or
   zero traffic. Preserve `(not set)` as provider-native evidence while excluding
   it from identified landing pages. Complete returned-row coverage does not prove
   coverage of pages the provider did not return.

Exact dates, timezones, query selections and field observations must remain
traceable to real selected evidence. Calendar policies do not authorize filling
historical request context, changing immutable membership or retargeting evidence.
The SERP acquisition-date basis is approved; no additional display timezone or
provider timestamp substitution is implied.

#### Resolution of earlier contracts and slice-era decisions

These decisions take precedence for Blog v2 over conflicting earlier guidance.
The following identifies the exact conflicts; completed plans remain historical
implementation/verification records rather than being rewritten as new acceptance.

| Earlier authority / assumption | Approved resolution and remaining implementation boundary |
| --- | --- |
| Ads/GSC Slice 3B.2A and readiness: Ads duration unspecified; GSC only exact supplied 28-day endpoints checked | Ads is 30 completed account-timezone days; GSC is 28 consecutive evidence-final days. Existing endpoint equality is insufficient to prove either new policy. |
| Keyword Planner Slice 3B.2B.1: Blog historical duration unapproved and not inherited from acquisition/Ads Growth | Blog independently approves 12 completed months, with separately labeled provider-returned current-month evidence. Actual monthly coverage, keyword completeness and currency still require evidence. |
| İkas Slice 3B.2B.2: category and Blog price meaning unresolved | All observed categories must survive; singular category has the uniqueness/provider-primary rule; Blog price is verified current sale price. Existing native columns/variant rows do not prove those meanings. No stock/lifecycle mapping is approved. |
| Sitemap Slice 3B.2B.3: page evidence/rules require follow-up approval | Page evidence acquisition is now approved in principle; page-type mapping, controlled implementation and live execution remain unresolved or separately scoped. Sitemap fetch status still cannot satisfy page status. |
| SERP Slice 3B.2B.4: capture_date, position_semantics, search_context and freshness always DECISION_REQUIRED | Acquisition-based capture, organic position, existing search profile and maximum 7-day age are approved. Existing request/parser checks enforce the profile and organic ranks; follow-ups enforce receipt provenance, derived capture_date and independent draft/publication freshness. Required-query coverage remains unresolved. |
| GA4 source design `2026-10-03-google-analytics-4-source-design.md` §6: approximately 90-day Blog recommendation and locked activeUsers-based metric list | Blog v2 requires 28 completed property-timezone days and actual totalUsers plus the approved duration/session derivation. The older source metric list describes legacy Content v1; metric completion extends Content v2 while preserving Paid Funnel's metric schema. |
| GA4 Slice 3B.2B.5: users/time/window unapproved; no duration calculation or null placeholder emitted | Those delivery meanings are approved. Follow-ups implement Content v2 metrics and property-timezone calendar checks at immutable draft creation. Legacy missing provenance/metric gaps remain explicit blockers. Historical evidence is not rewritten. |
| GA4 Slice 3B.2B.5: content_coverage decision includes page/property/population scope | Preserve all returned rows and verified pagination; no top-N or invented pages. Legacy missing property context, cross-Job population compatibility and warning/placeholder compliance remain unresolved. |

#### Remaining decisions, source gaps and next implementation boundary

Genuine open product decisions include the required Keyword Planner keyword set
and requested-keyword completeness policy (plus manual structured request scope),
the exact explicitly selected SERP queries, supported İkas availability/stock/
product-status rules and product freshness, Sitemap inventory scope/freshness and
page-type evidence/mapping rules, controlled page acquisition design, and compatible
multi-Job / LOW_DATA / NO_DATA coverage. Legacy GA4 missing frozen property or
provider timezone evidence remains a per-artifact blocker, with no retroactive assignment.
The all-returned-GA4-rows requirement does not resolve those independent policies.
Source feasibility, missing fields and provider acceptance are evidence gaps,
not reasons to reopen the approved field meanings or manufacture observations.

| Family | Current limitation / required separately scoped work |
| --- | --- |
| Ads | Draft inspection compares supplied endpoints. Publication independently checks the completed-30-day window using provider-observed timezone bound to the selected account, preserving requested/observed dates. Missing native account/timezone evidence blocks; no acquisition extension or source-complete claim follows. |
| GSC | Source-owned same-Attempt cutoff proof can establish selected-window finality and the latest interval at receipt. Missing/invalid proof and latest-at-publication eligibility remain explicit blockers; incompatible aggregates cannot be reconstructed. |
| Keyword Planner | Publication checks actual monthly observations for the twelve requested months, but publication calendar timezone and keyword completeness remain unresolved; API account currency is not captured. Manual CSV lacks structured reviewed request scope. Additional observed months stay separate and are never required when absent. |
| İkas | Current parser retains separate product/variant identity and native category/price fields but cannot establish approved singular category or product sale price. Currency is unmapped; availability is legacy variant-derived and can replace a raw availability column; product stock/lifecycle status is unsupported. Extend only from actual supported provider/import evidence. |
| Sitemap | Existing source acquires XML, not individual page title/type/HTTP status. Controlled page evidence implementation and live execution are not authorized here. |
| SERP | Collector response receipt is preserved and revalidated; UTC capture_date is explicitly derived. Draft and publication-time inclusive seven-day checks are deterministic. Legacy receipt absence blocks without backfill. Query/coverage scope and real-provider acceptance remain open. |
| GA4 | Content v2 metrics and conditional derived/null compliance are implemented, with active_users separate. Property binding, provider-timezone consistency and last-28-day checks use draft or independent publication creation time as applicable. Legacy missing provenance/metrics remains blocked; independent coverage and real-provider acceptance remain unresolved. |

`BLOG_WRITING_PACK_V2_CURRENT_REQUIREMENTS` and source inspectors still represent
the source-policy checkpoint with the GA4 metric/property-window, SERP acquisition/freshness and JSON-publication follow-ups
documented below. Some DECISION_REQUIRED labels still describe
**approved but not yet implemented** requirements. Do not clear lists alone to
claim readiness, mark blocked families COMPLETE, fabricate provider observations,
or promote a draft. Delivery remains NOT_EVALUATED. Provider feasibility, missing
currency acquisition, real-provider acceptance, full real-evaluator publication
success and delivery verification all remain unresolved.

The focused GA4 metric and property/window follow-ups are implemented and
deterministically verified below. Missing legacy provenance is not repaired.
Independent coverage and real-provider acceptance remain later boundaries;
JSON-only publication mechanics are defined below. Deterministic checks do not
authorize live execution.

### `BLOG_WRITING_PACK v2` JSON-only publication (approved 2026-10-18)

Authority: the user's explicit approval of the JSON-only Publication Contract,
including independent reevaluation of every applicable time-dependent requirement
at actual UTC package creation. This is an intermediate publication stage, not
complete Blog v2 delivery. Existing v1 formats/readers/publication are unchanged.

A successful immutable package contains exactly `payload.json`, `manifest.json`
and `evidence/` below its unique output package ID in the existing Blog package
root. The output ID must differ from the frozen draft ID and must not already
exist. Both JSON documents contain `schema_version: "2.0"`,
`recipe_id: BLOG_WRITING_PACK`, `recipe_version: 2`, package/workspace/draft IDs.
No workbook is required. Later Excel support cannot redefine these JSON bytes or
silently change membership; published JSON is immutable.

`payload.json.members` preserves explicit frozen draft order, one entry per
selected Source/Dataset/Run/Job/Attempt/Artifact/Validation identity. Each member
contains its complete `evidence` snapshot, a `raw` file reference, optional
`acquisition_metadata` file reference and separate `normalized` / `derived`
representations. Normalized rows carry their implementation identifier. Derived
rows carry `row_index` and `values`; transformations carry field, expression,
optional unit and explicit approval flag. Source-owned inspectors define those
transformations. Unknown/unapproved mappings cannot be published. No Jobs/rows
are merged, aggregated, reconstructed, deduplicated or silently substituted.

Raw copies use `evidence/<member-index>/raw.bin` with a minimum six-digit zero-padded index; their extension does
not transform provider bytes. Required native acquisition metadata is copied
byte-exactly to `evidence/<index>/acquisition-metadata.json`. Every file reference
contains package-relative path, SHA-256 and byte size. Original Artifact and
acquisition-metadata integrity references stay in frozen membership independently
of the new copy paths. Raw, normalized and derived evidence remain distinguishable.

`manifest.json` records identity, `created_at`, application version, complete
`selected_evidence`, file references for payload and evidence, and a `readiness`
snapshot: `rule_version: blog-v2-publication-1`, evaluation timestamp, SATISFIED
verdict and complete evaluation including requirements/blockers/source contexts.
The manifest never hashes itself. Publication status is JSON_ONLY_PUBLISHED and
delivery status remains INCOMPLETE. These statuses establish neither workbook,
Electron, live-provider nor full delivery acceptance.

`publishBlogWritingPackV2` reads the exact draft, stages verified raw and required
metadata copies, samples its collector clock for creation, and calls the real
readiness evaluator in PUBLICATION phase with that explicit UTC instant. It
accepts no cached verdict or replacement selections. Every mandatory dataset
must be SATISFIED with no mandatory blockers; identity/integrity failures in any
selected member, including optional Trends, also prevent publication. Otherwise
staging is removed and
no completed-package record is created. Source acceptance, Attempts, artifacts
and draft bytes are never changed. Generic JSON store tests may exercise storage
using an explicitly synthetic complete assessment; that is not a real source
policy acceptance result or a production readiness bypass.

Publication-time checks use the same creation timestamp independently of draft
time: SERP uses the inclusive full-UTC seven-day rule; GA4 recalculates the last
28 completed property-calendar days from observed property timezone; Ads checks
the last 30 completed days using provider-observed account timezone and preserves
requested/observed dates separately. Missing/conflicting timezone evidence blocks.
The dedicated Ads query captures native customer ID/timezone as defined in the
Ads source contract above. Legacy contexts without an explicitly frozen customer
ID remain blocked; captured observations never backfill the requested selection.
Planner requires actual monthly observations, preserving missing/null/zero and
additional observed months; its calendar timezone relative to a publication
instant is not established by the current approved evidence/contract and remains
an explicit blocker. Host timezone is never substituted. GSC still requires exact
approved 28-day endpoints plus evidence of whole-window eligibility under the
source-owned finality boundary above; finalized returned values alone do not clear
the publication blocker.
All earlier field, coverage, identity, integrity and unresolved-rule blockers remain.

The v2 store uses private staging, exclusive writes, a publication reservation,
complete JSON/file-set/hash validation and final rename. Readback rejects changed
files, unsafe references, symlinks, unbound identities and invalid readiness.
Failed preparation/validation leaves no completed package; existing exports are
never overwritten. Current source/coverage gaps prevent a full real-evaluator
success path; resolving those gaps is separate from JSON materialization tests.

### `BLOG_WRITING_PACK v2` draft membership (Slice 2)

This additive draft format records explicitly selected accepted evidence from
multiple completed Runs in one Workspace. It does not change the v1 contract.

`assembleBlogWritingPackV2Draft` takes package identity, creation time, application
version, and the Slice 1 selection intent (`recipe_version: 2`, `workspace_id`,
`selections: [{run_id, job_id, artifact_id}]`). Each assembly calls the Slice 1
resolver afresh to verify ownership, completed Run/Job/Attempt state, accepted
artifact identity, Validation association, byte size, and SHA-256. It never selects
a newer Run or repairs changed evidence; resolver blockers propagate to the caller.

`BlogWritingPackStore.saveDraft/readDraft` stores and reads exactly one
`BLOG_DRAFT.json` file under the existing `blog-writing-packs/<package_id>/` root:

```text
draft_version: 1
recipe_id: BLOG_WRITING_PACK
recipe_version: 2
package_id, workspace_id, created_at, application_version
state: DRAFT
readiness_status: NOT_EVALUATED
selected_evidence: [Slice 1 resolved evidence, in explicit selection order]
```

Each membership entry preserves `workspace_id`, `source_id`, `dataset_type`,
`run_id`, `job_id`, the actual `attempt_id` and `validation_id`, validation status,
`artifact_id`, SHA-256, byte size, sanitized requested context, legacy `acquired_at`,
and the resolver's observed context (currently null). `dataset_type` is the
existing dataset identity field; no persisted `dataset_id` is invented.
New SERP memberships additionally freeze optional `serp_acquisition`: the collector
response-receipt UTC instant and origin, actual Attempt ID, and existing metadata
file relative path/SHA-256/byte size. `acquired_at` retains its artifact.created_at
meaning for compatibility; it is not the response-receipt observation. Old drafts
without `serp_acquisition` remain readable and are never backfilled on reload.

Membership is a snapshot: reload validates the stored format without resolving
against current Runs. Newer Runs cannot alter it. Distinct same-family Jobs remain
separate; exact duplicate selections and mixed Workspaces are rejected. Draft
persistence stages and validates the file before rename and refuses existing
package IDs, including existing v1 package IDs. It copies no raw evidence or rows.

A draft has no single Run ID, coverage status, workbook, generic Data Package
manifest, or delivery claim. Extra readiness/coverage fields are rejected. The
v1 published-package reader does not accept drafts. Seven references do not imply
COMPLETE; source field semantics, reporting windows, mandatory coverage, and full
delivery validation remain unevaluated. No SQLite migration or Core lifecycle
change is involved.

### `BLOG_WRITING_PACK v2` explicit readiness evaluation (Slices 3B.1–3B.2B.5)

The slice sections below describe implemented behavior at `6d28411`, with the
GA4 metric/property-window follow-ups explicitly noted below, not automatic
adoption of the 2026-10-17 approved delivery requirements above. Slice-era references
to unapproved meanings/decisions must be read with that resolution table; source
gaps and conservative runtime blockers remain until separately implemented.

`evaluateBlogWritingPackV2Readiness({package_id, workspace_id, requirements, evaluated_at?},
{store, repository, loader})` reads `BLOG_DRAFT.json` through `readDraft` and
returns an in-memory evaluation; it never writes or promotes the draft. The
version-1 requirements profile is explicit input with `recipe_version: 2`,
per-family `open_decisions` / `required_source_changes` lists, and
`gsc_requested_dates: {start_date, end_date} | null` and optional
`ads_requested_dates: {start_date, end_date} | null`. Omitted/null Ads endpoints
remain DECISION_REQUIRED; supplied endpoints must be real, ordered calendar dates.
The current profile supplies neither source's endpoints. Unknown requirement fields
are rejected rather than silently treated as checked. Omitted family policy
produces DECISION_REQUIRED.

The evaluator reuses Slice 1 for each exact selected reference and compares all
resolved provenance with frozen membership. Changed context, IDs, or integrity
references produce MEMBERSHIP_CHANGED. Rejected evidence and byte/checksum
failures are blockers, never grounds to select a newer Run. No raw provider
response or filesystem error path is included in blocker reports.

Seven mandatory dataset types are fixed: SEARCH_TERMS, QUERY_PAGE,
KEYWORD_HISTORICAL_METRICS, PRODUCTS, SITEMAP_URLS, GOOGLE_SERP, and
GA4_CONTENT_PERFORMANCE. INTEREST_OVER_TIME remains optional. Each mandatory
family reports MISSING, BLOCKED, or SATISFIED, selected count, and usable count.
Here usable means exact revalidated identity with a VALID source verdict; it does
not mean all downstream fields have been checked. LOW_DATA/NO_DATA coverage and
multi-Job scope semantics remain DECISION_REQUIRED in this slice.

GSC compares requested start/end dates with explicitly supplied approved
endpoints (exactly 28 inclusive calendar dates). No reference date or timezone
policy is derived. Wrong or missing requested dates produce WINDOW_MISMATCH;
missing approved endpoints produce DECISION_REQUIRED. This date check applies
independently of an accepted empty-result coverage decision. Aggregate rows are
not reconstructed, filtered into daily data, or summed.

Overall coverage is NOT_READY when no mandatory selection is usable, PARTIAL
when some are usable but mandatory blockers remain, and COMPLETE only when all
seven families satisfy the explicit supported requirements with no mandatory
blocker. Every result includes `coverage_scope: EXPLICIT_REQUIREMENTS_ONLY`, the
requirements snapshot and unchanged selected provenance, and
`delivery_readiness: NOT_EVALUATED`. It does not claim full downstream delivery.
All seven mandatory families now have source-backed field inspection. Empty
decision lists cannot approve unresolved meanings, scope or source capabilities;
absent families remain MISSING. Real Blog v2 COMPLETE coverage remains blocked
on the explicit decisions and acquisition gaps documented below.

`BLOG_WRITING_PACK_V2_CURRENT_REQUIREMENTS` keeps open decisions and source gaps
separate from approved durations. Ads `reporting_window` and Planner
`historical_scope` are no longer blanket product-decision blockers: Ads publication
checks the last 30 completed account-calendar days; Planner API context checks
the twelve-month request shape, while calendar context, exact supplied scope,
actual monthly observations, keyword coverage and currency remain independent
blockers. No date, timezone or metric default is supplied. GA4 metric/window and
SERP receipt/freshness checks remain per artifact. Using this profile cannot
produce real COMPLETE coverage while those blockers remain. Blockers carry a
dataset type, mandatory/optional designation, actual selection IDs, requirement,
expected/actual safe condition, and next action. Supported codes are
DATASET_MISSING, DECISION_REQUIRED, SOURCE_CHANGE_REQUIRED, WINDOW_MISMATCH,
EVIDENCE_INVALID, ARTIFACT_INTEGRITY_FAILED, MEMBERSHIP_CHANGED, FIELD_ABSENT,
FIELD_OBSERVATION_REQUIRED, and FIELD_REPRESENTATION_INVALID.

For implemented families, the evaluator uses the existing loader's verified byte-read
capability (`readAcceptedJobArtifact`) and existing source normalizers with
source-local raw field-presence inspection. The read rechecks accepted ownership,
size, SHA-256 and frozen artifact/context references. Invalid representations
produce safe blockers without copying provider responses into reports.

Ads requires search_term, campaign, ad_group, impressions, clicks, ctr, cost,
conversions and conversion_value. Canonical SearchStream text comes from
searchTermView.searchTerm, campaign.name and adGroup.name; metrics retain
provider meaning, with costMicros divided by 1,000,000 through the existing
normalizer and conversionsValue mapped to conversion_value. Legacy flat raw
rows retain their existing mappings, including cost_micros conversion. Observed
segments.date (or supported legacy performance_date/date) remains performance_date;
no date is invented. Requested Ads endpoints are compared exactly, using the
same endpoint-comparison path as GSC, with no default duration. Open decision
lists remain authoritative and must explicitly be resolved by the caller.

GSC query/page come from query × page row keys; page maps to page_url and
position to average_position. Clicks, impressions, CTR fractions and provider
average position are retained without recalculation. Requested GSC endpoints
remain separate from provider row values; the existing exact 28-day check applies.

Read-only `field_checks` contain per-selection IDs, row counts and field counts
(observed, normalized null from present fields, absent); they contain no business row values. Field
status is OBSERVED, NULL, ABSENT, UNRESOLVED (empty or semantically unresolved),
or UNSUPPORTED (an explicit source capability gap). A missing raw property
cannot become observed merely because normalization emits null. Explicit
source-compatible nulls and zeros remain distinct. Existing legacy/GSC empty-string
to null normalization is retained; it never proves an absent raw property. Incompatible source shapes
or values produce FIELD_REPRESENTATION_INVALID; absent fields produce FIELD_ABSENT;
empty rows produce FIELD_OBSERVATION_REQUIRED. The inspector separately reports
UNSUPPORTED for source families outside its Ads/GSC/Keyword Planner/İkas/Sitemap/SERP/GA4 implementation. NO_DATA and
LOW_DATA retain their original verdict, coverage decision blocker, and independent
window/field checks. Draft bytes, source validators and v1 export behavior are unchanged.


### `BLOG_WRITING_PACK v2` Keyword Planner compliance (Slice 3B.2B.1)

The existing evaluator checks selected `google-keyword-planner` (OFFICIAL_API)
and `google-keyword-planner-csv` (FILE_IMPORT) artifacts through the same frozen
membership and accepted-byte integrity seam. Provider parsing, source-context
validation and raw field presence live in `keyword-planner-field-inspector.ts`;
the Blog helper owns only downstream aliases and the existing field-count summary.
No source acquisition, parser behavior, loader API or draft format is changed.

Required mappings:

| Blog field | Official API | Manual CSV |
| --- | --- | --- |
| keyword | result.text → returned_keyword | Keyword column → returned_keyword |
| average_monthly_searches | keywordMetrics.avgMonthlySearches → avg_monthly_searches | Avg. monthly searches → avg_monthly_searches |
| competition | keywordMetrics.competition (category) | Competition column (native localized category) |
| top_of_page_bid_low | lowTopOfPageBidMicros / 1,000,000 | Top of page bid (low range), already currency units |
| top_of_page_bid_high | highTopOfPageBidMicros / 1,000,000 | Top of page bid (high range), already currency units |

Competition index remains a separate observation and never supplies competition.
Known API LOW/MEDIUM/HIGH categories remain native; other non-null categories
require `competition_semantics` approval, without translating or inventing values.
CSV native categories are preserved without translation. API requested_keyword,
returned_keyword, explicit close variants and matched-request observations remain
separate through the existing normalizer. Missing/null/blank provider identity
produces FIELD_OBSERVATION_REQUIRED (`observed_keyword`), never a request fallback.
Unproven/ambiguous request mappings or unsupported raw shapes fail normalization
and produce FIELD_REPRESENTATION_INVALID. The CSV parser's requested_keyword alias
comes from the provider Keyword cell; it is not proof of a reviewed request set.

API raw presence proves each required metric property independently of normalized
nulls. Absent properties produce FIELD_ABSENT. Explicit nulls remain null; real
zeros remain zero. Successful fixed-header and complete-row CSV parsing proves
column presence, with blank cells retaining existing null semantics. Missing
headers/partial rows fail the existing parser. Original monthly histories remain
unchanged, including missing/null observations; no months, averages or history
are reconstructed. Duplicate provider rows and Jobs are never merged/deduplicated.

Optional `keyword_planner_scope` in the version-1 requirements profile specifies
`requested_date_start`, `requested_date_end`, `country_code`, `language_code`,
and `keyword_plan_network`, or null. Unknown keys/invalid or reversed dates are
rejected. Exact dates are never filled from the approved duration. Missing scope stays
DECISION_REQUIRED even if family decision lists are empty; approved fields are
compared exactly against each verified API Job's requested context, producing
WINDOW_MISMATCH on disagreement. Open decision lists still require explicit
resolution by the caller. The API context's existing 12-complete-month TR/tr/
GOOGLE_SEARCH constraint checks the approved duration's request shape. It does
not prove the latest completed months at publication, actual monthly observations,
keyword completeness or currency. The separate publication calendar-context and
monthly-observation checks remain; no host timezone or synthetic months are used.

Missing/incompatible source request context produces EVIDENCE_INVALID
(`keyword_planner_request_context`). Manual inspection validates sanitized source,
task and FILE_IMPORT mode and reads only accepted bytes, never the original
file_path. The CSV date label/monthly columns do not prove requested geographical,
language or network scope: DECISION_REQUIRED (`manual_csv_scope`) remains. API
artifacts do not capture observed account currency: SOURCE_CHANGE_REQUIRED
(`currency_context`) remains; never infer currency from TR or assume micros
means a particular currency. Manual currency is preserved from each provider row.
No acquisition extension is authorized by this slice.

The required Blog keyword set is explicitly selected per draft and frozen with
its requirements/evidence; there is no universal set. KWP01's `salon çiçeği` is
an accepted live-test scope only. Unselected sets retain DECISION_REQUIRED
(`keyword_coverage`); selected sets use observed coverage as specified below.
Multiple Jobs retain independent selected provenance and field counts plus the
existing `multi_job_coverage` blocker. LOW_DATA/NO_DATA retain their verdict and
coverage decision, with independent scope/field checks; empty rows cannot prove
fields even under VALID. These gaps prevent mandatory KWP coverage from passing
in this slice despite successful field inspection. Delivery stays NOT_EVALUATED;
EXPLICIT_REQUIREMENTS_ONLY and NOT_READY/PARTIAL/COMPLETE remain unchanged.


### `BLOG_WRITING_PACK v2` İkas Products compliance (Slice 3B.2B.2)

The existing evaluator reads selected accepted İkas XLSX bytes through unchanged
Slice 1 identity/integrity and frozen draft checks. İkas-local
`inspectIkasProductsFields` reuses `parseIkasProductsXlsx`. The parser adds
`mapped_fields` metadata identifying actual matched columns, without changing
row normalization, validation, units, header aliases or raw bytes. A null-filled
optional URL is not evidence that a URL column existed. Inspection validates
sanitized source/task/FILE_IMPORT context; it never reopens the original file_path.

| Blog field | Actual supported import/normalization | Compliance and follow-up |
| --- | --- | --- |
| product_id | Product ID / Ürün Grup ID / existing ID aliases → product_id | Actual group identity only; no variant/name/URL fallback. Blank is null and blocked; missing required ID header fails parsing. |
| product_name | Product title / İsim / existing title aliases → product_title | Alias to product_name; blank stays null with observation blocker. No slug/name reconstruction. |
| product_url | Existing URL / Product URL / Ürün URL aliases → url | Alias only when present; no URL construction. Absent header versus blank cell stays distinct. Invalid/non-HTTP(S) URL representations block. Missing source URL requires separate evidence/import support. |
| category | Categories / Kategoriler, Categories / product type / Kategori, Product type / Tip | Native strings remain separate; no category ID/hierarchy interpretation, delimiter splitting, primary-category choice or singular alias. DECISION_REQUIRED. |
| price | Price / Fiyat / Satış Fiyatı → price; Sale price aliases → separate sale_price | Existing numeric parsing and per-variant rows retained, including null/zero; no product-price selection, minimum, aggregation or sale/list equivalence. Runtime retains DECISION_REQUIRED; the approved Blog price meaning above is not implemented. |
| availability | Existing normalized availability derivation from deleted, variant_active, stock and continue_selling | Native derived variant value retained; product-level meaning unresolved. A direct raw availability column is currently replaced by the legacy derivation and cannot be treated as preserved direct product availability. DECISION_REQUIRED. |
| stock_status | Numeric stock is an independent observation; no approved product stock-status mapping | UNSUPPORTED / SOURCE_CHANGE_REQUIRED. Never inferred from availability or fabricated as zero. |
| product_status | Native deleted/variant-active/channel flags remain independent | No approved product lifecycle/publication mapping: UNSUPPORTED / SOURCE_CHANGE_REQUIRED. No fabricated active/draft/archive/publication state. |

Currency is not mapped by the existing import parser. Monetary numbers retain
imported units without scaling, currency conversion or assumed currency.
SOURCE_CHANGE_REQUIRED (`currency_context`) remains. Any supported currency,
stock-status or product-status extension requires a separate source/import-schema
contract; no provider acquisition or import schema extension was made here.

Read-only field reports retain existing observed/null/absent counts and introduce
UNSUPPORTED for known capability gaps. UNRESOLVED distinguishes present native
values from unimplemented or still-unresolved downstream interpretation; no singular category value is emitted.
Native price/availability counts do not claim approved product-level semantics.
Missing required observations use FIELD_OBSERVATION_REQUIRED. Absent supported
columns use FIELD_ABSENT. Invalid workbook, IDs/schema, numeric observations or
URL representations use FIELD_REPRESENTATION_INVALID. Incompatible import context
uses EVIDENCE_INVALID (`ikas_request_context`). Safe messages contain no provider
rows or original import paths. Existing source validator verdicts are not modified.

The artifact's acquired_at remains acquisition provenance. The parser has no
approved provider observation timestamp; created-date-like columns are not a
snapshot timestamp mapping. DECISION_REQUIRED (`freshness`) remains even if a
caller empties decision lists. No maximum age, timezone or reference-date policy
is invented, and acquisition time is never promoted to provider observation time.

Repeated products/variants, duplicate rows and independently selected Jobs stay
separate with exact Run/Job/Attempt/Validation/Artifact references. No merge,
deduplication, newer-Run selection or draft write occurs. Multi-Job coverage stays
explicitly unresolved. Existing LOW_DATA/NO_DATA decisions remain independent;
empty unsupported workbooks fail parsing and cannot prove mandatory fields.

Product coverage remains BLOCKED on these semantic/source gaps. The current
profile records category/price/availability/freshness as open decisions and
stock_status/product_status/currency_context as source changes.
KWP and Ads/GSC behavior is unchanged.
EXPLICIT_REQUIREMENTS_ONLY, NOT_READY/PARTIAL/COMPLETE and delivery
NOT_EVALUATED remain unchanged. No complete Blog v2 readiness is claimed.


### `BLOG_WRITING_PACK v2` Sitemap compliance (Slice 3B.2B.3)

The existing readiness evaluator inspects accepted `bitkimark-sitemap` XML through
unchanged selection/draft/identity/integrity checks. Source-local
`inspectSitemapFields` reuses `createBitkimarkSitemapJobContext` and
`parseBitkimarkSitemap`. The existing parser, request construction, source fetch,
verified host/document allowlist and validator are unchanged. Only selected
accepted bytes are inspected; no discovery, traversal, crawl or page fetch occurs.

| Blog field | Existing raw/normalized evidence | Compliance |
| --- | --- | --- |
| url | Direct loc → url, preserving the parser's raw trimmed loc and existing URL validation | URL_SET/entry_type URL establishes observed webpage URL. Index entry loc identifies a child sitemap, not a webpage. Missing/blank/malformed loc fails parsing; no requested URL substitution. |
| page_type | No normalized classification observation | UNSUPPORTED / SOURCE_CHANGE_REQUIRED; URL patterns, document kind and existing local annotations are not page classification. |
| title | No suitable normalized webpage title observation | UNSUPPORTED / SOURCE_CHANGE_REQUIRED; no slug/product-name reconstruction or promotion of unrelated XML metadata to HTML title. |
| status | Source observes the sitemap document response status only | UNSUPPORTED / SOURCE_CHANGE_REQUIRED for individual-page HTTP status. No copied 200, inferred availability or missing-to-zero conversion. |

A selected URL_SET may pass the url field while the dataset remains BLOCKED.
SITEMAP_INDEX rows retain `entry_type: SITEMAP` and `document_kind: SITEMAP_INDEX`;
url is UNRESOLVED for the Blog webpage requirement, with DECISION_REQUIRED
(`sitemap_document_kind`) plus observation blocker. Index URLs remain visible as
child-document evidence; none are manufactured into pages or fetched automatically.
The existing verified-child allowlist remains enforced.

Per-document duplicate loc rejection is unchanged; no duplicates are silently
removed. Equal URLs in separate Jobs/Runs remain independent rows and field
summaries, with all original Run/Job/Attempt/Validation/Artifact references.
DECISION_REQUIRED (`scope`) remains even with one Job or empty decision lists:
one document or a union of selected documents does not prove complete website
inventory. Existing multi_job_coverage, warning-outcome and real-profile freshness
decisions remain unresolved; no new completeness/freshness policy is invented.

Optional lastmod remains the source-provided validated ISO value or null when
absent/empty. It is not page HTTP status, live update proof or acquisition time.
The existing parser does not normalize changefreq/priority; those XML values
remain only in immutable raw evidence and are not interpreted as observed update
frequency or quality. Existing URL-derived annotations remain local annotations,
not provider page types or titles. XML title-like elements have no approved title
mapping in this source.

Normalized source_url, parent_sitemap_url, document_kind, entry_type and retrieved_at
match the existing accepted loader's representation. The evaluator supplies the
frozen artifact acquired_at as retrieved_at, explicitly acquisition provenance;
no provider page-observation timestamp or current-time fallback is invented.
Frozen requested_context, observed_context and membership remain unchanged.

Existing blocker codes are reused: FIELD_REPRESENTATION_INVALID for unsupported
XML/loc/metadata; EVIDENCE_INVALID (`sitemap_request_context`) for unsupported
source/task/request context; FIELD_OBSERVATION_REQUIRED for empty/unproven URL
observations; SOURCE_CHANGE_REQUIRED for page_type/title/status; DECISION_REQUIRED
for scope/index meaning. Existing integrity/membership/validation-outcome blockers
remain. Empty VALID/NO_DATA/LOW_DATA never prove observed URL or full coverage.
Safe field results contain counts and fixed conditions, without provider rows.

Follow-up needs separately approved page-type evidence/rules, actual page-title
observations and per-page HTTP status acquisition, plus site-scope/completeness
and any required freshness decisions. This slice implements none of those source
extensions. Delivery remains NOT_EVALUATED, with EXPLICIT_REQUIREMENTS_ONLY and
NOT_READY/PARTIAL/COMPLETE unchanged. Full Blog v2 delivery is not established.

### `BLOG_WRITING_PACK v2` SERP snapshot compliance (Slice 3B.2B.4 + acquisition/draft-freshness follow-ups)

Accepted `serpapi` / GOOGLE_SERP bytes pass through unchanged selection, frozen
draft and accepted-artifact integrity checks. SerpApi-local `inspectSerpApiFields`
reuses the existing request validator and `parseSerpApiResponse`. The acquisition
follow-up below adds receipt metadata and accepted loading; provider row parsing,
source validation and v1 export/publication behavior remain unchanged.

| Blog field | Actual evidence and existing normalization | Compliance |
| --- | --- | --- |
| query | Requested query is a source request dimension; provider search_parameters.q must equal it before normalization | Checked with origin REQUEST_DIMENSION_VERIFIED_BY_PROVIDER; never an independent result-text observation or a fallback for missing provider q. |
| capture_date | UTC date derived from the verified serp_acquisition.response_received_at instant, independently preserved with metadata identity/hash/size. Requested snapshot_date, acquired_at (artifact.created_at) and raw provider dates never substitute | DERIVED with derived_count, zero provider-observed count and DERIVED_FROM_COLLECTOR_RESPONSE_RECEIPT origin; absent receipt yields UNRESOLVED / ACQUISITION_UNAVAILABLE and an explicit evidence blocker. |
| position | organic_results[].position → positive integer position | Provider organic position only, never array index or absolute SERP rank. PAA has normalized null position and no supported rank field. The inspector retains DECISION_REQUIRED despite the approved organic scope above. |
| url | organic_results[].link or related_questions[].link → existing validated HTTP(S) url | Provider result link only. Missing property versus explicit null/empty remains distinct in field counts. No construction from query/domain. |
| title | organic_results[].title → nullable title | Provider organic title only. PAA has normalized null title; question text or an unnormalized PAA title property cannot fill it. No slug/query/metadata reconstruction. |
| domain | Existing parser derives lower-case URL.hostname from observed HTTP(S) link | Origin DERIVED_FROM_OBSERVED_URL, not direct provider domain observation. Missing link has no domain; invalid links fail, and unrelated raw domain text is ignored. |

Read-only `field_checks` add source-specific `serp_provenance` with fixed query,
capture_date, position and domain origin labels. They expose counts/conditions,
not provider result rows or raw metadata. Frozen requested_context, acquired_at,
Run/Job/Attempt/Validation/Artifact identity and observed_context (currently null)
remain unchanged; parsed provider context is not written into draft membership.

The locked source requires THIRD_PARTY_API, the existing source/task/dataset/Job
context shape, TR/tr, desktop, google, organic_limit=10 and a valid requested date.
Provider q/gl/hl/device/engine/start=0 must match the source's existing rules.
There is no location observation or historical search-date parameter invented by
this inspector. Incompatible request context yields EVIDENCE_INVALID
(`serp_request_context`); provider mismatches, errors and unsupported shapes yield
FIELD_REPRESENTATION_INVALID with safe messages and no field proof.

Only the existing first-ten organic normalization and separate PAA rows are used.
Paid results and other features remain raw provider observations without a new
normalized ranking model. Organic/PAA result_type, null position/title and native
row order are preserved. No provider results or independent Jobs are merged or
deduplicated. Multiple selected Jobs retain complete independent provenance and
the existing multi_job_coverage decision. A newer Run never replaces membership.

Absent supported raw fields produce FIELD_ABSENT. Present null/empty/blank required
URL/title or a domain unavailable from a present link produces
FIELD_OBSERVATION_REQUIRED; existing parser empty-string-to-null behavior is
retained. Real zero is never substituted for missing: organic position zero is
invalid under the unchanged positive-integer source contract. PAA position/title
are not counted as observed merely because normalized properties exist.
capture_date has zero provider-observed count; verified derived dates have separate
derived_count and DERIVED status. Unknown receipt never receives a fabricated
date. Empty VALID/NO_DATA/LOW_DATA cannot establish fields, while warning verdict/
coverage decisions remain separate.

An unselected per-draft query set retains DECISION_REQUIRED for query_coverage. The approved
organic-position and Google/TR/tr/desktop/first-ten profile are already enforced
by request-context validation and provider-response parsing, so position_semantics
and search_context no longer create blanket decision blockers. Invalid ranks,
mismatched query/profile, required missing fields and separate PAA limitations
remain checked. Capture/freshness use mandatory per-evidence checks below,
regardless of empty caller decision lists. Source VALID alone cannot satisfy Blog
SERP coverage: the exact required query set must be explicitly selected and
frozen with the draft. No default SERP queries are inferred.
Independent provider timestamps/domains, absolute ranks or additional result
categories would require separately approved
source capabilities if demanded; none are acquired or normalized in this slice.

Coverage states and EXPLICIT_REQUIREMENTS_ONLY are
unchanged, delivery remains NOT_EVALUATED, and no full Blog v2 delivery or new
real-provider acceptance is established.

**Response acquisition provenance (2026-10-17):** the existing HTTP requester
notifies the SERP client immediately after the complete response body has arrived,
before text decoding or JSON parsing. Only that notification records the injected
collector clock as canonical UTC `YYYY-MM-DDTHH:mm:ss.sssZ`. Provider request/error
classification and raw response bytes remain separate. A custom requester without
that notification supplies no receipt evidence; promise completion is not a
fallback clock boundary.

The SERP source emits existing `acquisition_metadata` containing
`response_received_at` and `response_received_at_origin:
COLLECTOR_OBSERVED_RESPONSE_RECEIPT`. The unchanged orchestrator/MetadataManager
persists these in its existing attempt-scoped metadata JSON, separately from raw
provider bytes. Native exclusive-create persistence refuses overwrite; retries
retain separate raw files, metadata and timestamps. Artifact registration and
metadata `retrieved_at` are later lifecycle provenance, not replacement clocks.

`readAcceptedJobArtifact` / `verifyAcceptedJobArtifact` validate SERP sidecar
source/Run/Job/raw Artifact/path/Attempt-number/request-context binding and return
optional `serp_acquisition` with the receipt fields, Attempt ID and metadata file
path/hash/size. The v2 resolver additionally verifies the actual accepted Attempt
ID and freezes that provenance. Reevaluation compares the snapshot and rechecks
it at field loading; changed or removed metadata cannot silently change membership.
The metadata hash freezes loaded bytes; it is not a new database artifact or a
provider attestation. Legacy absent sidecars or absent acquisition_metadata remain
readable with no receipt observation. Explicit malformed/incomplete/noncanonical
UTC or conflicting new provenance is rejected, never completed from lifecycle,
request or provider dates. No historical timestamps are reconstructed.

**Capture date and draft-time freshness:** after accepted loading and frozen
provenance comparisons, the SERP inspector derives capture_date from the verified
UTC timestamp's date component. This read-only Blog value is not a native provider
observation or a persisted raw/normalized artifact rewrite. `serp_provenance` marks
the derivation and `serp_freshness.acquisition` preserves the full receipt instant
and its metadata reference; field-check Run/Job/Artifact identity links to the
unchanged selected Attempt/Validation provenance.

The readiness evaluator uses immutable draft.created_at by default. Optional
explicit `evaluated_at` reevaluates this draft's SERP evidence at that UTC instant;
it does not change GA4's draft.created_at reference. Full UTC references include
date, hours, minutes, seconds and Z, with optional millisecond precision. Date-only,
malformed and rolled-over dates are invalid references, never replaced by host
time. `reference_origin` distinguishes DRAFT_CREATED_AT and
EXPLICIT_DRAFT_EVALUATION; no Date.now or cached readiness verdict is used.

The approved maximum seven-day elapsed age is inclusive:
`0 <= age_ms = evaluated_at - response_received_at <= 604800000`.
There is no date-only comparison, calendar rounding, timezone shift or tolerance.
Six days and exactly seven days pass this check; seven days plus one second is
STALE, and negative age is FUTURE. Both produce EVIDENCE_INVALID / serp_freshness.
Missing receipt produces FIELD_OBSERVATION_REQUIRED / serp_acquisition; invalid
reference produces EVIDENCE_INVALID / serp_reference_time. Malformed/conflicting
or unverifiable metadata fails existing accepted-evidence revalidation, while
changed hash/path/size or removed provenance blocks frozen membership checks.
These failures never alter source acceptance, prior Attempts or selected evidence.
The read-only freshness context records age, limit, reference, provenance and
status, independently of other SERP query/scope coverage blockers.

Draft assembly remains membership-only with readiness NOT_EVALUATED; callers
invoke readiness for draft-time compliance. Default reevaluation repeats the
original draft-time check; an explicit later reference can make the same frozen
evidence stale. No result is cached or written back, and newer unselected Runs
never replace membership. Draft-time tests establish no package delivery claim.
The separate v2 JSON-only publisher above independently revalidates freshness at
its actual creation timestamp; a prior draft-time pass is insufficient. The v1
publisher and reader retain their existing formats.

### `BLOG_WRITING_PACK v2` GA4 Content Performance compliance (Slice 3B.2B.5 + metric/property-window follow-ups)

The existing GA4 source acquires Content Performance separately from Paid Funnel.
`inspectGoogleAnalytics4ContentFields` inspects accepted bundle bytes through the
same frozen membership and verified-byte seam. It reuses the source's existing
pure context/bundle validation helpers and normalizer. The metric-completion
follow-up extends new Content requests with `totalUsers` and
`userEngagementDuration`, following the original eleven metrics. New Content raw
bundles originally used `bundle_schema_version: 2`; legacy Content and Paid Funnel retain
version 1. New Content acquisitions use the grouped v3 contract below. Each version
has immutable validated header names, types, order and row widths; v2/v3 require
`totalUsers / TYPE_INTEGER` and
`userEngagementDuration / TYPE_SECONDS`. Missing/reordered/substituted headers or
mixing legacy and new page schemas fail closed. No provider bytes are rewritten.

Content Performance automatically partitions its source-owned ordered metric contract
into consecutive requests of at most ten metrics. Empty, malformed or duplicate-name
configurations are rejected. One Job/Attempt owns all groups; property, absolute
dates, dimensions and other report scope remain identical. Each group paginates
independently with limit 250000 and offsets starting at zero. Paid Funnel is unchanged.

Content raw v3 preserves `request.metric_groups` in request order and each exact
native response in `pages` with `metric_group_index` and `offset`; no combined or
synthetic provider response replaces these bytes. `acquisition.status` is COMPLETE
only after all group pages arrive. Source-owned schema entries are immutable:
adding a future metric contract adds a versioned entry, and the current acquisition
contract is the latest supported version. Partitioning needs no count-specific changes;
historical validation/normalization selects the recorded schema rather than the current
metric list. Safe acquisition metadata repeats the groups and acquisition state.

Normalization joins complete dimension tuples (currently landingPage), independently
of row order, page positions and group row counts. It preserves provider values and
nullable metrics without arithmetic or zero filling. Duplicate keys within a group,
conflicting provider currency/timezone, missing groups/pages and incomplete key
coverage block acceptance. An observation absent from a group remains null during
assembly; it cannot establish a complete dataset. Every group must independently
establish an empty report for NO_DATA. Blog field presence combines native metric
observations by dimension key and retains the existing derivation/provenance rules.

A later group/page failure preserves already received native pages as an INCOMPLETE
candidate bundle, with bounded group/offset/error-code/HTTP-status diagnostics and no
arbitrary exception or provider error body. The existing validator rejects that
candidate; Core records a FAILED Attempt/Job with VALIDATION_REJECTED and retains
the rejected artifact. It is never accepted or delivered as successful evidence.
Failure before receiving any raw page retains the existing operational failure path.
No hidden retry or new Run is created. Existing Run-scoped raw/normalized exports
reuse the same bundle validation and retain original artifact hashes and provenance.

| Blog field | Existing requested/returned GA4 field | Mapping / type / limits |
| --- | --- | --- |
| landing_page | landingPage dimension; dimensionHeaders and dimensionValues | Existing landing_page string, preserving exact text including `(not set)`. That placeholder is valid provider evidence, not an identified page. It is the first-pageview path dimension, not landingPagePlusQueryString, pagePath, pageLocation or a fabricated absolute URL. |
| sessions | sessions / TYPE_INTEGER | Native nullable number of sessions; no users-to-sessions inference. |
| total_users | totalUsers / TYPE_INTEGER → total_users in Content v2 | Required native observation. activeUsers → active_users remains separate. Legacy v1 has no total_users observation and stays UNSUPPORTED. The historical users alias is retained and checked for compatibility. |
| engaged_sessions | engagedSessions / TYPE_INTEGER | Native nullable number of engaged sessions; not calculated from a rate. |
| engagement_rate | engagementRate / TYPE_FLOAT | Native nullable fraction, with no scaling to percentage and no recomputation from other metrics. |
| user_engagement_duration | userEngagementDuration / TYPE_SECONDS | Required native duration input, checked independently of the derived seconds-per-session result. Legacy v1 remains UNSUPPORTED; absent, explicit null and actual zero remain distinct. |
| average_engagement_time | userEngagementDuration / TYPE_SECONDS → user_engagement_duration, with native sessions | The source-local inspector derives userEngagementDuration / sessions in seconds per session; it never aliases averageSessionDuration. Legacy v1 lacks duration and remains UNSUPPORTED. |
| key_events | keyEvents / TYPE_FLOAT | Native nullable key-event count, retaining the source's fractional-capable representation. No eventCount/conversions substitute or historical equivalence assumption. |

Provider meanings and units are documented in the
[GA4 Data API schema](https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema).
User engagement duration is total seconds; average session duration is a different
metric. Google's [predefined reports](https://developers.google.com/analytics/devguides/reporting/data/v1/predefined-reports)
illustrate distinct engagement-duration expressions per session and per active
user. The 2026-10-17 approval selects engagement seconds per session for Blog v2.
Content v2 acquires the two native metrics and preserves them in source-normalized
`total_users` and `user_engagement_duration`; it adds no derived field to native
source rows. Legacy v1 normalization retains its original row shape and never
backfills these metrics. Paid Funnel's metric schema and row shape remain unchanged.
The shared numeric parser now treats whitespace-only values as null in both
datasets, preserving actual numeric zeros.

`GA4_PAID_FUNNEL_V2` and `GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT` are opt-in,
separately versioned datasets. The default GA4 task keeps the accepted Content and
Paid Funnel selection, and `GA4_PAID_FUNNEL` keeps its original request shape, row
shape and validation. Both v2 datasets use the locked `google / cpc` session filter
and the three native Google Ads session dimensions `sessionGoogleAdsCustomerId`,
`sessionGoogleAdsCampaignId` and `sessionGoogleAdsCampaignType`.

The GA4 Data API allows at most 9 dimensions and 10 metrics per runReport request,
so v2 is split into two separate native requests, each with its own raw evidence,
Job and validation. `GA4_PAID_FUNNEL_V2` is the funnel grain: date, source, medium,
campaign ID, landing page, device category and the three Ads dimensions, with the
accepted nine metrics. `GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT` is the campaign
grain: date, source, medium, campaign ID, campaign name and the three Ads
dimensions, with `sessions`, `engagedSessions`, `totalUsers` and `engagementRate`.
The two grains are never joined, summed or inferred from one another; `totalUsers`
is not additive across landing or device rows. The request builder refuses any
shape over the documented limits before a provider call.

Provider placeholders such as `(not set)` are preserved exactly. Customer and
campaign IDs must be digits or a provider placeholder, and any other value fails
validation. A non-2xx provider response fails the Attempt with `GA4_API_FAILED`
and a bounded, sanitized provider status and message in the Run event; bearer
tokens and long secret-like strings are redacted, and request headers are never
recorded. Native Google Ads session attributes do not prove a property-to-Google-Ads
link; a definitive link needs a separate provider capability. The API schema documents
the fields but not every combination, so provider acceptance remains explicit and
unverified until a live query succeeds.

The source-local Blog inspector adds `users`, `average_engagement_time` and
`average_engagement_time_reason` separately from native normalized fields. The
derived value requires present non-null duration and positive integral sessions;
real zero duration produces zero. Otherwise the value is null with reason
MISSING_USER_ENGAGEMENT_DURATION, MISSING_SESSIONS, NON_POSITIVE_SESSIONS,
INVALID_SESSIONS or INVALID_USER_ENGAGEMENT_DURATION. Negative duration or invalid
session counts cannot establish Blog time compliance. Absent provider cells remain
ABSENT independently of normalized null; explicit null/blank stays NULL, and
whitespace-only numeric cells cannot become observed zero. Malformed/non-finite
numeric values fail closed. Legacy missing metrics remain SOURCE_CHANGE_REQUIRED;
the approved meanings no longer generate users/time DECISION_REQUIRED defaults.

#### Current Blog requirements input — 2026-10-23

The supplied `bitkimark_blog_current_requirements_handoff_2026-10-23.md` is a
requirements input, not an export destination. Current CONFIRMED overlaps take
precedence over older Blog presentation requirements; PROPOSED/legacy keywords
and MISSING selections do not become approved inputs. Its commerce-catalog
exclusion does not supersede the existing seventh-family Products contract.

GA4 now independently checks `total_users` and `user_engagement_duration` in
addition to the retained compatibility fields. The duration wording conflict is
resolved by the already approved provider-backed `userEngagementDuration /
sessions` rule above; no averageSessionDuration substitution or new derivation.
Native normalized rows, raw bytes, dataset IDs and JSON package schema stay
unchanged. `ADS_SEARCH_TERMS`, `GSC_QUERY_PAGE` and `KEYWORD_PLANNER` in that input
are downstream labels, not persisted dataset renames.

The current default profile explicitly leaves Ads account/campaign/ad-group/
filter scope, GSC property/country/search-type/query/page filters, Planner account/
targeting and GA4 property/landing-page/filter scope unresolved. These existing
`open_decisions` are frozen and exposed through Review/readiness/publication;
configured connections do not approve them. There is no new approval editor in
this slice. Historical frozen profiles keep their recorded contents and cannot
be retargeted during evaluation; empty decision lists are not proof of approval.
Required Planner keywords and SERP queries remain explicit per-draft sets, never
the proposed GT01–GT20 list. Existing independent 30-day Ads, 28-day evidence-final
GSC, 12-month Planner, 28-day property-calendar GA4 and seven-day SERP rules remain.
Preserve all returned GA4 rows: a MISSING input does not cancel that prior rule.
Publication time remains the actual package creation instant. Article cadence,
topic generation and Blog Project workflow are downstream responsibilities.

The existing exact Content header names/types/order, single landingPage granularity,
bundle dataset identity, page offsets and request limit are rechecked. Paid Funnel
bundles, extra date/device/page dimensions, substituted metrics or columns outside
the selected bundle version fail FIELD_REPRESENTATION_INVALID; their original raw
observations remain unchanged. The inspector also requires normalized row count
to equal the bundle's declared total; source validation also rejects incomplete
normalized row counts. No duplicate rows or independent Jobs are
removed, and metrics are never merged across windows/properties/populations.

Presence is inspected at each actual provider cell's `value` property. A missing
value is FIELD_ABSENT even if normalization emits null. Present null and empty
strings retain existing null normalization, while actual numeric zero stays zero.
Malformed numeric values, missing/mismatched headers or incompatible representations
fail safely rather than becoming zero. Blank landing-page observations produce
FIELD_OBSERVATION_REQUIRED; no path reconstruction occurs. Empty accepted
VALID/NO_DATA/LOW_DATA cannot prove required observations, with independent original
source verdict/coverage blockers.

GA4-local inspection marks `(not set)` as an unresolved landing-page observation
without changing its raw or normalized value. The shared helper's source-neutral
per-row unresolved-observation hook excludes marked values from observed_count
without reclassifying them as null/absent. Placeholder-only evidence has zero
identified pages; a placeholder plus one legitimate path has one. Either keeps
landing_page UNRESOLVED and produces FIELD_OBSERVATION_REQUIRED through the
existing evaluator. A legitimate path alone remains OBSERVED. Raw rows, source
validation, blank/null/missing behavior, metadata and independent provenance are
unchanged; another source's identical text receives no GA4 interpretation. This
does not establish full Blog compliance or resolve remaining coverage decisions.

Optional `ga4_requested_dates: {start_date, end_date} | null` adds ordered real
calendar endpoints to the existing version-1 explicit requirements profile.
Missing/null endpoints remain DECISION_REQUIRED (`ga4_requested_dates`) even with
empty decision lists; provided endpoints compare exactly with every verified
Content Job's `start_date`/`end_date`, producing WINDOW_MISMATCH on disagreement.
Endpoint equality is additional to the mandatory property-calendar check below;
supplying matching endpoints cannot bypass it. No Paid Funnel window is inherited.

Bundle dates must match frozen Job context independently of Blog endpoint approval
(`ga4_request_window` / WINDOW_MISMATCH). Request context must be Content Performance
without Paid Funnel filters; supplied property_id must be numeric and match the
bundle's recorded acquisition property (`ga4_request_context` / EVIDENCE_INVALID).
Source validation now also accepts optional numeric property_id and compares it
with the raw acquisition request; absent legacy identity remains absent.
Legacy Jobs without frozen property_id remain usable for inspection but retain
DECISION_REQUIRED (`property_scope`); raw acquisition identity does not retroactively
freeze a reviewed property or establish independent provider identity observation.

Draft readiness evaluates the last 28 completed calendar days at the stored
immutable `draft.created_at` instant. PUBLICATION evaluation instead uses its
explicit package-creation UTC instant, independently of the draft result. Neither
uses host timezone, an implicit Date.now or artifact acquisition time.
This is an evaluation reference, never a provider reporting observation. The
GA4-local calculation obtains that instant's calendar date in the property timezone,
then requires yesterday through 28 days before today, inclusive. It uses calendar
date arithmetic independent of daylight-saving day length. Invalid or ambiguous
reference timestamps fail with EVIDENCE_INVALID (`ga4_reference_time`).

Timezone comes only from actual accepted response `metadata.timeZone`. At least
one nonblank observation is required; every supplied nonblank timezone must be
valid and agree after canonicalizing supported aliases. Missing timezone produces
FIELD_OBSERVATION_REQUIRED (`ga4_timezone`); invalid/conflicting observations produce
EVIDENCE_INVALID (`ga4_timezone`). No default, Workspace configuration or other
artifact supplies missing observations. Legacy v1 uses only its own existing
metadata and frozen property context; it is never upgraded or rewritten.

Requests outside the calculated window produce WINDOW_MISMATCH
(`ga4_completed_days`) even when explicit endpoints match caller requirements or
decision lists are empty. Read-only `ga4_context.reporting_window` records the
expected start/end, reference instant with DRAFT_CREATED_AT origin, and canonical
timezone with PROVIDER_RESPONSE_METADATA origin. Original requested dates remain
separate; no observed reporting dates, daily rows or zero-activity days are invented.
Selected Jobs with different acquisition properties produce EVIDENCE_INVALID
(`ga4_property_scope`); conflicting observed timezones across selected Jobs produce
EVIDENCE_INVALID (`ga4_timezone`). Existing multi-Job population blockers remain.

Read-only `field_checks.ga4_context` preserves the bundle's recorded property,
requested endpoints, validated response header names and existing normalized
provider currency/timezone metadata per Job. Its additive `metric_provenance`
describes the totalUsers alias, native engagement duration in seconds and the
derived expression/unit. These are mapping definitions, not proof that legacy
artifacts contain the metrics; presence/field checks establish actual observations.
It contains no business row values.
These are requested/acquisition fields and provider metadata, not an invented
observed reporting period. Acquisition time and every original membership/context/
Run/Job/Attempt/Validation/Artifact reference remain unchanged. No current Workspace
connection, newer Run or inferred property timezone repairs historical evidence.

The runtime checks users/time capability per artifact rather than globally blocking
new supported Content evidence. DECISION_REQUIRED (`content_coverage`) remains
independent of the all-returned-row policy. Missing legacy provenance and population/
warning coverage remain independent blockers, even when decision lists are empty. Multiple legitimate
Jobs remain independent with existing multi_job_coverage blockers; there is no
one-Job restriction.
All seven families now have inspection, but their documented gaps still prevent
real COMPLETE readiness. NOT_READY/PARTIAL/COMPLETE, EXPLICIT_REQUIREMENTS_ONLY and
delivery NOT_EVALUATED remain unchanged. No live GA4 or delivery acceptance is claimed.

---

## 16. Validation findings

Structured findings include:

```text
check_id
severity
passed
message
expected
actual
```

Severity:

```text
INFO
WARNING
ERROR
```

Prefer source-specific findings/operational codes over unnecessary global validation-status expansion.

---

## 17. Contract-change gate

Any change to persisted IDs, statuses, SQLite schema/constraints, artifact paths, TypeScript interfaces, IPC contracts, or serialization meaning requires:

```text
inspect live implementation and compatibility
→ add deterministic failing coverage
→ design migration/compatibility if needed
→ implement explicitly
→ verify affected boundaries
→ document the adopted contract
```

Documentation alone never performs a migration.

---

## 18. Governing data rule

> **If provider evidence does not prove a value, RoofRoom must not invent it, infer it as source fact, copy it from the request into observation, or replace it with zero.**

### Blog v2 per-draft required sets (approved 2026-10-22)

A v2 draft may persist `requirements` alongside immutable `selected_evidence`.
The strict version-1 requirements profile additionally accepts optional
`keyword_planner_keywords` and `serp_queries`: null/absent means unselected;
a selected set is a nonempty array of unique nonblank strings, preserving exact
values and order. Empty/malformed/duplicate sets are rejected. There is no
universal required set and no source collection or validation dependency on these
package-specific choices. Existing drafts without requirements remain readable
and unchanged; evaluation cannot backfill selected sets into them. Selecting or
changing requirements/evidence requires a new draft. A supplied evaluation or
publication profile must exactly match the frozen profile, including all scope,
calendar and family requirements. Publication rejects a changed profile before
staging evidence.

Readiness reports `required_set_coverage` separately for Planner and SERP:
`UNRESOLVED`, `MISSING` or `SATISFIED`, with required, observed and missing terms.
Only identity/integrity-verified VALID evidence successfully inspected through
existing source normalizers contributes coverage. Planner API uses source-owned
`matched_requested_keywords`, based on exact identity or explicit provider
`closeVariants`; requested context alone and unrelated returned strings cannot
cover missing terms. Manual CSV uses actual returned keywords while retaining
its independent unresolved request-scope check. SERP uses actual normalized row
queries after provider query/context verification. No result rows, LOW_DATA or
NO_DATA do not establish coverage under an invented empty-result policy.

Selected Jobs may contribute observed terms to this coverage diagnostic while
retaining each independent evidence identity and field inspection. Metrics/rows
are never merged, deduplicated or synthesized. Existing `multi_job_coverage`
overlap-policy blockers remain separate. Missing terms produce
FIELD_OBSERVATION_REQUIRED (`keyword_coverage` / `query_coverage`); no frozen set
produces DECISION_REQUIRED when that family has selected evidence. A set coverage
pass does not clear currency, calendar, freshness, field, missing-dataset or
publication blockers and does not declare full Blog delivery complete.

### Blog v2 desktop requirements/evidence boundary (2026-10-22)

The desktop `BLOG V2` view uses the existing Workspace selector and a strict
`desktop:blog-writing-pack:v2` preload/IPC boundary. Its explicit actions are
CATALOG, REVIEW, FREEZE, LOAD, EVALUATE, PUBLISH, PUBLICATIONS, OPEN_JSON and
REVEAL_JSON. This boundary performs no
provider acquisition, retry, new Run/Job/Attempt, credential work or migration.
The v1 single-Run Build/Open/Reveal path remains separate.

CATALOG resolves accepted Artifact/Attempt/Validation identities through the
existing v2 resolver and byte-integrity loader, only for COMPLETED or
COMPLETED_WITH_WARNINGS Runs within the selected Workspace. Unsupported source
families cannot be substituted. Unavailable candidates cannot be selected;
LOW_DATA/NO_DATA remain warning verdicts, with downstream coverage unresolved
under existing rules. No newest-Run, historical-date or required-term selection
is automatic. All seven mandatory families remain visible; Trends stays optional.

The renderer supplies only explicit keyword/query sets, requested date endpoints
and Planner request scope. Main retains the current canonical family decisions
and source-change requirements; the renderer cannot replace those policy lists.
Blank sets/windows stay null/unresolved. REVIEW assembles and evaluates an
in-memory v2 snapshot without persisting a draft. FREEZE accepts only the current
main-owned review ID and Workspace, re-resolves exact membership/context/integrity,
and saves a new immutable draft through the existing store. Older delayed reviews
cannot replace the current review. Editing a frozen selection requires a new draft.

LOAD returns the stored requirements and separate evidence identities with a
SHA-256 revision of the complete parsed snapshot. EVALUATE and PUBLISH require
that exact revision and Workspace; drift produces DRAFT_CHANGED rather than
retargeting a frozen request. Evaluation uses current existing backend checks,
without persisting verdicts or changing membership. Publication performs an
existing-rule publication-time preflight and, when eligible, calls the existing
JSON publisher with guarded draft reads and its own post-staging reevaluation.
Draft-time readiness alone never authorizes publication; mandatory and optional
integrity blockers remain authoritative. The renderer's publication control uses
the main-computed permission, and IPC validates its consistency with the verdict.

Renderer results are explicit safe projections: frozen requirements, identity/
SHA-256/size/acquisition time and whitelisted requested-scope metadata, per-family
coverage, actual observed/missing terms, field counts/status and safe blockers.
No raw bytes/rows, credentials, original import paths, supporting metadata paths
or provider error text cross this boundary. Workspace/view changes invalidate
pending UI results; navigation warns before discarding unfrozen edits. Persistent
catalogs list only valid same-Workspace draft directories, ignoring v1 output,
publications, temporary/invalid directories and symlinks.

This workflow does not establish real source eligibility or full application
acceptance. JSON publication remains JSON_ONLY_PUBLISHED with INCOMPLETE delivery;
v2 workbook and ordinary downloadable v2 export remain absent.

The verified JSON access follow-up (2026-10-23) lists existing publications for
the selected persisted Workspace/draft and frozen evidence/requirements. Open
and Reveal accept only those identities, never renderer paths. Main resolves the
fixed payload.json beneath the canonical publication root, rejects symlinks and
inaccessible/nonregular files, verifies the published inventory and authoritative
size/SHA-256 receipts, and rechecks frozen membership/requirements before native
shell dispatch. Missing, modified or mismatched output fails without replacement.
Safe typed errors reach the renderer; controls require an explicit publication
selection and disable unavailable output. File access does not change current
source readiness or authorize a new publication. Deterministic adapter/UI tests
do not establish packaged OS application/Finder behavior.
