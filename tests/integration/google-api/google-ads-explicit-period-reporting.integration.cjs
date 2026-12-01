const assert = require('node:assert/strict');
const path = require('node:path');
const build = process.argv[2];
const { resolveActionConversionsReview } = require(path.join(build, 'main/app/desktop-action-conversions-review.js'));
const { resolveSearchTermsPeriodReview, SEARCH_TERMS_PERIOD_TASK_ID } = require(path.join(build, 'main/app/desktop-search-terms-period-review.js'));
const { createGoogleAdsReportingJobContext, requireGoogleAdsReportingJobContext } = require(path.join(build, 'main/sources/google-ads/search-reporting-request.js'));
const { buildActionConversionsQuery } = require(path.join(build, 'main/sources/google-ads/action-conversions.js'));
const { buildSearchTermPerformanceQuery } = require(path.join(build, 'main/sources/google-ads/search-terms-request.js'));

const customer = '1357924680';
const resources = ['7700323192', '7792284185'].map(id => `customers/${customer}/conversionActions/${id}`);
const evidence = (timeZone) => [{ workspace_id: 'ws', customer_id: customer, time_zone: timeZone, validation_status: 'VALID', artifact_id: 'meta' }];
const actionProof = {
  workspace_id: 'ws', customer_id: customer, artifact_id: 'accepted-actions', artifact_sha256: 'a'.repeat(64),
  rows: resources.map((resource, index) => ({ conversion_action_resource_name: resource, conversion_action_id: resource.split('/').at(-1), conversion_action_name: `Action ${index}` })),
};
const explicitAction = (overrides = {}) => ({
  included: true, task_id: 'google-ads-action-conversions', customer_id: customer, action_artifact_id: 'accepted-actions',
  action_resources: resources, grains: ['CAMPAIGN', 'KEYWORD'], date_bases: ['INTERACTION_DATE', 'CONVERSION_DATE'],
  date_mode: 'EXPLICIT', requested_date_start: '2026-08-24', requested_date_end: '2026-09-23', ...overrides,
});

// Explicit action period: one native Job per grain and date basis, exact requested dates, no rolling window.
const at = new Date('2026-11-09T10:00:00Z');
const action = resolveActionConversionsReview('ws', explicitAction(), customer, at, evidence('Europe/Istanbul'), actionProof);
assert.equal(action.jobs.length, 4);
for (const job of action.jobs) {
  assert.equal(job.window_id, 'EXPLICIT');
  assert.equal(job.requested_date_start, '2026-08-24');
  assert.equal(job.requested_date_end, '2026-09-23');
  assert.equal(job.time_zone, 'Europe/Istanbul');
  assert.deepEqual(job.action_resources, resources);
}
assert.equal(new Set(action.jobs.map(job => `${job.dataset_type}__${job.window_id}__${job.date_basis}`)).size, 4);
const actionQuery = buildActionConversionsQuery(action.jobs[0]);
assert.match(actionQuery, /segments\.date BETWEEN '2026-08-24' AND '2026-09-23'/u);
assert.match(actionQuery, /segments\.conversion_action IN \('customers\/1357924680\/conversionActions\/7700323192', 'customers\/1357924680\/conversionActions\/7792284185'\)/u);

// Explicit and rolling selections cannot be mixed; invalid or reversed explicit dates fail closed.
assert.throws(() => resolveActionConversionsReview('ws', explicitAction({ windows: ['W7'] }), customer, at, evidence('Europe/Istanbul'), actionProof));
assert.throws(() => resolveActionConversionsReview('ws', explicitAction({ requested_date_start: '2026-09-24', requested_date_end: '2026-09-23' }), customer, at, evidence('Europe/Istanbul'), actionProof));
assert.throws(() => resolveActionConversionsReview('ws', explicitAction({ requested_date_end: '2026-02-30' }), customer, at, evidence('Europe/Istanbul'), actionProof));
assert.throws(() => resolveActionConversionsReview('ws', { ...explicitAction(), date_mode: undefined, windows: undefined, requested_date_start: '2026-08-24' }, customer, at, evidence('Europe/Istanbul'), actionProof));

// Search Terms explicit period: one SEARCH_TERMS Job, exact dates, advertiser time zone carried for completed-day labels.
const periodConfig = { included: true, task_id: SEARCH_TERMS_PERIOD_TASK_ID, requested_date_start: '2026-09-24', requested_date_end: '2026-09-30' };
const period = resolveSearchTermsPeriodReview('ws', periodConfig, customer, new Date('2026-10-28T10:00:00Z'), evidence('Europe/Istanbul'));
assert.equal(period.jobs.length, 1);
assert.equal(period.jobs[0].dataset_type, 'SEARCH_TERMS');
assert.equal(period.jobs[0].dataset_schema_version, 2);
assert.equal(period.jobs[0].period_time_zone, 'Europe/Istanbul');
assert.equal(period.jobs[0].requested_date_start, '2026-09-24');
assert.equal(period.jobs[0].requested_date_end, '2026-09-30');
assert.equal(period.period_status_at_review, 'FINAL');
assert.match(period.review_queries[0].query, /segments\.date BETWEEN '2026-09-24' AND '2026-09-30'/u);
assert.match(period.review_queries[0].query, /customer\.currency_code/u);
assert.equal(period.reference_date, '2026-10-28');

// Account time zone, not the process/local clock, decides the day: 04:00Z is still 2026-11-08 in Los Angeles.
const pending = resolveSearchTermsPeriodReview('ws', { ...periodConfig, requested_date_start: '2026-10-29', requested_date_end: '2026-11-09' },
  customer, new Date('2026-11-09T04:00:00Z'), evidence('America/Los_Angeles'));
assert.equal(pending.reference_date, '2026-11-08');
assert.equal(pending.period_status_at_review, 'PENDING_FINAL_DAY');
assert.equal(pending.requested_date_end, '2026-11-09');
const complete = resolveSearchTermsPeriodReview('ws', { ...periodConfig, requested_date_start: '2026-10-29', requested_date_end: '2026-11-07' },
  customer, new Date('2026-11-09T04:00:00Z'), evidence('America/Los_Angeles'));
assert.equal(complete.period_status_at_review, 'FINAL');

// Period-only fields stay closed: other tasks, other datasets, schemas, zones and extra inputs are rejected.
assert.throws(() => resolveSearchTermsPeriodReview('ws', { ...periodConfig, windows: ['W7'] }, customer, at, evidence('Europe/Istanbul')));
assert.throws(() => resolveSearchTermsPeriodReview('ws', periodConfig, customer, at, []));
assert.throws(() => resolveSearchTermsPeriodReview('ws', periodConfig, customer, at, evidence('Not/AZone')));
assert.throws(() => createGoogleAdsReportingJobContext({ dataset_type: 'CAMPAIGN_PERFORMANCE', customer_id: customer, requested_date_start: '2026-09-24', requested_date_end: '2026-09-30', dataset_schema_version: 2, period_time_zone: 'Europe/Istanbul' }));
assert.throws(() => requireGoogleAdsReportingJobContext({ ...period.jobs[0], dataset_schema_version: 3 }));
assert.throws(() => requireGoogleAdsReportingJobContext({ ...period.jobs[0], period_time_zone: 'Not/AZone' }));

// The rolling six-report SEARCH_TERMS Job keeps no period zone; its contract is unchanged.
const rolling = createGoogleAdsReportingJobContext({ dataset_type: 'SEARCH_TERMS', customer_id: customer, requested_date_start: '2026-09-24', requested_date_end: '2026-09-30', dataset_schema_version: 2 });
assert.equal('period_time_zone' in rolling, false);
assert.match(buildSearchTermPerformanceQuery(rolling), /FROM search_term_view/u);

console.log('PASS explicit periods: exact action/Search Terms request dates, account-timezone completed-day status, pending final day, and closed period-only fields');
