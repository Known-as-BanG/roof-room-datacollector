// Deterministic: query-group dataset metadata in a multi-source Run (no run-level request) reads the source's frozen request.
const assert = require('node:assert/strict');
const path = require('node:path');
const [build] = process.argv.slice(2);
const { MetadataManager } = require(path.join(build, 'main/core/metadata-manager.js'));

const frozen = {
  included: true, task_id: 'google-trends-interest-over-time', source_mode: 'GOOGLE_TRENDS_UI', country_code: 'TR',
  language_code: null, category_id: null, category_name: 'All Categories', search_type: 'Web Search', selection_type: 'Search Term',
  dataset_type: 'INTEREST_OVER_TIME', requested_date_start: '2024-11-23', requested_date_end: '2026-11-22', query_groups: [],
};
const group = { query_group_id: 'GT01', query_group_name: 'category_language', queries: ['salon çiçeği', 'salon bitkisi'] };
const input = (snapshotSource) => ({
  run: { run_id: 'run-1', application_version: 'synthetic', requested_configuration: null,
    configuration_snapshot: { source_id: null, sources: { 'google-trends': snapshotSource } } },
  job: { job_id: 'job-1', run_id: 'run-1', source_id: 'google-trends', job_key: 'GT01', query_group_id: 'GT01' },
  attempt: { attempt_id: 'att-1', job_id: 'job-1', attempt_number: 1 },
  raw_artifact: { artifact_id: 'art-1', run_id: 'run-1', job_id: 'job-1', attempt_number: 1, source_id: 'google-trends', created_at: '2026-11-23T03:39:41.000Z', relative_path: 'google-trends/raw/GT01.csv' },
  source: { source_id: 'google-trends', source_name: 'Google Trends', source_mode: 'GOOGLE_TRENDS_UI' },
  source_context: { query_group: group },
  validation_status: 'VALID',
  actual_date_start: '2024-11-24', actual_date_end: '2026-11-22', country_name: 'Turkey',
});

const document = new MetadataManager().createDatasetMetadata(input(frozen));
assert.equal(document.dataset_type, 'INTEREST_OVER_TIME');
assert.equal(document.country_code, 'TR');
assert.equal(document.requested_date_start, '2024-11-23');
assert.equal(document.requested_date_end, '2026-11-22');
assert.equal(document.query_group_id, 'GT01');

// Without a frozen per-source request the previous contract still refuses, instead of inventing values.
const { dataset_type: _dropped, ...incomplete } = frozen;
assert.throws(() => new MetadataManager().createDatasetMetadata(input(incomplete)), /requires requested configuration/);
console.log('PASS multi-source query-group metadata uses the frozen source request and refuses an incomplete one');
