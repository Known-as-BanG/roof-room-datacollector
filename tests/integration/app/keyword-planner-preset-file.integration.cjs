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
  const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');
  const { DesktopExecutionService } = load('main/app/desktop-execution-service.js');
  const { ProductionDataPackageLoader } = load('main/export/production-data-package-loader.js');

  const workspaceName = 'Keyword Planner CSV preset';
  const directories = Object.fromEntries(['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads'].map((key) => [key, path.join(realRoot, key)]));
  directories.app_data_root = realRoot; directories.runs = path.join(realRoot, 'data/runs');
  Object.values(directories).forEach((p) => fs.mkdirSync(p, { recursive: true }));
  assert.equal(initializeDatabase(directories).status, 'READY');
  const repository = new StateRepository(getDatabasePath(directories));
  const storage = new StorageManager(directories);
  try {
    const { KeywordPlannerManualCsvSource } = load('main/sources/google-ads/keyword-planner-csv-source.js');
    const { KeywordPlannerManualCsvValidator } = load('main/sources/google-ads/keyword-planner-csv-validator.js');
    const sources = new SourceRegistry(); const validators = new CollectionValidatorRegistry();
    sources.register(new KeywordPlannerManualCsvSource());
    validators.register('google-keyword-planner-csv', new KeywordPlannerManualCsvValidator());
    const orchestrator = new CollectionOrchestrator(repository, storage, sources, validators, new RunManager(repository));
    const executions = new DesktopExecutionService(orchestrator);
    const loader = new ProductionDataPackageLoader(repository, storage);
    const controller = new DesktopMultiSourceController({ repository, application_version: '1.0.0',
      readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) }, package_directory: directories.runs,
      load_export: (id) => loader.loadRunExport(id) });

    const utf16le = (text) => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
    // Valid Keyword Planner export bytes (same observed shape as the accepted manual-CSV contract test).
    const headers = [
      'Keyword',
      'Currency',
      'Segmentation',
      'Avg. monthly searches',
      'Three month change',
      'YoY change',
      'Competition',
      'Competition (indexed value)',
      'Top of page bid (low range)',
      'Top of page bid (high range)',
      'Ad impression share',
      'Organic average position',
      'Organic impression share',
      'In Account',
      'Searches: Aug 2025',
      'Searches: Sep 2025',
      'Searches: Oct 2025',
      'Searches: Nov 2025',
      'Searches: Dec 2025',
      'Searches: Jan 2026',
      'Searches: Feb 2026',
      'Searches: Mar 2026',
      'Searches: Apr 2026',
      'Searches: May 2026',
      'Searches: Jun 2026',
      'Searches: Jul 2026',
    ];

    const row = (cells) => Array.from({ length: headers.length }, (_, index) => cells[index] ?? '').join('\t');

    const observedShape = [
      'Keyword Stats 2026-09-08 at 16_21_37',
      '1 August 2025 - 31 July 2026',
      headers.join('\t'),
      row({ 2: 'All', 3: '220.0' }),
      row({ 2: 'Türkiye', 3: '220.0' }),
      row({
        0: 'sample plant',
        1: 'TRY',
        3: '100.0',
        4: '-17%',
        5: '26%',
        6: 'Orta',
        7: '62',
        8: '"5,16"',
        9: '"23,53"',
        13: 'Y',
        14: '10',
        15: '20',
        16: '30',
        17: '40',
        18: '50',
        19: '60',
        20: '70',
        21: '80',
        22: '90',
        23: '100',
        24: '110',
        25: '120',
      }),
      row({ 0: 'blank metrics plant', 1: 'TRY' }),
    ].join('\r\n');

    const original = Buffer.from(utf16le(observedShape));
    const changed = Buffer.from(utf16le(observedShape.replace('sample plant', 'changed plant')));
    const file = path.join(realRoot, 'keyword-planner.csv');
    const presetFor = (name, filePath) => {
      const ws = repository.createWorkspace({ workspace_name: name });
      const preset = repository.createSavedCollectionPreset({ workspace_id: ws.workspace_id, preset_name: name,
        reusable_configuration: { sources: { 'google-keyword-planner-csv': { included: true, task_id: 'keyword-planner-manual-csv-import', file_path: filePath } } } });
      return { ws, preset };
    };
    const reviewFor = async ({ ws, preset }) => controller.reviewDraft(await controller.createDraft({ workspace_id: ws.workspace_id, origin: { kind: 'SAVED_PRESET', preset_id: preset.preset_id } }));

    // a. Changed between Review and Start: refused before reservation.
    fs.writeFileSync(file, original);
    const a = presetFor('KWP changed after review', file);
    const reviewedA = await reviewFor(a);
    assert.equal(reviewedA.can_start, true, JSON.stringify(reviewedA.planning_blocking_reasons ?? reviewedA.blocking_sources));
    assert.equal(reviewedA.reviewed_draft.resolved_configuration.sources['google-keyword-planner-csv'].file_evidence.byte_size, original.byteLength);
    fs.writeFileSync(file, changed);
    await assert.rejects(() => controller.startDraft(reviewedA.reviewed_draft), /changed after Review/);
    assert.equal(repository.listRuns(a.ws.workspace_id).length, 0);

    // b. Missing at Review: a named blocker, no reviewed draft.
    fs.rmSync(file);
    const b = presetFor('KWP missing', file);
    const reviewedB = await reviewFor(b);
    assert.equal(reviewedB.can_start, false);
    assert.equal(reviewedB.reviewed_draft, null);
    assert.match(reviewedB.planning_blocking_reasons.join(' '), /google-keyword-planner-csv file unavailable/);

    // c. Unchanged: Start reserves one Job; execution reads exactly the reviewed bytes.
    fs.writeFileSync(file, original);
    const c = presetFor('KWP unchanged', file);
    const startedC = await controller.startDraft((await reviewFor(c)).reviewed_draft);
    await executions.execute(startedC.run.run_id);
    const jobC = repository.listJobs(startedC.run.run_id)[0];
    assert.notEqual(jobC.execution_status, 'FAILED', 'unchanged file is not refused');
    const attemptC = repository.listAttempts(jobC.job_id)[0];
    const artifactC = repository.getArtifact(attemptC.candidate_artifact_id);
    assert.deepEqual(fs.readFileSync(storage.resolveRunRelativePath(jobC.run_id, artifactC.relative_path)), original);

    // d. Changed between Start reservation and execution: the reserved Job fails with a named code and no accepted Artifact.
    fs.writeFileSync(file, original);
    const d = presetFor('KWP changed before execution', file);
    const startedD = await controller.startDraft((await reviewFor(d)).reviewed_draft);
    fs.writeFileSync(file, changed);
    await executions.execute(startedD.run.run_id);
    const jobD = repository.listJobs(startedD.run.run_id)[0];
    assert.equal(jobD.execution_status, 'FAILED');
    assert.equal(jobD.accepted_artifact_id, null);
    assert.equal(repository.listAttempts(jobD.job_id)[0].error_code, 'FILE_CHANGED_AFTER_REVIEW');
    console.log('PASS Keyword Planner CSV preset file dependency: Review records identity; changed-after-Review refused before reservation; missing file blocks Review; unchanged file executes reviewed bytes; changed-before-execution Job fails FILE_CHANGED_AFTER_REVIEW with no accepted Artifact');
  } finally {
    repository.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
