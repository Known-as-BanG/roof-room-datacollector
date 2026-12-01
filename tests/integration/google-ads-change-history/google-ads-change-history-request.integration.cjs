const assert = require('node:assert/strict');
const path = require('node:path');

const [buildRoot] = process.argv.slice(2);
if (!buildRoot) throw new Error('Expected compiled build root.');

const requestModule = require(
  path.join(
    buildRoot,
    'main/sources/google-ads/google-ads-change-history-request.js',
  ),
);

const {
  buildGoogleAdsChangeHistoryQuery,
  assertGoogleAdsChangeHistoryPeriod,
  resolveGoogleAdsChangeHistoryConfiguration,
} = requestModule;

// Reproduce the native START_DATE_TOO_OLD rejection without calling the provider.
const failedPeriod = { requested_date_start: '2026-09-28', requested_date_end: '2026-10-27', time_zone: 'Europe/Istanbul' };
for (const instant of ['2026-10-28T05:19:30.539Z', '2026-10-28T05:19:51.339Z', '2026-10-28T06:31:25.336Z']) {
  assert.throws(() => assertGoogleAdsChangeHistoryPeriod(failedPeriod, new Date(instant)), /30 days|Review again/);
}
const config = { customer_id: '1234567890', dataset_type: 'CHANGE_HISTORY', date_policy: 'TODAY_MINUS_30_TO_YESTERDAY' };
for (const [instant, time_zone, start, end] of [
  ['2026-10-28T06:31:25.336Z', 'Europe/Istanbul', '2026-09-29', '2026-10-27'],
  ['2026-10-27T21:00:00Z', 'Europe/Istanbul', '2026-09-29', '2026-10-27'],
  ['2026-10-28T06:31:25.336Z', 'America/Los_Angeles', '2026-09-28', '2026-10-26'],
  ['2024-03-01T12:00:00Z', 'UTC', '2024-02-01', '2024-02-29'],
  ['2026-01-01T12:00:00Z', 'UTC', '2025-12-03', '2025-12-31'],
  ['2026-11-02T12:00:00Z', 'America/New_York', '2026-10-04', '2026-11-01'],
  ['2026-11-03T04:30:00Z', 'America/New_York', '2026-10-05', '2026-11-01'],
  ['2026-03-09T04:30:00Z', 'America/New_York', '2026-02-07', '2026-03-08'],
]) {
  const before = structuredClone(config);
  const proof = [{ customer_id: config.customer_id, time_zone, validation_status: 'VALID' }];
  const resolved = resolveGoogleAdsChangeHistoryConfiguration(config, new Date(instant), proof);
  assert.deepEqual(config, before, 'Saved preset intent must not be mutated');
  assert.equal(resolved.date_policy, 'EXPLICIT');
  assert.equal(resolved.requested_date_start, start);
  assert.equal(resolved.requested_date_end, end);
  assert.equal(resolved.jobs[0].requested_date_start, start);
  assert.equal(resolved.jobs[0].requested_date_end, end);
  assertGoogleAdsChangeHistoryPeriod(resolved, new Date(instant));
  const query = buildGoogleAdsChangeHistoryQuery(resolved);
  assert(query.includes(`change_event.change_date_time >= '${start}'`));
}

const query = buildGoogleAdsChangeHistoryQuery({
  requested_date_start: '2026-09-24',
  requested_date_end: '2026-10-23',
});

assert.equal(
  query,
  [
    'SELECT',
    'change_event.change_date_time,',
    'change_event.user_email,',
    'change_event.client_type,',
    'change_event.change_resource_type,',
    'change_event.change_resource_name,',
    'change_event.resource_change_operation',
    'FROM change_event',
    "WHERE change_event.change_date_time >= '2026-09-24'",
    "AND change_event.change_date_time < '2026-10-24'",
    'LIMIT 10000',
  ].join(' '),
);

// Evaluate the emitted absolute bounds, including fractional seconds on the last day.
const [, start, end] = query.match(/change_date_time >= '([^']+)' AND change_event.change_date_time < '([^']+)'/);
for (const [stamp, included] of [
  ['2026-09-23 23:59:59', false], ['2026-09-24 00:00:00', true],
  ['2026-10-23 00:00:00', true], ['2026-10-23 12:00:00', true],
  ['2026-10-23 23:59:59.999999', true], ['2026-10-24 00:00:00', false],
]) assert.equal(stamp >= start && stamp < end, included, stamp);
assert.match(buildGoogleAdsChangeHistoryQuery({requested_date_start:'2024-02-01',requested_date_end:'2024-02-29'}), /< '2024-03-01' LIMIT 10000$/);
assert.match(buildGoogleAdsChangeHistoryQuery({requested_date_start:'2026-12-31',requested_date_end:'2026-12-31'}), /< '2027-01-01' LIMIT 10000$/);
for (const [startDate, endDate] of [['2026-02-30','2026-03-01'],['2026-01-01','2026-01-31'],['2026-10-24','2026-10-23'],["2026-09-24' OR 1=1",'2026-10-23']]) {
  assert.throws(() => buildGoogleAdsChangeHistoryQuery({requested_date_start:startDate,requested_date_end:endDate}));
}

console.log(
  'PASS GOOGLE-ADS-CHANGE-HISTORY-REQUEST-001: exact GAQL shape is locked',
);
