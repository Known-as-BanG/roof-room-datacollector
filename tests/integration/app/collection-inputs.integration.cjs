function serpTask() { return { task_id: 'serpapi-serp-snapshot', source_id: 'serpapi' }; }
// Deterministic checks for collection-level inputs: bulk terms, generated IDs, date range and keyword application.
const assert = require('node:assert/strict');
const path = require('node:path');
const [build] = process.argv.slice(2);
const m = require(path.join(build, 'shared/collection-inputs.js'));

// Bulk terms: commas and line breaks split; trimming, inner whitespace, empties and duplicates handled.
assert.deepEqual(m.parseBulkTerms('starliçe, yukka çiçeği, zamia'), ['starliçe', 'yukka çiçeği', 'zamia']);
assert.deepEqual(m.parseBulkTerms(' starliçe ,\n yukka   çiçeği\r\nzamia,,  , '), ['starliçe', 'yukka çiçeği', 'zamia']);
assert.deepEqual(m.parseBulkTerms('Zamia, zamia, İç mekan, iç mekan'), ['Zamia', 'İç mekan']);
// Turkish casing: dotless I is a different letter, so ZAMIA (zamıa) is not folded into zamia.
assert.deepEqual(m.parseBulkTerms('zamia, ZAMIA'), ['zamia', 'ZAMIA']);
assert.deepEqual(m.parseBulkTerms(''), []);
assert.deepEqual(m.parseBulkTerms('starliçe, '), ['starliçe']);

// Keys: Turkish letters transliterated, ASCII slug, pattern-safe for SerpApi job_key and KWP group_id.
const JOB_KEY = /^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/u;
assert.equal(m.toTermKey('starliçe'), 'starlice');
assert.equal(m.toTermKey('Yukka Çiçeği'), 'yukka-cicegi');
assert.equal(m.toTermKey('İç mekân bitkileri!'), 'ic-mekan-bitkileri');
assert.equal(m.toTermKey('???'), 'term');
for (const term of ['şeflera   (büyük)', 'ağaç - 1.5 m', 'ğğğ', 'x'.repeat(200)]) assert.match(m.toTermKey(term), JOB_KEY);

// SerpApi: generated unique IDs; unchanged query text keeps its saved ID; removed queries disappear.
assert.deepEqual(m.toSerpApiQueries(['starliçe', 'yukka çiçeği', 'zamia'], []), [
  { job_key: 'starlice', query: 'starliçe' },
  { job_key: 'yukka-cicegi', query: 'yukka çiçeği' },
  { job_key: 'zamia', query: 'zamia' },
]);
assert.deepEqual(m.toSerpApiQueries(['zamia', 'starliçe'], [{ job_key: 'SERP-ZAMIA-001', query: 'zamia' }]), [
  { job_key: 'SERP-ZAMIA-001', query: 'zamia' },
  { job_key: 'starlice', query: 'starliçe' },
]);
assert.deepEqual(m.toSerpApiQueries(['a b', 'a-b'], []).map((query) => query.job_key), ['a-b', 'a-b-2']);
assert.deepEqual(m.toSerpApiQueries(['starlice', 'starliçe'], [{ job_key: 'starlice', query: 'starlice' }]).map((q) => q.job_key),
  ['starlice', 'starlice-2']);

// Version 2: kept queries keep query_id and other saved fields; new queries get query_id = job_key.
assert.deepEqual(m.toSerpApiQueries(['zamia', 'starliçe'], [{ job_key: 'ADS-SERP-009', query: 'zamia', query_id: 'ADS-SERP-009' }], { withQueryId: true }), [
  { job_key: 'ADS-SERP-009', query: 'zamia', query_id: 'ADS-SERP-009' },
  { job_key: 'starlice', query: 'starliçe', query_id: 'starlice' },
]);
assert.deepEqual(m.applyCollectionKeywords(serpTask(), { included: true, contract_version: 2, queries: [] }, ['zamia']).config.queries,
  [{ job_key: 'zamia', query: 'zamia', query_id: 'zamia' }]);

// Keyword Planner: one group; a single saved group keeps its ID/name; empty terms clear groups.
assert.deepEqual(m.toKeywordPlannerGroups(['starliçe', 'zamia'], []),
  [{ group_id: 'keywords', group_name: 'Keywords', keywords: ['starliçe', 'zamia'] }]);
assert.deepEqual(m.toKeywordPlannerGroups(['zamia'], [{ group_id: 'KWP-SAVED', group_name: 'Saved', keywords: ['old'] }]),
  [{ group_id: 'KWP-SAVED', group_name: 'Saved', keywords: ['zamia'] }]);
assert.deepEqual(m.toKeywordPlannerGroups([], [{ group_id: 'A', group_name: 'A', keywords: ['x'] }]), []);

// Collection keywords: SerpApi + KWP applied; several KWP groups are never collapsed; others untouched.
const serp = { task_id: 'serpapi-serp-snapshot', source_id: 'serpapi' };
const kwp = { task_id: 'keyword-planner-historical-metrics', source_id: 'google-keyword-planner' };
const gsc = { task_id: 'gsc-query-page-current-28-days', source_id: 'google-search-console-query-page' };
const terms = ['starliçe', 'yukka çiçeği'];
assert.deepEqual(m.applyCollectionKeywords(serp, { included: true, task_id: serp.task_id, queries: [] }, terms), {
  status: 'APPLIED',
  config: { included: true, task_id: serp.task_id, queries: [{ job_key: 'starlice', query: 'starliçe' }, { job_key: 'yukka-cicegi', query: 'yukka çiçeği' }] },
});
assert.deepEqual(m.applyCollectionKeywords(kwp, { included: true, task_id: kwp.task_id, groups: [] }, terms).config.groups,
  [{ group_id: 'keywords', group_name: 'Keywords', keywords: terms }]);
const twoGroups = { included: true, task_id: kwp.task_id, groups: [{ group_id: 'A', group_name: 'A', keywords: ['a'] }, { group_id: 'B', group_name: 'B', keywords: ['b'] }] };
assert.deepEqual(m.applyCollectionKeywords(kwp, twoGroups, terms), { status: 'SKIPPED_MULTIPLE_GROUPS' });
assert.deepEqual(m.applyCollectionKeywords(gsc, { included: true }, terms), { status: 'NOT_APPLICABLE' });

// Collection date range: explicit-date datasets filled; mode datasets switch to EXPLICIT via the shared factory.
const ctx = { connections: [{ source_id: 'google-ads-search-terms', customer_id: '1357924680' }], query_group_ids: ['G1'] };
const ga4 = { task_id: 'google-analytics-4', source_id: 'google-analytics-4' };
const period = { task_id: 'google-ads-search-terms-period', source_id: 'google-ads-search-reporting' };
const ads = { task_id: 'google-ads-search-terms-30-days', source_id: 'google-ads-search-terms', date_policy: 'ROLL' };
const trends = { task_id: 'google-trends-interest-over-time', source_id: 'google-trends', date_policy: 'ROLL' };
const six = { task_id: 'google-ads-search-reporting-30-days', source_id: 'google-ads-search-reporting' };
const [start, end] = ['2026-10-01', '2026-10-31'];
assert.deepEqual(m.applyCollectionDateRange(ga4, { included: true, task_id: ga4.task_id, start_date: '', end_date: '' }, ctx, start, end),
  { included: true, task_id: ga4.task_id, start_date: start, end_date: end });
assert.deepEqual(m.applyCollectionDateRange(period, { included: true, task_id: period.task_id }, ctx, start, end),
  { included: true, task_id: period.task_id, requested_date_start: start, requested_date_end: end });
assert.deepEqual(m.applyCollectionDateRange(ads, { included: true, task_id: ads.task_id, date_policy: 'ROLL', customer_id: '1357924680' }, ctx, start, end),
  { included: true, task_id: ads.task_id, customer_id: '1357924680', date_mode: 'EXPLICIT', requested_date_start: start, requested_date_end: end });
assert.deepEqual(m.applyCollectionDateRange(trends, { included: true, task_id: trends.task_id, query_group_ids: ['G1'] }, ctx, start, end),
  { included: true, task_id: trends.task_id, query_group_ids: ['G1'], date_mode: 'EXPLICIT', requested_date_start: start, requested_date_end: end });
assert.equal(m.applyCollectionDateRange(six, { included: true, task_id: six.task_id }, ctx, start, end), null);
assert.equal(m.applyCollectionDateRange(gsc, { included: true, task_id: gsc.task_id }, ctx, start, end), null);
assert.equal(m.applyCollectionDateRange(serp, { included: true, task_id: serp.task_id }, ctx, start, end), null);

// Quick ranges: complete local days ending yesterday, across month boundaries.
assert.deepEqual(m.lastCompleteDays(7, new Date(2026, 10, 23)), { start: '2026-11-16', end: '2026-11-22' });
assert.deepEqual(m.lastCompleteDays(28, new Date(2026, 2, 1)), { start: '2026-02-01', end: '2026-02-28' });

console.log('collection-inputs: all checks passed');
