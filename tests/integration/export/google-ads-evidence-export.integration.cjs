const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const build = process.argv[2];
const { writeGoogleAdsEvidenceExport, buildGoogleAdsEvidenceTables } = require(path.join(build, 'main/export/google-ads-evidence-export.js'));

const customer = '1357924680';
const acquiredAt = '2026-11-09T04:00:00.000Z'; // 2026-11-08 in America/Los_Angeles: the requested end day 2026-11-09 is not complete yet.
const searchPeriod = {
  source_id: 'google-ads-search-reporting', dataset_type: 'SEARCH_TERMS', job_id: 'job-search', job_key: 'SEARCH_TERMS',
  rows: [
    { currency_code: 'TRY', campaign_id: '101', campaign_name: '=Brand', ad_group_id: '201', ad_group_name: 'Ficus', search_term: 'buy ficus',
      keyword_text: 'ficus plant', keyword_match_type: 'PHRASE', search_term_match_type: 'NEAR_PHRASE', search_term_targeting_status: 'NONE',
      performance_date: '2026-11-08', impressions: 4, clicks: 0, ctr: 0, average_cpc_micros: null, cost_micros: 0, conversions: 0,
      conversions_value: null, all_conversions: 0, all_conversions_value: null, top_impression_percentage: 0.75, absolute_top_impression_percentage: null },
    { currency_code: 'TRY', campaign_id: '101', campaign_name: 'Brand', ad_group_id: '201', ad_group_name: 'Ficus', search_term: 'ficus, large',
      keyword_text: 'ficus plant', keyword_match_type: 'PHRASE', search_term_match_type: 'NEAR_PHRASE', search_term_targeting_status: 'ADDED',
      performance_date: '2026-11-07', impressions: 12, clicks: 2, ctr: 0.1667, average_cpc_micros: 500000, cost_micros: 1500000, conversions: 1,
      conversions_value: 100, all_conversions: 1, all_conversions_value: 100, top_impression_percentage: null, absolute_top_impression_percentage: null },
  ],
  provenance: { acquired_at: acquiredAt, requested_context: { customer_id: customer, source_id: 'google-ads-search-reporting', dataset_type: 'SEARCH_TERMS',
    requested_date_start: '2026-10-29', requested_date_end: '2026-11-09', period_time_zone: 'America/Los_Angeles' } },
};
const actionDataset = (conversionAction, name, category, conversions) => ({
  performance_date: '2026-11-07', campaign_id: '101', ad_group_id: '201', criterion_id: '301', customer_id: customer, currency_code: 'TRY',
  time_zone: 'America/Los_Angeles', conversion_action: `customers/${customer}/conversionActions/${conversionAction}`, conversion_action_name: name,
  conversion_action_category: category, date_basis: 'CONVERSION_DATE', window_id: 'EXPLICIT',
  conversions_by_conversion_date: conversions, conversions_value_by_conversion_date: conversions * 10,
  all_conversions_by_conversion_date: conversions, all_conversions_value_by_conversion_date: conversions * 10,
});
const actionPerformance = {
  source_id: 'google-ads-search-reporting', dataset_type: 'ACTION_CONVERSIONS_KEYWORD', job_id: 'job-action', job_key: 'ACTION_CONVERSIONS_KEYWORD__EXPLICIT__CONVERSION_DATE',
  rows: [actionDataset('1', 'Purchase', 'PURCHASE', 3), actionDataset('2', 'Sepete Ekleme', 'ADD_TO_CART', 10)],
  provenance: { acquired_at: acquiredAt, requested_context: { customer_id: customer, source_id: 'google-ads-search-reporting',
    dataset_type: 'ACTION_CONVERSIONS_KEYWORD', requested_date_start: '2026-10-29', requested_date_end: '2026-11-09',
    time_zone: 'America/Los_Angeles', window_id: 'EXPLICIT', date_basis: 'CONVERSION_DATE' } },
};
const configuration = {
  source_id: 'google-ads-configuration', dataset_type: 'CONVERSION_ACTIONS', job_id: 'job-config', job_key: 'CONVERSION_ACTIONS',
  rows: [{ conversion_action_resource_name: `customers/${customer}/conversionActions/1`, conversion_action_id: '1', conversion_action_name: 'Purchase',
    conversion_action_status: 'ENABLED', conversion_action_type: 'WEBPAGE', conversion_action_category: 'PURCHASE', conversion_action_origin: 'WEBSITE',
    owner_customer: customer, counting_type: 'ONE_PER_CLICK', primary_for_goal: true, include_in_conversions_metric: true,
    click_through_lookback_window_days: '30', view_through_lookback_window_days: '1', attribution_model: 'DATA_DRIVEN', data_driven_model_status: 'AVAILABLE',
    default_value: null, default_currency_code: null, always_use_default_value: null, google_analytics_4_property_id: null, google_analytics_4_event_name: null }],
  provenance: { acquired_at: '2026-11-09T09:00:00.000Z', requested_context: { customer_id: customer, dataset_type: 'CONVERSION_ACTIONS' } },
};
const rollingSearchTerms = { source_id: 'google-ads-search-reporting', dataset_type: 'SEARCH_TERMS', job_id: 'job-rolling', job_key: 'SEARCH_TERMS',
  rows: [{ search_term: 'must not appear in explicit export' }], provenance: { acquired_at: acquiredAt, requested_context: { customer_id: customer } } };
const dataPackage = { manifest: { run_id: 'run_test' }, datasets: [searchPeriod, actionPerformance, configuration, rollingSearchTerms], failures: [] };

const tables = buildGoogleAdsEvidenceTables(dataPackage);
assert.equal(tables.search_terms_period.length, 2, 'only explicit-period SEARCH_TERMS rows are exported');
assert.equal(tables.action_performance.length, 2, 'purchase and add_to_cart stay separate native action rows');
assert.equal(tables.conversion_actions.length, 1);
assert.equal(tables.search_terms_period[0].period_status_at_acquisition, 'PENDING_INCOMPLETE_DAY');
assert.equal(tables.search_terms_period[0].day_status_at_acquisition, 'INCOMPLETE_AT_ACQUISITION');
assert.equal(tables.search_terms_period[1].day_status_at_acquisition, 'COMPLETE_AT_ACQUISITION');
assert.equal(tables.conversion_actions[0].snapshot_kind, 'CURRENT_CONFIGURATION_SNAPSHOT');
assert.equal(tables.conversion_actions[0].snapshot_acquired_at, '2026-11-09T09:00:00.000Z');

(async () => {
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'google-ads-evidence-'));
try {
  await writeGoogleAdsEvidenceExport(directory, dataPackage);
  const files = (await fs.readdir(directory)).sort();
  assert.deepEqual(files, ['google-ads-action-performance.csv', 'google-ads-conversion-actions.csv', 'google-ads-evidence_run_test.xlsx', 'google-ads-search-terms-period.csv']);

  const searchLines = (await fs.readFile(path.join(directory, 'google-ads-search-terms-period.csv'), 'utf8')).trim().split('\n');
  const searchHeader = searchLines[0].split(',');
  // Minimal RFC-4180 line parser: quoted cells may contain commas.
  const parseLine = (line) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/gu)].slice(0, -1).map(m => m[1].replace(/^"|"$/gu, '').replace(/""/gu, '"'));
  const column = (line, name) => parseLine(line)[searchHeader.indexOf(name)];
  assert.ok(searchHeader.includes('period_status_at_acquisition') && searchHeader.includes('day_status_at_acquisition'));
  assert.equal(column(searchLines[1], 'day_status_at_acquisition'), 'INCOMPLETE_AT_ACQUISITION');
  assert.equal(column(searchLines[1], 'cost_micros'), '0', 'a true zero cost stays zero');
  assert.equal(column(searchLines[1], 'average_cpc_micros'), '', 'a missing average CPC stays blank, not zero');
  assert.equal(column(searchLines[1], 'currency_code'), 'TRY', 'account currency travels with micros');
  assert.equal(column(searchLines[1], 'campaign_name'), "'=Brand", 'formula-leading text is neutralized in CSV');
  assert.equal(column(searchLines[2], 'average_cpc_micros'), '500000');
  assert.equal(column(searchLines[2], 'search_term'), 'ficus, large', 'commas stay inside one quoted CSV cell');
  assert.equal(parseLine(searchLines[2]).length, searchHeader.length, 'every row keeps the full column set');
  assert.ok(!searchLines.join('\n').includes('must not appear'));

  const actionLines = (await fs.readFile(path.join(directory, 'google-ads-action-performance.csv'), 'utf8')).trim().split('\n');
  assert.equal(actionLines.length, 3, 'one row per native conversion action, never summed');
  assert.match(actionLines[1], /PURCHASE/u);
  assert.match(actionLines[2], /ADD_TO_CART/u);
  assert.ok(actionLines[0].includes('conversions_by_conversion_date') && actionLines[0].includes('all_conversions_value_by_conversion_date'));

  const configLines = (await fs.readFile(path.join(directory, 'google-ads-conversion-actions.csv'), 'utf8')).trim().split('\n');
  assert.ok(configLines[0].split(',').includes('snapshot_acquired_at'));
  assert.match(configLines[1], /CURRENT_CONFIGURATION_SNAPSHOT/u);

  const workbook = await fs.readFile(path.join(directory, 'google-ads-evidence_run_test.xlsx'));
  assert.equal(workbook.subarray(0, 2).toString('latin1'), 'PK', 'XLSX is a real OOXML package');
}
finally {
  await fs.rm(directory, { recursive: true, force: true });
}

const emptyDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'google-ads-evidence-empty-'));
try {
  await writeGoogleAdsEvidenceExport(emptyDirectory, { manifest: { run_id: 'run_empty' }, datasets: [rollingSearchTerms], failures: [] });
  assert.deepEqual(await fs.readdir(emptyDirectory), [], 'no Google Ads evidence tables are written without matching datasets');
}
finally {
  await fs.rm(emptyDirectory, { recursive: true, force: true });
}

assert.throws(() => buildGoogleAdsEvidenceTables({ manifest: { run_id: 'r' }, datasets: [{ ...searchPeriod, provenance: { requested_context: searchPeriod.provenance.requested_context } }], failures: [] }),
  /acquisition time/u, 'missing acquisition time fails the export instead of inventing a completion status');

console.log('PASS Google Ads evidence export: explicit-period CSV/XLSX rows keep native micros, true zero versus missing null, pending-day labels, separate conversion actions, and labelled current configuration snapshots');
})().catch((error) => { console.error(error); process.exitCode = 1; });
