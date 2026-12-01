// Deterministic unit checks for preset-owned task defaults and blockers (no UI, no provider).
const assert = require('node:assert/strict');
const path = require('node:path');
const [build] = process.argv.slice(2);
const m = require(path.join(build, 'shared/preset-task-configuration.js'));

const ctx = {
  connections: [
    { source_id: 'google-ads-search-reporting', customer_id: '1357924680' },
    { source_id: 'google-ads-search-terms', customer_id: '1357924680' },
    { source_id: 'google-search-console-query-page', site_url: 'https://example.test/' },
  ],
  query_group_ids: ['G1', 'G2'],
};
const conv = { task_id: 'google-ads-conversion-date-performance', source_id: 'google-ads-search-reporting' };
const period = { task_id: 'google-ads-search-terms-period', source_id: 'google-ads-search-reporting' };
const trends = { task_id: 'google-trends-interest-over-time', source_id: 'google-trends', date_policy: 'ROLL' };
const ads = { task_id: 'google-ads-search-terms', source_id: 'google-ads-search-terms', date_policy: 'ROLL' };
const gsc = { task_id: 'gsc-query-current-previous-28-days', source_id: 'google-search-console-query-page' };

// Defaults ignore Tasks state entirely: only connections and shared query groups feed them.
const convDefault = m.createPresetTaskConfiguration(conv, ctx, undefined);
assert.deepEqual(convDefault, { included: true, task_id: conv.task_id, requested_date_start: '', requested_date_end: '' });
assert.equal(m.getPresetTaskBlocker(conv, convDefault, ctx), 'Enter a valid start and end date (YYYY-MM-DD, start ≤ end).');
assert.equal(m.getPresetTaskBlocker(conv, { ...convDefault, requested_date_start: '2026-09-01', requested_date_end: '2026-09-30' }, ctx), null);
assert.match(m.getPresetTaskBlocker(conv, { ...convDefault, requested_date_start: '2026-09-30', requested_date_end: '2026-09-01' }, ctx), /valid start and end date/);
assert.match(m.getPresetTaskBlocker(conv, convDefault, { ...ctx, connections: [] }), /Connect Google Ads search reporting/);

// Trends: rolling default keeps every shared group; explicit mode carries dates; unknown group is blocked.
const trendsDefault = m.createPresetTaskConfiguration(trends, ctx, undefined);
assert.deepEqual(trendsDefault, { included: true, task_id: trends.task_id, date_policy: 'ROLL', query_group_ids: ['G1', 'G2'] });
assert.equal(m.getPresetTaskBlocker(trends, trendsDefault, ctx), null);
assert.match(m.getPresetTaskBlocker(trends, { ...trendsDefault, query_group_ids: ['GONE'] }, ctx), /no longer configured/);
assert.equal(m.getPresetTaskBlocker(trends, { ...trendsDefault, query_group_ids: [] }, ctx), 'Select at least one Trends query group.');

// Ads search terms: customer comes from the connection; explicit mode needs valid dates.
const adsDefault = m.createPresetTaskConfiguration(ads, ctx, undefined);
assert.deepEqual(adsDefault, { included: true, task_id: ads.task_id, date_policy: 'ROLL', customer_id: '1357924680' });
assert.equal(m.getPresetTaskBlocker(ads, adsDefault, ctx), null);
const adsExplicit = m.createPresetTaskConfiguration(ads, ctx, { ...adsDefault, date_mode: 'EXPLICIT' });
assert.equal(adsExplicit.date_mode, 'EXPLICIT');
assert.ok(m.getPresetTaskBlocker(ads, adsExplicit, ctx));

// Contract-unsaved-only tasks are never ready as preset datasets.
assert.equal(m.getPresetTaskBlocker(period, m.createPresetTaskConfiguration(period, ctx, undefined), ctx), 'Enter a valid start and end date (YYYY-MM-DD, start ≤ end).');
assert.equal(m.getPresetTaskBlocker(period, { included: true, task_id: period.task_id, requested_date_start: '2026-09-01', requested_date_end: '2026-09-30' }, ctx), null);
// Action Conversions: exact account/resources/selection; saved-preset-ready when complete.
const action = { task_id: 'google-ads-action-conversions', source_id: 'google-ads-search-reporting' };
const actionDefault = m.createPresetTaskConfiguration(action, ctx, undefined);
assert.equal(actionDefault.customer_id, '1357924680');
assert.match(m.getPresetTaskBlocker(action, actionDefault, ctx), /accepted Conversion Actions artifact ID/);
const actionReady = { ...actionDefault, action_artifact_id: 'artifact_x', action_resources: ['customers/1357924680/conversionActions/12'],
  grains: ['CAMPAIGN'], date_bases: ['CONVERSION_DATE'], windows: ['W30'] };
assert.equal(m.getPresetTaskBlocker(action, actionReady, ctx), null);
assert.match(m.getPresetTaskBlocker(action, { ...actionReady, action_resources: ['customers/9999999999/conversionActions/12'] }, ctx), /resources must be unique/);
assert.match(m.getPresetTaskBlocker(action, { ...actionReady, action_resources: ['customers/1357924680/conversionActions/12', ''] }, ctx), /blank lines/);
assert.equal(m.getPresetTaskBlocker(action, { ...actionReady, windows: undefined, date_mode: 'EXPLICIT', requested_date_start: '2026-09-01', requested_date_end: '2026-09-30' }, ctx), null);
// Single-source contract: action/period/six reports cannot share a preset with another source.
const trendsEntry = { task: trends, config: trendsDefault };
const actionEntry = { task: action, config: actionReady };
assert.deepEqual(m.getPresetExecutionBlockers([trendsEntry, actionEntry], ctx).map(b => b.task_id), ['google-ads-action-conversions']);
assert.deepEqual(m.getPresetExecutionBlockers([actionEntry], ctx), []);
assert.deepEqual(m.getPresetExecutionBlockers([{ task: trends, config: { ...trendsDefault, included: false } }, actionEntry], ctx), []);

// Saved inputs survive re-inclusion of the same task and never leak across task identities.
const kept = m.createPresetTaskConfiguration(conv, ctx, { ...convDefault, requested_date_start: '2026-01-01', requested_date_end: '2026-01-31', task_id: 'other' });
assert.equal(kept.requested_date_start, '');
assert.equal(m.createPresetTaskConfiguration(conv, ctx, { ...convDefault, requested_date_start: '2026-01-01' }).requested_date_start, '2026-01-01');

// GSC needs a connected property; GA4 needs a valid range.
assert.equal(m.getPresetTaskBlocker(gsc, m.createPresetTaskConfiguration(gsc, ctx, undefined), ctx), null);
assert.match(m.getPresetTaskBlocker(gsc, m.createPresetTaskConfiguration(gsc, { ...ctx, connections: [] }, undefined), { ...ctx, connections: [] }), /Search Console property/);

console.log('PASS preset-owned task defaults and named blockers (deterministic)');
