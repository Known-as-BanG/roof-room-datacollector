// End-to-end P0 delivery: synthetic accepted Google Ads evidence in a disposable Run -> real loader -> real controller export -> CSV/XLSX.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [buildRoot, workRoot] = process.argv.slice(2);
if (!buildRoot || !workRoot) throw new Error('Expected compiled build and work roots.');

const load = (name) => require(path.join(buildRoot, name));
const { StorageManager } = load('main/storage/storage-manager.js');
const { ProductionDataPackageLoader } = load('main/export/production-data-package-loader.js');
const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');
const { createGoogleAdsReportingJobContext, googleAdsReportingJobKey, requestGoogleAdsSearchReportingRaw } = load('main/sources/google-ads/search-reporting-request.js');
const { normalizeGoogleAdsConfigurationArtifact } = load('main/sources/google-ads/configuration-normalizer.js');
const conversionFixture = require(path.join(process.cwd(), 'tests/integration/export/ads-configuration-export-fixture.cjs'));

const jsonBytes = (value) => new TextEncoder().encode(JSON.stringify(value));
const CUSTOMER = '1234567890';
const RUN_START = '2026-09-19T12:00:00.000Z';
const RECEIPT = '2026-09-19T12:00:00.500Z';
const ARTIFACT_CREATED = '2026-09-19T12:00:01.000Z';

const campaign = { resourceName: `customers/${CUSTOMER}/campaigns/1001`, id: '1001', name: 'Search', status: 'ENABLED', advertisingChannelType: 'SEARCH' };
const searchTermsRow = {
  searchTermView: { searchTerm: 'buy ficus' }, campaign: { id: '1001', name: 'Search', advertisingChannelType: 'SEARCH' },
  adGroup: { id: '201', name: 'Ficus' },
  segments: { keyword: null, searchTermMatchType: 'BROAD', searchTermTargetingStatus: 'NONE', date: '2026-09-16' },
  metrics: { impressions: '10', clicks: '2', costMicros: '1500000', conversions: '0', conversionsValue: null },
};
const campaignPerformanceRow = {
  customer: { currencyCode: 'TRY', timeZone: 'Europe/Istanbul' },
  campaign: { id: '1001', name: 'Search', status: 'ENABLED', primaryStatus: 'ELIGIBLE', advertisingChannelType: 'SEARCH', biddingStrategyType: 'MAXIMIZE_CONVERSIONS' },
  campaignBudget: { id: '501', amountMicros: '0', period: 'DAILY', explicitlyShared: false },
  segments: { date: '2026-09-16' }, metrics: { impressions: '10', costMicros: '1500000' },
};
const actionContext = createGoogleAdsReportingJobContext({
  source_id: 'google-ads-search-reporting', dataset_type: 'ACTION_CONVERSIONS_CAMPAIGN', customer_id: CUSTOMER, requested_date_start: '2026-09-01', requested_date_end: '2026-09-07',
  dataset_schema_version: 4, action_resources: [`customers/${CUSTOMER}/conversionActions/9001`], date_basis: 'INTERACTION_DATE',
  window_id: 'W7', time_zone: 'Europe/Istanbul',
});
const actionRow = {
  customer: { id: CUSTOMER, currencyCode: 'TRY', timeZone: 'Europe/Istanbul' },
  campaign: { id: '1001', advertisingChannelType: 'SEARCH' },
  segments: { date: '2026-09-02', conversionAction: `customers/${CUSTOMER}/conversionActions/9001`, conversionActionName: 'Purchase', conversionActionCategory: 'PURCHASE' },
  metrics: { conversions: '3', conversionsValue: '120.5', allConversions: '4', allConversionsValue: '130' },
};
const goalRow = {
  campaignConversionGoal: { resourceName: `customers/${CUSTOMER}/campaignConversionGoals/1001~PURCHASE~WEBSITE`,
    campaign: campaign.resourceName, category: 'PURCHASE', origin: 'WEBSITE', biddable: true },
  campaign,
};

const configSource = 'google-ads-configuration';
const reportingSource = 'google-ads-search-reporting';
const fixtures = [
  { source_id: reportingSource, job_key: 'SEARCH_TERMS', dataset_type: 'SEARCH_TERMS', filename: 'search-terms.json',
    body: [{ results: [searchTermsRow] }],
    context: createGoogleAdsReportingJobContext({ source_id: reportingSource, dataset_type: 'SEARCH_TERMS', customer_id: CUSTOMER,
      requested_date_start: '2026-09-12', requested_date_end: '2026-09-18', dataset_schema_version: 2, period_time_zone: 'Europe/Istanbul' }) },
  { source_id: reportingSource, job_key: 'CAMPAIGN_PERFORMANCE', dataset_type: 'CAMPAIGN_PERFORMANCE', filename: 'campaign.json',
    body: [{ results: [campaignPerformanceRow] }],
    context: { source_id: reportingSource, dataset_type: 'CAMPAIGN_PERFORMANCE', resource_mode: 'campaign', campaign_type: 'SEARCH',
      customer_id: CUSTOMER, requested_date_start: '2026-09-12', requested_date_end: '2026-09-18', dataset_schema_version: 1 } },
  { source_id: reportingSource, job_key: googleAdsReportingJobKey(createGoogleAdsReportingJobContext(actionContext)),
    dataset_type: 'ACTION_CONVERSIONS_CAMPAIGN', filename: 'action-campaign.json', body: [{ results: [actionRow] }], context: actionContext },
  { source_id: configSource, job_key: 'CONVERSION_ACTIONS', dataset_type: 'CONVERSION_ACTIONS', filename: 'conversion-actions.json',
    body: [{ results: conversionFixture.rows.CONVERSION_ACTIONS }],
    context: { source_id: configSource, dataset_type: 'CONVERSION_ACTIONS', resource_mode: 'CONVERSION_ACTION', customer_id: CUSTOMER, dataset_schema_version: 1 } },
  { source_id: configSource, job_key: 'CAMPAIGN_CONVERSION_GOALS', dataset_type: 'CAMPAIGN_CONVERSION_GOALS', filename: 'campaign-goals.json',
    body: [{ results: [goalRow] }], context: { source_id: configSource, dataset_type: 'CAMPAIGN_CONVERSION_GOALS', resource_mode: 'CAMPAIGN_CONVERSION_GOAL', customer_id: CUSTOMER, dataset_schema_version: 1 } },
];

async function main() {
  const dataRoot = path.join(workRoot, 'data');
  const runsDir = path.join(dataRoot, 'runs');
  const directories = { app_data_root: workRoot, config: path.join(workRoot, 'config'), data: dataRoot, runs: runsDir,
    database: path.join(dataRoot, 'database'), browser_profiles: path.join(dataRoot, 'browser-profiles'),
    logs: path.join(dataRoot, 'logs'), public_downloads: path.join(workRoot, 'downloads') };
  const storage = new StorageManager(directories);
  const run = { run_id: 'rr_20260919T120000000Z_e2e0f1', workspace_id: 'ws_e2e', run_status: 'COMPLETED',
    created_at: RUN_START, updated_at: ARTIFACT_CREATED, selected_sources: [reportingSource, configSource],
    collection_status: 'COMPLETE' };

  const jobs = []; const artifacts = new Map(); const attempts = new Map(); const validations = new Map();
  for (const [index, fixture] of fixtures.entries()) {
    const bytes = fixture.source_id === configSource
      ? jsonBytes(fixture.body)
      : jsonBytes(fixture.body);
    const persisted = await storage.persistRawArtifact({ run_id: run.run_id, source_id: fixture.source_id, attempt_number: 1,
      preferred_filename: fixture.filename, media_type: 'application/json', bytes });
    const n = index + 1;
    const job = { job_id: `job_${n}`, run_id: run.run_id, source_id: fixture.source_id, job_key: fixture.job_key, query_group_id: null,
      source_context: fixture.context, job_order: n, execution_status: 'COMPLETED', validation_status: 'VALID', attempt_count: 1,
      accepted_artifact_id: `artifact_${n}`, created_at: RUN_START, started_at: RUN_START, completed_at: ARTIFACT_CREATED };
    jobs.push(job);
    const artifact = { artifact_id: `artifact_${n}`, run_id: run.run_id, job_id: job.job_id, attempt_number: 1, source_id: fixture.source_id,
      artifact_kind: 'RAW_SOURCE_FILE', artifact_state: 'ACCEPTED', filename: persisted.filename, relative_path: persisted.relative_path,
      media_type: persisted.media_type, byte_size: persisted.byte_size, sha256: persisted.sha256, created_at: ARTIFACT_CREATED };
    artifacts.set(artifact.artifact_id, artifact);
    attempts.set(job.job_id, [{ attempt_id: `attempt_${n}`, job_id: job.job_id, attempt_number: 1, execution_status: 'COMPLETED',
      candidate_artifact_id: artifact.artifact_id, validation_id: `validation_${n}`, error_code: null, started_at: RUN_START, completed_at: ARTIFACT_CREATED }]);
    validations.set(`validation_${n}`, { validation_id: `validation_${n}`, run_id: run.run_id, job_id: job.job_id, artifact_id: artifact.artifact_id,
      validation_status: 'VALID', checks_failed: 0, checks_passed: 1 });
    // Reporting jobs are new acquisitions with a collector-observed receipt; configuration has none recorded (proxy).
    if (fixture.source_id === reportingSource) {
      await storage.persistMetadataJson({ run_id: run.run_id, source_id: fixture.source_id, attempt_number: 1, document_key: fixture.job_key,
        document: { schema_version: 2, run_id: run.run_id, job_id: job.job_id, source_id: fixture.source_id, attempt_number: 1,
          attempt_id: `attempt_${n}`, job_key: fixture.job_key, raw_artifact_id: artifact.artifact_id, raw_relative_path: persisted.relative_path,
          validation_status: 'VALID', source_context: fixture.context,
          acquisition_metadata: { query: 'synthetic', api_version: 'v25', http_status: 200,
            response_received_at: RECEIPT, response_received_at_origin: 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT' } } });
    }
  }

  const repository = {
    getRun: (id) => id === run.run_id ? run : null,
    listJobs: (id) => id === run.run_id ? jobs : [],
    listAttempts: (jobId) => attempts.get(jobId) ?? [],
    getArtifact: (id) => artifacts.get(id) ?? null,
    getValidationSummary: (id) => validations.get(id) ?? null,
  };
  const loader = new ProductionDataPackageLoader(repository, storage);
  const controller = new DesktopMultiSourceController({ repository, readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) },
    application_version: 'test', package_directory: runsDir, load_export: (id) => loader.loadRunExport(id) });
  const parent = path.join(fs.realpathSync(workRoot), 'delivery');
  fs.mkdirSync(parent, { recursive: true });
  const result = await controller.exportRun(run.run_id, 'ALL', async () => parent);
  const out = result.export_directory;
  const files = fs.readdirSync(out).sort();
  console.log('EXPORT_FILES', files.join(', '));
  console.log('EXPORT_DIR', out);
  // Parse the delivered CSVs (no embedded commas in these values) and assert native values, nulls, zeros and provenance.
  const csv = (name) => {
    const [header, ...lines] = fs.readFileSync(path.join(out, name), 'utf8').trim().split('\n');
    const keys = header.split(',');
    return lines.map((line) => Object.fromEntries(line.split(',').map((value, i) => [keys[i], value])));
  };
  const search = csv('google-ads-search-terms-period.csv');
  assert.equal(search.length, 1);
  assert.equal(search[0].search_term, 'buy ficus');
  assert.equal(search[0].campaign_id, '1001');
  assert.equal(search[0].performance_date, '2026-09-16');
  assert.equal(search[0].cost_micros, '1500000');
  assert.equal(search[0].conversions, '0', 'Native true zero stays zero');
  assert.equal(search[0].conversions_value, '', 'Absent native value stays null, not zero');
  assert.equal(search[0].acquired_at, RECEIPT);
  assert.equal(search[0].acquisition_timestamp_origin, 'PROVIDER_RESPONSE_RECEIPT');
  assert.equal(search[0].artifact_created_at, ARTIFACT_CREATED);
  assert.equal(search[0].time_zone, 'Europe/Istanbul');

  const action = csv('google-ads-action-performance.csv');
  assert.equal(action.length, 1);
  assert.equal(action[0].conversion_action, `customers/${CUSTOMER}/conversionActions/9001`);
  assert.equal(action[0].conversion_action_name, 'Purchase');
  assert.equal(action[0].conversion_action_category, 'PURCHASE');
  assert.equal(action[0].conversions, '3');
  assert.equal(action[0].conversions_value, '120.5');
  assert.equal(action[0].all_conversions, '4');
  assert.equal(action[0].campaign_id, '1001');
  assert.equal(action[0].date_basis, 'INTERACTION_DATE');
  assert.equal(action[0].window_id, 'W7');
  assert.equal(action[0].acquisition_timestamp_origin, 'PROVIDER_RESPONSE_RECEIPT');

  const conversionActions = csv('google-ads-conversion-actions.csv');
  assert.equal(conversionActions.length, 1);
  assert.equal(conversionActions[0].conversion_action_resource_name, action[0].conversion_action, 'Performance joins configuration by the native resource name');
  assert.equal(conversionActions[0].conversion_action_id, '9001');
  assert.equal(conversionActions[0].conversion_action_category, 'PURCHASE');
  assert.equal(conversionActions[0].default_value, '0');
  assert.equal(conversionActions[0].attribution_model, 'GOOGLE_ADS_LAST_CLICK');
  assert.equal(conversionActions[0].acquisition_timestamp_origin, 'ARTIFACT_CREATED_AT_PROXY_NO_PROVIDER_RECEIPT');
  assert.equal(conversionActions[0].snapshot_acquired_at, ARTIFACT_CREATED);

  // Goal associations stay in their own native dataset (no artificial CSV join); the campaign ID links them to performance.
  const goalFile = files.find((file) => file.includes('campaign_conversion_goals') && file.endsWith('.json'));
  const goals = JSON.parse(fs.readFileSync(path.join(out, goalFile), 'utf8'));
  assert.equal(goals.length, 1);
  assert.equal(goals[0].resource_name, goalRow.campaignConversionGoal.resourceName);
  assert.equal(goals[0].campaign_resource_name, campaign.resourceName);
  assert.equal(goals[0].campaign_id, '1001');
  assert.equal(goals[0].category, 'PURCHASE');
  assert.equal(goals[0].origin, 'WEBSITE');
  assert.equal(goals[0].campaign_id, action[0].campaign_id, 'Goal and performance share the native campaign identity');

  // Raw evidence keeps both timestamps distinct for the same delivery.
  const raw = JSON.parse(fs.readFileSync(path.join(out, 'RAW_EVIDENCE.json'), 'utf8'));
  const performanceRaw = raw.files.find((file) => file.dataset_type === 'CAMPAIGN_PERFORMANCE');
  assert.equal(performanceRaw.acquired_at, RECEIPT);
  const configRaw = raw.files.find((file) => file.dataset_type === 'CONVERSION_ACTIONS');
  assert.equal(configRaw.acquired_at, ARTIFACT_CREATED);

  // A new acquisition records the provider-response receipt through the real request function (not the fixture sidecar).
  const acquired = await requestGoogleAdsSearchReportingRaw({ customer_id: CUSTOMER, query: 'SELECT campaign.id FROM campaign' },
    async () => ({ status: 200, body: [{ results: [] }], raw_body: new TextEncoder().encode('[{"results":[]}]') }));
  assert.equal(acquired.acquisition_metadata.response_received_at_origin, 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT');
  assert.ok(Number.isFinite(Date.parse(acquired.acquisition_metadata.response_received_at)), 'Receipt must be an ISO timestamp');
  assert.notEqual(acquired.acquisition_metadata.response_received_at, ARTIFACT_CREATED, 'Receipt is independent of artifact creation time');

  const xlsx = fs.readFileSync(path.join(out, files.find((file) => file.endsWith('.xlsx'))));
  assert.equal(xlsx.subarray(0, 2).toString('latin1'), 'PK', 'Workbook is a zip package');
  assert.equal(normalizeGoogleAdsConfigurationArtifact('CAMPAIGN_CONVERSION_GOALS', [{ results: [goalRow] }])[0].resource_name, goalRow.campaignConversionGoal.resourceName);
  console.log('PASS google-ads run delivery e2e: Search Terms, action performance, configuration, goals, provenance and CSV/XLSX verified');
}

main().catch((error) => { console.error(error); process.exit(1); });
