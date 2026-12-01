const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Disposable provider fixtures only; concrete sources and Core retain their normal lifecycle.
module.exports = async function fixture(buildRoot, root) {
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
  const { GoogleAdsChangeHistorySource } = load('main/sources/google-ads/google-ads-change-history-source.js');
  const { GoogleAdsChangeHistoryValidator } = load('main/sources/google-ads/google-ads-change-history-validator.js');
  const { CurrentOrdersCsvSource } = load('main/sources/orders/current-orders-csv-source.js');
  const { CurrentOrdersCsvValidator } = load('main/sources/orders/current-orders-csv-validator.js');
  const { createCurrentOrdersContext } = load('main/sources/orders/current-orders-csv-request.js');
  const { createGoogleAdsConfigurationJobContext } = load('main/sources/google-ads/configuration-request.js');
  const { createFetchApiRequester } = load('main/sources/google-api/api-helpers.js');
  const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');
  const { ProductionDataPackageLoader } = load('main/export/production-data-package-loader.js');
  const customer = '1234567890';
  const native = new Map([
    ['CUSTOMER_CONVERSION_GOALS', Buffer.from(' [ { "results": [{ "customerConversionGoal": { "resourceName": "customers/1234567890/customerConversionGoals/PURCHASE~WEBSITE", "category": "PURCHASE", "origin": "WEBSITE" } }] } ]\r\n')],
    ['CAMPAIGN_CONVERSION_GOALS', Buffer.from('[ { "results": [{ "campaign": { "id": "1", "name": "Synthetic", "status": "ENABLED" }, "campaignConversionGoal": { "resourceName": "customers/1234567890/campaignConversionGoals/1~PURCHASE~WEBSITE", "campaign": "customers/1234567890/campaigns/1", "category": "PURCHASE", "origin": "WEBSITE", "biddable": null } }] } ]\n')],
    ['CHANGE_HISTORY', Buffer.from(' { "error": { "code": 400, "status": "INVALID_ARGUMENT", "message": "Synthetic provider failure retained exactly" } }\r\n')],
    ['current-orders-csv', Buffer.from('\ufefforder;amount\r\nsynthetic-1;001,90\r\nsynthetic-1;001,90\r\n')],
  ]);
  const directories = Object.fromEntries(['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads'].map(key => [key, path.join(root, key)]));
  directories.app_data_root = root; directories.runs = path.join(root, 'data/runs');
  Object.values(directories).forEach(p => fs.mkdirSync(p, { recursive: true }));
  assert.equal(initializeDatabase(directories).status, 'READY');
  const repository = new StateRepository(getDatabasePath(directories));
  const storage = new StorageManager(directories);
  const workspace = repository.createWorkspace({ workspace_name: 'Three fixes — synthetic acceptance' });
  const inputFile = path.join(root, 'synthetic-orders.csv'); fs.writeFileSync(inputFile, native.get('current-orders-csv'));
  const now = new Date('2026-10-27T12:00:00Z');
  const change = { source_id: 'google-ads-change-history', dataset_type: 'CHANGE_HISTORY', customer_id: customer,
    requested_date_start: '2026-10-01', requested_date_end: '2026-10-26', time_zone: 'Europe/Istanbul',
    metadata_evidence: [{ customer_id: customer, time_zone: 'Europe/Istanbul', validation_status: 'VALID' }], dataset_schema_version: 1 };
  const plans = ['CUSTOMER_CONVERSION_GOALS', 'CAMPAIGN_CONVERSION_GOALS'].map(dataset_type => ({
    source_id: 'google-ads-configuration', job_key: dataset_type, query_group_id: null,
    source_context: createGoogleAdsConfigurationJobContext({ dataset_type, customer_id: customer }),
  }));
  plans.push({ source_id: 'current-orders-csv', job_key: 'current-orders-csv', query_group_id: null,
    source_context: createCurrentOrdersContext({ task_id: 'current-orders-csv-import', file_path: inputFile }) });
  plans.push({ source_id: 'google-ads-change-history', job_key: 'CHANGE_HISTORY', query_group_id: null, source_context: change });
  const created = repository.createRunFromJobPlans({ workspace_id: workspace.workspace_id, application_version: '1.0.0', configuration_snapshot: {}, job_plans: plans });
  const calls = [];
  const requester = createFetchApiRequester(async (url, options) => {
    assert.equal(url, `https://googleads.googleapis.com/v25/customers/${customer}/googleAds:searchStream`);
    const query = JSON.parse(options.body).query;
    const key = query.includes('FROM customer_conversion_goal') ? 'CUSTOMER_CONVERSION_GOALS'
      : query.includes('FROM campaign_conversion_goal') ? 'CAMPAIGN_CONVERSION_GOALS'
        : query.includes('FROM change_event') ? 'CHANGE_HISTORY' : null;
    assert.ok(key, 'Unexpected request must never reach a live provider');
    calls.push({ key, query });
    return new Response(native.get(key), { status: key === 'CHANGE_HISTORY' ? 400 : 200,
      headers: { 'content-type': 'application/json', 'request-id': 'synthetic-three-fixes-request' } });
  });
  const sources = new SourceRegistry(), validators = new CollectionValidatorRegistry();
  sources.register(new GoogleAdsConfigurationSource(customer, requester));
  sources.register(new GoogleAdsChangeHistorySource(customer, requester, () => now));
  sources.register(new CurrentOrdersCsvSource(repository, storage));
  validators.register('google-ads-configuration', new GoogleAdsConfigurationValidator());
  validators.register('google-ads-change-history', new GoogleAdsChangeHistoryValidator());
  validators.register('current-orders-csv', new CurrentOrdersCsvValidator());
  const loader = new ProductionDataPackageLoader(repository, storage);
  const controller = new DesktopMultiSourceController({ repository, application_version: '1.0.0',
    readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) }, package_directory: directories.runs,
    load_export: id => loader.loadRunExport(id) });
  await new CollectionOrchestrator(repository, storage, sources, validators, new RunManager(repository)).runUntilBlocked(created.run.run_id);
  await controller.cancelRun(created.run.run_id);
  const jobs = repository.listJobs(created.run.run_id);
  assert.equal(calls.length, 3, 'No retries or unrelated providers');
  const evidence = await Promise.all(jobs.map(async job => {
    const attempt = repository.listAttempts(job.job_id)[0];
    const artifact = repository.getArtifact(attempt.candidate_artifact_id);
    const validation = repository.getValidationSummary(attempt.validation_id);
    assert.ok(artifact, `${job.job_key} must retain a native Artifact`);
    const bytes = fs.readFileSync(storage.resolveRunRelativePath(job.run_id, artifact.relative_path));
    assert.deepEqual(bytes, native.get(job.job_key));
    assert.equal(artifact.sha256, sha(bytes));
    assert.equal(artifact.job_id, job.job_id); assert.equal(validation.artifact_id, artifact.artifact_id);
    if (job.job_key === 'CHANGE_HISTORY') {
      assert.equal(job.execution_status, 'FAILED'); assert.equal(job.accepted_artifact_id, null);
      assert.equal(artifact.artifact_state, 'REJECTED'); assert.equal(validation.validation_status, 'ERROR_NOT_DATA');
    } else {
      assert.equal(job.execution_status, 'COMPLETED'); assert.equal(validation.validation_status, 'VALID');
      if (job.source_id === 'google-ads-configuration') assert.equal((await loader.loadAcceptedJobDataset(job.run_id, job.job_id)).rows[0].biddable, null);
    }
    return { job, attempt, artifact, validation, bytes };
  }));
  return { root, directories, repository, storage, workspace, run: repository.getRun(created.run.run_id), jobs,
    evidence, native, controller, loader, calls, close: () => repository.close() };
};

if (require.main === module) {
  const [build, root] = process.argv.slice(2);
  module.exports(build, root).then(async f => {
    try {
      const rejectedBefore = structuredClone(f.evidence.find(e => e.job.job_key === 'CHANGE_HISTORY'));
      for (const mode of ['ALL', 'SUCCESSFUL_ONLY']) {
        const result = await f.controller.exportRun(f.run.run_id, mode);
        assert.equal(result.raw_file_count, 3); assert.equal(result.normalized_file_count, 2);
        assert.equal(result.collection_status, 'INCOMPLETE');
        const raw = JSON.parse(fs.readFileSync(path.join(result.export_directory, 'RAW_EVIDENCE.json')));
        assert.equal(raw.files.length, 3); assert.equal(raw.jobs.length, 4);
        assert.ok(raw.files.every(entry => entry.source_id !== 'google-ads-change-history'));
        for (const entry of raw.files) assert.deepEqual(fs.readFileSync(path.join(result.export_directory, entry.relative_path)), f.native.get(entry.job_key));
      }
      assert.deepEqual(f.repository.listAttempts(rejectedBefore.job.job_id)[0], rejectedBefore.attempt);
      assert.deepEqual(f.repository.getArtifact(rejectedBefore.artifact.artifact_id), rejectedBefore.artifact);
      console.log('PASS THREE-FIXES-INTEGRATION: missing/null goals, rejected native HTTP 400 and exact raw Run exports coexist in one persisted multi-source Run.');
    } finally { f.close(); }
  }).catch(error => { console.error(error); process.exitCode = 1; });
}
