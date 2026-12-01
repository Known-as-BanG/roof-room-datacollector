// Disposable synthetic Google Ads P0 evidence through the real Core lifecycle and real SQLite.
// Provider-shaped responses are injected; no request reaches a live provider.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

const CUSTOMER = '1234567890';
const PERIODS = [
  { start: '2026-08-24', end: '2026-09-23', date: '2026-09-01' },
  { start: '2026-09-24', end: '2026-09-30', date: '2026-09-26' },
  { start: '2026-10-29', end: '2026-11-09', date: '2026-11-03' },
];
const ACTION_WINDOW = { start: '2026-11-03', end: '2026-11-09', date: '2026-11-05' };

const searchTermRows = date => [{ results: [{
  searchTermView: { searchTerm: `buy ficus ${date}` },
  campaign: { id: '1001', name: 'Search', advertisingChannelType: 'SEARCH' },
  adGroup: { id: '201', name: 'Ficus' },
  segments: { keyword: null, searchTermMatchType: 'BROAD', searchTermTargetingStatus: 'NONE', date },
  metrics: { impressions: '10', clicks: '2', costMicros: '1500000', conversions: '0', conversionsValue: null },
}] }];
const actionRows = [{ results: [{
  customer: { id: CUSTOMER, currencyCode: 'TRY', timeZone: 'Europe/Istanbul' },
  campaign: { id: '1001', advertisingChannelType: 'SEARCH' },
  segments: { date: ACTION_WINDOW.date, conversionAction: `customers/${CUSTOMER}/conversionActions/9001`, conversionActionName: 'Purchase', conversionActionCategory: 'PURCHASE' },
  metrics: { conversions: '3', conversionsValue: '120.5', allConversions: '4', allConversionsValue: '130' },
}] }];
const actionRowsFor = date => [{ results: [{
  customer: { id: CUSTOMER, currencyCode: 'TRY', timeZone: 'Europe/Istanbul' },
  campaign: { id: '1001', advertisingChannelType: 'SEARCH' },
  segments: { date, conversionAction: `customers/${CUSTOMER}/conversionActions/9001`, conversionActionName: 'Purchase', conversionActionCategory: 'PURCHASE' },
  metrics: { conversions: '3', conversionsValue: '120.5', allConversions: '4', allConversionsValue: '130' },
}] }];
const goalRows = [{ results: [{
  campaignConversionGoal: { resourceName: `customers/${CUSTOMER}/campaignConversionGoals/1001~PURCHASE~WEBSITE`,
    campaign: `customers/${CUSTOMER}/campaigns/1001`, category: 'PURCHASE', origin: 'WEBSITE', biddable: true },
  campaign: { resourceName: `customers/${CUSTOMER}/campaigns/1001`, id: '1001', name: 'Search', status: 'ENABLED', advertisingChannelType: 'SEARCH' },
}] }];

module.exports = async function fixture(buildRoot, root, { plans: runSpecs }) {
  fs.mkdirSync(root, { recursive: true });
  root = fs.realpathSync(root);
  const load = name => require(path.join(buildRoot, name));
  const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
  const { StateRepository } = load('main/storage/state-repository.js');
  const { StorageManager } = load('main/storage/storage-manager.js');
  const { SourceRegistry } = load('main/core/source-registry.js');
  const { CollectionValidatorRegistry } = load('main/core/collection-validator-registry.js');
  const { CollectionOrchestrator } = load('main/core/collection-orchestrator.js');
  const { RunManager } = load('main/core/run-manager.js');
  const { GoogleAdsConfigurationSource } = load('main/sources/google-ads/configuration-source.js');
  const { GoogleAdsConfigurationValidator } = load('main/sources/google-ads/configuration-validator.js');
  const { GoogleAdsSearchReportingSource } = load('main/sources/google-ads/search-reporting-source.js');
  const { GoogleAdsSearchReportingValidator } = load('main/sources/google-ads/search-reporting-validator.js');
  const { createGoogleAdsConfigurationJobContext } = load('main/sources/google-ads/configuration-request.js');
  const { createGoogleAdsReportingJobContext, googleAdsReportingJobKey } = load('main/sources/google-ads/search-reporting-request.js');
  const { createFetchApiRequester } = load('main/sources/google-api/api-helpers.js');
  const { ProductionDataPackageLoader } = load('main/export/production-data-package-loader.js');
  const conversionFixture = require(path.join(__dirname, '../export/ads-configuration-export-fixture.cjs'));
  const configRows = { CONVERSION_ACTIONS: [{ results: conversionFixture.rows.CONVERSION_ACTIONS }], CAMPAIGN_CONVERSION_GOALS: goalRows };

  const directories = Object.fromEntries(['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads'].map(key => [key, path.join(root, key)]));
  directories.app_data_root = root; directories.runs = path.join(root, 'data/runs');
  Object.values(directories).forEach(p => fs.mkdirSync(p, { recursive: true }));
  assert.equal(initializeDatabase(directories).status, 'READY');
  const repository = new StateRepository(getDatabasePath(directories));
  const storage = new StorageManager(directories);
  const workspace = repository.createWorkspace({ workspace_name: 'P0 Google Ads packaged delivery — synthetic' });
  // Connection metadata only: no credential is stored, so readiness must stay non-READY (no secret, no provider call).
  repository.upsertSourceConnection({ workspace_id: workspace.workspace_id, source_id: 'google-ads-search-reporting', credential_ref: null, safe_metadata: { customer_id: CUSTOMER } });

  const calls = [];
  const bodyFor = query => {
    const period = PERIODS.find(p => query.includes(`'${p.start}' AND '${p.end}'`));
    if (query.includes('FROM search_term_view') && period) return searchTermRows(period.date);
    if (query.includes('FROM search_term_view')) throw new Error(`Unmatched Search Terms period: ${query}`);
    if (query.includes('FROM conversion_action')) return configRows.CONVERSION_ACTIONS;
    if (query.includes('FROM campaign_conversion_goal')) return configRows.CAMPAIGN_CONVERSION_GOALS;
    const action = [...PERIODS, ACTION_WINDOW].find(p => query.includes(`'${p.start}' AND '${p.end}'`));
    if (action && query.includes('conversion_action')) return actionRowsFor(action.date);
    throw new Error(`Unexpected synthetic request must never reach a live provider: ${query.slice(0, 160)}`);
  };
  const requester = createFetchApiRequester(async (url, options) => {
    assert.equal(url, `https://googleads.googleapis.com/v25/customers/${CUSTOMER}/googleAds:searchStream`);
    const { query } = JSON.parse(options.body);
    calls.push(query);
    return new Response(JSON.stringify(bodyFor(query)), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'synthetic-p0-request' } });
  });
  const sources = new SourceRegistry(), validators = new CollectionValidatorRegistry();
  sources.register(new GoogleAdsConfigurationSource(CUSTOMER, requester));
  sources.register(new GoogleAdsSearchReportingSource(CUSTOMER, requester));
  validators.register('google-ads-configuration', new GoogleAdsConfigurationValidator());
  validators.register('google-ads-search-reporting', new GoogleAdsSearchReportingValidator());

  const ctx = input => createGoogleAdsReportingJobContext({ customer_id: CUSTOMER, ...input });
  const planFor = {
    SEARCH_TERMS: (period) => {
      const context = ctx({ dataset_type: 'SEARCH_TERMS', requested_date_start: period.start, requested_date_end: period.end,
        dataset_schema_version: 2, period_time_zone: 'Europe/Istanbul' });
      return { source_id: 'google-ads-search-reporting', job_key: 'SEARCH_TERMS', query_group_id: null, source_context: context };
    },
    CONFIG: (dataset_type) => ({ source_id: 'google-ads-configuration', job_key: dataset_type, query_group_id: null,
      source_context: createGoogleAdsConfigurationJobContext({ dataset_type, customer_id: CUSTOMER }) }),
    EXPLICIT_ACTION: (period) => {
      const context = ctx({ dataset_type: 'ACTION_CONVERSIONS_CAMPAIGN', requested_date_start: period.start, requested_date_end: period.end,
        dataset_schema_version: 4, action_resources: [`customers/${CUSTOMER}/conversionActions/9001`], date_basis: 'INTERACTION_DATE',
        window_id: 'EXPLICIT', time_zone: 'Europe/Istanbul' });
      return { source_id: 'google-ads-search-reporting', job_key: googleAdsReportingJobKey(context), query_group_id: null, source_context: context };
    },
    ACTION: () => {
      const context = ctx({ dataset_type: 'ACTION_CONVERSIONS_CAMPAIGN', requested_date_start: ACTION_WINDOW.start, requested_date_end: ACTION_WINDOW.end,
        dataset_schema_version: 4, action_resources: [`customers/${CUSTOMER}/conversionActions/9001`], date_basis: 'INTERACTION_DATE',
        window_id: 'W7', time_zone: 'Europe/Istanbul' });
      return { source_id: 'google-ads-search-reporting', job_key: googleAdsReportingJobKey(context), query_group_id: null, source_context: context };
    },
  };

  const runs = [];
  const now = () => new Date();
  for (const spec of runSpecs) {
    const jobPlans = spec.map(([kind, arg]) => planFor[kind](arg));
    const created = repository.createRunFromJobPlans({ workspace_id: workspace.workspace_id, application_version: '1.0.0', configuration_snapshot: {}, job_plans: jobPlans });
    await new CollectionOrchestrator(repository, storage, sources, validators, new RunManager(repository)).runUntilBlocked(created.run.run_id);
    const jobs = repository.listJobs(created.run.run_id);
    const evidence = jobs.map(job => {
      const attempt = repository.listAttempts(job.job_id)[0];
      const artifact = repository.getArtifact(attempt.candidate_artifact_id);
      const validation = repository.getValidationSummary(attempt.validation_id);
      const bytes = fs.readFileSync(storage.resolveRunRelativePath(job.run_id, artifact.relative_path));
      assert.equal(artifact.sha256, sha(bytes));
      return { job, attempt, artifact, validation, bytes };
    });
    runs.push({ run_id: created.run.run_id, jobs, evidence, plan: spec });
  }
  void now;
  const loader = new ProductionDataPackageLoader(repository, storage);
  return { root, directories, repository, storage, workspace, runs, calls, loader, close: () => repository.close() };
};
