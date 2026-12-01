const assert = require('node:assert/strict');
const path = require('node:path');
const [build] = process.argv.slice(2);
const { resolveSixReportReview } = require(path.join(build, 'main/app/desktop-ads-search-reporting-review.js'));
const { DESKTOP_TASK_CATALOG, GOOGLE_ADS_SIX_REPORTS_WINDOWS } = require(path.join(build, 'desktop-task-catalog.js'));

const customerId = '1357924680';
const at = new Date('2026-10-27T09:00:00Z');
const evidence = [{ workspace_id: 'ws_windows', customer_id: customerId, time_zone: 'Europe/Istanbul',
  validation_status: 'VALID', artifact_id: 'synthetic_metadata', artifact_sha256: 'synthetic' }];
const expected = {
  'google-ads-search-reporting-7-days': ['2026-10-20', '2026-10-26'],
  'google-ads-search-reporting-30-days': ['2026-09-27', '2026-10-26'],
  'google-ads-search-reporting-previous-30-days': ['2026-08-28', '2026-09-26'],
  'google-ads-search-reporting-90-days': ['2026-07-29', '2026-10-26'],
};

for (const [taskId, [start, end]] of Object.entries(expected)) {
  const review = resolveSixReportReview('ws_windows', { included: true, task_id: taskId }, customerId, at, evidence);
  assert.equal(review.task_id, taskId);
  assert.equal(review.requested_date_start, start, `${taskId} start`);
  assert.equal(review.requested_date_end, end, `${taskId} end`);
  assert.equal(review.reference_date, '2026-10-27');
  assert.equal(review.dataset_schema_version, 2);
  assert.equal(review.jobs.length, 6);
  assert.equal(new Set(review.datasets).size, 6);
  assert.ok(review.jobs.every(job => job.requested_date_start === start && job.requested_date_end === end
    && job.dataset_schema_version === 2 && job.customer_id === customerId), `${taskId} Job dates/schema`);
  assert.ok(review.review_queries.every(query => query.query.includes(start) && query.query.includes(end)), `${taskId} native queries`);
}

assert.throws(() => resolveSixReportReview('ws_windows', { included: true, task_id: 'google-ads-search-reporting-7-days',
  requested_date_start: '2026-10-01' }, customerId, at, evidence), /without supplied account, dates or Jobs/u);
assert.throws(() => resolveSixReportReview('ws_windows', { included: true, task_id: 'google-ads-search-reporting-unknown' },
  customerId, at, evidence), /without supplied account, dates or Jobs/u);

const collectionIds = DESKTOP_TASK_CATALOG.filter(task => task.task_kind === 'COLLECTION' && task.source_id === 'google-ads-search-reporting')
  .map(task => task.task_id);
for (const taskId of Object.keys(expected)) assert.ok(collectionIds.includes(taskId), `${taskId} catalog entry`);
assert.deepEqual(Object.keys(GOOGLE_ADS_SIX_REPORTS_WINDOWS).sort(), Object.keys(expected).sort());

console.log('PASS SIX-REPORT-WINDOWS-001: W7, W30, WP30 and W90 resolve six schema-v2 Jobs with account-local frozen dates; supplied dates and unknown windows are rejected');
