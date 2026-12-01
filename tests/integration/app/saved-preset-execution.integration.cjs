// Saved Preset → Review → Start → real Core execution with a stubbed Google Ads transport.
// No network: the requester asserts the exact endpoint and returns synthetic native bytes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const [build, root] = process.argv.slice(2);
const load = (name) => require(path.join(build, name));

(async () => {
  fs.mkdirSync(root, { recursive: true });
  const realRoot = fs.realpathSync(root);
  const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
  const { StateRepository } = load('main/storage/state-repository.js');
  const { StorageManager } = load('main/storage/storage-manager.js');
  const { SourceRegistry } = load('main/core/source-registry.js');
  const { CollectionValidatorRegistry } = load('main/core/collection-validator-registry.js');
  const { CollectionOrchestrator } = load('main/core/collection-orchestrator.js');
  const { RunManager } = load('main/core/run-manager.js');
  const { GoogleAdsConfigurationSource } = load('main/sources/google-ads/configuration-source.js');
  const { GoogleAdsConfigurationValidator } = load('main/sources/google-ads/configuration-validator.js');
  const { createFetchApiRequester } = load('main/sources/google-api/api-helpers.js');
  const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');
  const { DesktopExecutionService } = load('main/app/desktop-execution-service.js');
  const { ProductionDataPackageLoader } = load('main/export/production-data-package-loader.js');
  const { summarizeRunMonitoring } = load('shared/run-monitoring.js');
  const { CurrentOrdersCsvSource } = load('main/sources/orders/current-orders-csv-source.js');
  const { CurrentOrdersCsvValidator } = load('main/sources/orders/current-orders-csv-validator.js');

  const customer = '1234567890';
  const datasets = ['CUSTOMER_CONVERSION_GOALS', 'CAMPAIGN_CONVERSION_GOALS'];
  const native = new Map([
    ['CUSTOMER_CONVERSION_GOALS', Buffer.from(' [ { "results": [{ "customerConversionGoal": { "resourceName": "customers/1234567890/customerConversionGoals/PURCHASE~WEBSITE", "category": "PURCHASE", "origin": "WEBSITE" } }] } ]\r\n')],
    ['CAMPAIGN_CONVERSION_GOALS', Buffer.from('[ { "results": [{ "campaign": { "id": "1", "name": "Synthetic", "status": "ENABLED" }, "campaignConversionGoal": { "resourceName": "customers/1234567890/campaignConversionGoals/1~PURCHASE~WEBSITE", "campaign": "customers/1234567890/campaigns/1", "category": "PURCHASE", "origin": "WEBSITE" } }] } ]\r\n')],
  ]);
  const directories = Object.fromEntries(['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads'].map((key) => [key, path.join(realRoot, key)]));
  directories.app_data_root = realRoot; directories.runs = path.join(realRoot, 'data/runs');
  Object.values(directories).forEach((p) => fs.mkdirSync(p, { recursive: true }));
  assert.equal(initializeDatabase(directories).status, 'READY');
  const repository = new StateRepository(getDatabasePath(directories));
  const storage = new StorageManager(directories);
  try {
    const workspace = repository.createWorkspace({ workspace_name: 'Synthetic saved preset execution' });
    repository.upsertSourceConnection({ workspace_id: workspace.workspace_id, source_id: 'google-ads-configuration', credential_ref: 'synthetic',
      safe_metadata: { customer_id: customer } });
    const preset = repository.createSavedCollectionPreset({ workspace_id: workspace.workspace_id, preset_name: 'Synthetic configuration preset',
      reusable_configuration: { sources: { 'google-ads-configuration': { included: true, task_id: 'google-ads-configuration', customer_id: customer, datasets } } } });
    const presetBefore = structuredClone(repository.getSavedCollectionPreset(workspace.workspace_id, preset.preset_id));

    const calls = [];
    const requester = createFetchApiRequester(async (url, options) => {
      assert.equal(url, `https://googleads.googleapis.com/v25/customers/${customer}/googleAds:searchStream`);
      const query = JSON.parse(options.body).query;
      const key = query.includes('FROM customer_conversion_goal') ? 'CUSTOMER_CONVERSION_GOALS'
        : query.includes('FROM campaign_conversion_goal') ? 'CAMPAIGN_CONVERSION_GOALS' : null;
      assert.ok(key, 'Unexpected request must never reach a live provider');
      calls.push(key);
      return new Response(native.get(key), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'synthetic-preset-request' } });
    });
    const sources = new SourceRegistry(); const validators = new CollectionValidatorRegistry();
    sources.register(new GoogleAdsConfigurationSource(customer, requester));
    validators.register('google-ads-configuration', new GoogleAdsConfigurationValidator());
    sources.register(new CurrentOrdersCsvSource(repository, storage));
    validators.register('current-orders-csv', new CurrentOrdersCsvValidator());
    const orchestrator = new CollectionOrchestrator(repository, storage, sources, validators, new RunManager(repository));
    const executions = new DesktopExecutionService(orchestrator);
    const loader = new ProductionDataPackageLoader(repository, storage);
    const controller = new DesktopMultiSourceController({ repository, application_version: '1.0.0',
      readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) }, package_directory: directories.runs,
      load_export: (id) => loader.loadRunExport(id) });

    // 1. Review from the persisted preset, then Start reserves the Jobs.
    const draft = await controller.createDraft({ workspace_id: workspace.workspace_id, origin: { kind: 'SAVED_PRESET', preset_id: preset.preset_id } });
    const review = await controller.reviewDraft(draft);
    assert.equal(review.can_start, true, JSON.stringify(review.planning_blocking_reasons ?? review.blocking_sources));
    assert.equal(review.job_count, 2);
    const started = await controller.startDraft(review.reviewed_draft);
    assert.ok(!('review_required' in started));
    const runId = started.run.run_id;
    assert.equal(repository.listJobs(runId).length, 2, 'configured Jobs reserved at Start');
    assert.equal(calls.length, 0, 'Start alone performs no provider call');

    // 2. Actual application execution lifecycle (DesktopExecutionService → orchestrator → source → validator → artifact).
    await executions.execute(runId);
    const run = repository.getRun(runId);
    const jobs = repository.listJobs(runId).sort((a, b) => a.job_order - b.job_order);
    assert.deepEqual(calls.sort(), [...datasets].sort(), 'exactly one stubbed provider call per configured dataset');
    assert.deepEqual(jobs.map((job) => job.source_context.dataset_type ?? job.job_key).sort(), [...datasets].sort(),
      'executed Jobs use exactly the persisted preset datasets');
    const evidence = [];
    for (const job of jobs) {
      const attempts = repository.listAttempts(job.job_id);
      assert.equal(attempts.length, 1, `${job.job_key} has one Attempt`);
      const attempt = attempts[0];
      const artifact = repository.getArtifact(attempt.candidate_artifact_id);
      const validation = repository.getValidationSummary(attempt.validation_id);
      const bytes = fs.readFileSync(storage.resolveRunRelativePath(job.run_id, artifact.relative_path));
      assert.deepEqual(bytes, native.get(job.job_key));
      assert.equal(artifact.sha256, sha(bytes));
      assert.equal(artifact.job_id, job.job_id);
      assert.equal(artifact.run_id, runId);
      assert.equal(validation.validation_status, 'VALID');
      assert.equal(validation.artifact_id, artifact.artifact_id);
      assert.equal(job.execution_status, 'COMPLETED');
      assert.equal(job.validation_status, 'VALID');
      assert.equal(job.accepted_artifact_id, artifact.artifact_id);
      evidence.push({ job_key: job.job_key, attempt: attempt.attempt_number, artifact: artifact.artifact_id });
    }
    assert.equal(run.run_status, 'COMPLETED', `run status ${run.run_status}`);

    // 3. Monitoring summary over the persisted Jobs matches the executed truth.
    const monitoring = summarizeRunMonitoring(jobs);
    assert.deepEqual({ c: monitoring.configured_jobs, e: monitoring.executed_jobs, ok: monitoring.completed_jobs, a: monitoring.artifact_count, v: monitoring.validation_counts },
      { c: 2, e: 2, ok: 2, a: 2, v: { VALID: 2 } });

    // 4. The preset is unchanged by execution; Run remains separate from the preset.
    assert.deepEqual(repository.getSavedCollectionPreset(workspace.workspace_id, preset.preset_id), presetBefore);
    assert.equal(repository.listRuns(workspace.workspace_id).length, 1);

    // 5. General Run export of the completed preset Run: raw and normalized evidence stay Run-scoped and byte-identical to Artifacts.
    const exported = await controller.exportRun(runId, 'ALL');
    assert.equal(exported.failed_count, 0);
    assert.ok(fs.existsSync(exported.export_directory), exported.export_directory);
    const rawFiles = fs.readdirSync(exported.export_directory, { recursive: true }).map(String).filter((file) => file.startsWith('raw/') && file.endsWith('.json'));
    assert.equal(rawFiles.length, jobs.length, 'exactly one raw evidence file per configured Job');
    for (const job of jobs) {
      const artifact = repository.getArtifact(repository.listAttempts(job.job_id)[0].candidate_artifact_id);
      const name = job.job_key.toLowerCase().replace(/_/gu, '-');
      const match = rawFiles.filter((file) => file.includes(name));
      assert.equal(match.length, 1, `raw evidence for ${job.job_key} exported exactly once`);
      const exportedBytes = fs.readFileSync(path.join(exported.export_directory, match[0]));
      assert.deepEqual(exportedBytes, native.get(job.job_key), 'exported raw bytes equal provider bytes');
      assert.equal(sha(exportedBytes), artifact.sha256);
    }

    // 0. Blocked presets cannot reach Start through any controller entry point (Home, editor and IPC all call these).
    const bareWs = repository.createWorkspace({ workspace_name: 'Blocked preset without connection' });
    const bare = repository.createSavedCollectionPreset({ workspace_id: bareWs.workspace_id, preset_name: 'Unconnected',
      reusable_configuration: { sources: { 'google-ads-configuration': { included: true, task_id: 'google-ads-configuration', customer_id: customer, datasets } } } });
    const bareReview = await controller.reviewDraft(await controller.createDraft({ workspace_id: bareWs.workspace_id, origin: { kind: 'SAVED_PRESET', preset_id: bare.preset_id } }));
    assert.equal(bareReview.can_start, false);
    assert.equal(bareReview.reviewed_draft, null);
    assert.match(bareReview.planning_blocking_reasons.join(' '), /Connect Google Ads configuration/);
    await assert.rejects(() => controller.startDraft({ workspace_id: bareWs.workspace_id, origin: { kind: 'SAVED_PRESET', preset_id: bare.preset_id }, source_cards: [], reusable_configuration: bare.reusable_configuration }), /Run cannot start/);
    assert.equal(repository.listRuns(bareWs.workspace_id).length, 0);

    const emptyPreset = repository.createSavedCollectionPreset({ workspace_id: workspace.workspace_id, preset_name: 'Empty datasets',
      reusable_configuration: { sources: { 'google-ads-configuration': { included: true, task_id: 'google-ads-configuration', customer_id: customer, datasets: [] } } } });
    const emptyReview = await controller.reviewDraft(await controller.createDraft({ workspace_id: workspace.workspace_id, origin: { kind: 'SAVED_PRESET', preset_id: emptyPreset.preset_id } }));
    assert.equal(emptyReview.can_start, false);
    assert.match(emptyReview.planning_blocking_reasons.join(' '), /Select at least one configuration dataset/);
    // A reviewed draft tampered to an incomplete configuration is refused by Start before any reservation.
    const forged = structuredClone(review.reviewed_draft);
    forged.reusable_configuration.sources['google-ads-configuration'].datasets = [];
    forged.resolved_configuration.sources['google-ads-configuration'].datasets = [];
    await assert.rejects(() => controller.startDraft(forged), /Run cannot start/);
    assert.equal(repository.listRuns(workspace.workspace_id).length, 1, 'blocked and forged Starts reserve nothing');

    // 6. File-based orders preset: the file is revalidated at Review, Start and execution; a changed or missing file never silently feeds an Artifact.
    const orderBytes = Buffer.from('\ufefforder;amount\r\nsynthetic-1;001,90\r\n');
    const changedBytes = Buffer.from('order;amount\r\nsynthetic-2;002,00\r\n');
    const ordersFile = path.join(realRoot, 'synthetic-orders.csv');
    const ordersPresetFor = (name) => {
      const ws = repository.createWorkspace({ workspace_name: name });
      const preset = repository.createSavedCollectionPreset({ workspace_id: ws.workspace_id, preset_name: name,
        reusable_configuration: { sources: { 'current-orders-csv': { included: true, task_id: 'current-orders-csv-import', file_path: ordersFile } } } });
      return { ws, preset };
    };
    const reviewOrders = async ({ ws, preset }) => controller.reviewDraft(await controller.createDraft({ workspace_id: ws.workspace_id, origin: { kind: 'SAVED_PRESET', preset_id: preset.preset_id } }));

    // 6a. Changed after Review: Start refuses before reservation.
    fs.writeFileSync(ordersFile, orderBytes);
    const a = ordersPresetFor('Orders changed after review');
    const reviewedA = await reviewOrders(a);
    assert.equal(reviewedA.can_start, true, JSON.stringify(reviewedA.planning_blocking_reasons));
    fs.writeFileSync(ordersFile, changedBytes);
    await assert.rejects(() => controller.startDraft(reviewedA.reviewed_draft), /changed after Review/);
    assert.equal(repository.listRuns(a.ws.workspace_id).length, 0, 'changed file reserves nothing');

    // 6b. Unchanged file: Review → Start → execution accepts exactly the reviewed bytes.
    fs.writeFileSync(ordersFile, orderBytes);
    const b = ordersPresetFor('Orders unchanged');
    const reviewedB = await reviewOrders(b);
    assert.equal(reviewedB.can_start, true);
    const startedB = await controller.startDraft(reviewedB.reviewed_draft);
    await executions.execute(startedB.run.run_id);
    const jobB = repository.listJobs(startedB.run.run_id)[0];
    const attemptB = repository.listAttempts(jobB.job_id)[0];
    const artifactB = repository.getArtifact(attemptB.candidate_artifact_id);
    assert.deepEqual(fs.readFileSync(storage.resolveRunRelativePath(jobB.run_id, artifactB.relative_path)), orderBytes);
    assert.equal(jobB.execution_status, 'COMPLETED');
    assert.equal(jobB.accepted_artifact_id, artifactB.artifact_id);

    // 6c. Missing file at Review: a named blocker, no Start.
    fs.rmSync(ordersFile);
    const c = ordersPresetFor('Orders missing');
    const reviewedC = await reviewOrders(c);
    assert.equal(reviewedC.can_start, false);
    assert.equal(reviewedC.reviewed_draft, null);
    assert.match(reviewedC.planning_blocking_reasons.join(' '), /current-orders-csv file unavailable/);

    // 6d. Changed between Start reservation and execution: the reserved Job fails with a named reason; no accepted Artifact.
    fs.writeFileSync(ordersFile, orderBytes);
    const d = ordersPresetFor('Orders changed before execution');
    const startedD = await controller.startDraft((await reviewOrders(d)).reviewed_draft);
    fs.writeFileSync(ordersFile, changedBytes);
    await executions.execute(startedD.run.run_id);
    const jobD = repository.listJobs(startedD.run.run_id)[0];
    assert.equal(jobD.execution_status, 'FAILED');
    assert.equal(jobD.accepted_artifact_id, null);
    assert.equal(repository.listAttempts(jobD.job_id)[0].error_code, 'FILE_CHANGED_AFTER_REVIEW');
    const ordersMonitoring = summarizeRunMonitoring(repository.listJobs(startedD.run.run_id));
    assert.deepEqual([ordersMonitoring.configured_jobs, ordersMonitoring.executed_jobs, ordersMonitoring.failed_jobs, ordersMonitoring.artifact_count], [1, 1, 1, 0]);
    fs.rmSync(ordersFile, { force: true });

    console.log('PASS saved preset execution: Review → Start reserved 2 configured Jobs → real Core executed exactly those datasets with one stubbed call each; Attempt/Artifact/validation provenance, raw export byte-equality, accepted artifacts, monitoring summary, file-import revalidation at Review/Start/execution and preset preservation verified; no live provider');
    console.log(JSON.stringify(evidence));
  } finally {
    repository.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
