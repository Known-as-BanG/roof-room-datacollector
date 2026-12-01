// Desktop runtime check: Collections → Review Preset → Start Preset Run → real Core execution (stubbed Google Ads transport) → Run monitoring.
// Node owns the real controller, SQLite state, DesktopExecutionService and fixed synthetic provider bytes; the renderer is the real React app.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const [build, url, root] = process.argv.slice(2);
const load = (name) => require(path.join(build, name));
// Valid Keyword Planner export shape (same as the accepted manual-CSV contract fixture).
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

const KWP_SHAPE = observedShape;

const customer = '1234567890';
const datasets = ['CUSTOMER_CONVERSION_GOALS', 'CAMPAIGN_CONVERSION_GOALS'];
const native = new Map([
  ['CUSTOMER_CONVERSION_GOALS', Buffer.from(' [ { "results": [{ "customerConversionGoal": { "resourceName": "customers/1234567890/customerConversionGoals/PURCHASE~WEBSITE", "category": "PURCHASE", "origin": "WEBSITE" } }] } ]\r\n')],
  ['CAMPAIGN_CONVERSION_GOALS', Buffer.from('[ { "results": [{ "campaign": { "id": "1", "name": "Synthetic", "status": "ENABLED" }, "campaignConversionGoal": { "resourceName": "customers/1234567890/campaignConversionGoals/1~PURCHASE~WEBSITE", "campaign": "customers/1234567890/campaigns/1", "category": "PURCHASE", "origin": "WEBSITE" } }] } ]\r\n')],
]);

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
  const { KeywordPlannerManualCsvSource } = load('main/sources/google-ads/keyword-planner-csv-source.js');
  const { KeywordPlannerManualCsvValidator } = load('main/sources/google-ads/keyword-planner-csv-validator.js');

  const directories = Object.fromEntries(['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads'].map((key) => [key, path.join(realRoot, key)]));
  directories.app_data_root = realRoot; directories.runs = path.join(realRoot, 'data/runs');
  Object.values(directories).forEach((p) => fs.mkdirSync(p, { recursive: true }));
  assert.equal(initializeDatabase(directories).status, 'READY');
  const repository = new StateRepository(getDatabasePath(directories));
  const storage = new StorageManager(directories);
  const workspace = repository.createWorkspace({ workspace_name: 'Synthetic Home execution' });
  repository.upsertSourceConnection({ workspace_id: workspace.workspace_id, source_id: 'google-ads-configuration', credential_ref: 'synthetic', safe_metadata: { customer_id: customer } });
  const preset = repository.createSavedCollectionPreset({ workspace_id: workspace.workspace_id, preset_name: 'Synthetic execution preset',
    reusable_configuration: { sources: { 'google-ads-configuration': { included: true, task_id: 'google-ads-configuration', customer_id: customer, datasets } } } });
  const utf16le = (text) => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
  const kwpBytes = Buffer.from(utf16le(KWP_SHAPE));
  const kwpChangedBytes = Buffer.from(utf16le(KWP_SHAPE.replace('sample plant', 'changed plant')));
  const kwpStartFile = path.join(root, 'kwp-start.csv');
  const kwpExecFile = path.join(root, 'kwp-exec.csv');
  fs.writeFileSync(kwpStartFile, kwpBytes);
  fs.writeFileSync(kwpExecFile, kwpBytes);
  const kwpPreset = (name, file) => repository.createSavedCollectionPreset({ workspace_id: workspace.workspace_id, preset_name: name,
    reusable_configuration: { sources: { 'google-keyword-planner-csv': { included: true, task_id: 'keyword-planner-manual-csv-import', file_path: file } } } });
  kwpPreset('Synthetic KWP changed before start', kwpStartFile);
  kwpPreset('Synthetic KWP changed before execution', kwpExecFile);
  const incomplete = repository.createSavedCollectionPreset({ workspace_id: workspace.workspace_id, preset_name: 'Synthetic incomplete preset',
    reusable_configuration: { sources: { 'google-ads-configuration': { included: true, task_id: 'google-ads-configuration', customer_id: customer, datasets: [] } } } });

  const calls = [];
  let armed = null; // deterministic in-process fault injection: change the reviewed file at a named boundary
  const requester = createFetchApiRequester(async (requestUrl, options) => {
    assert.equal(requestUrl, `https://googleads.googleapis.com/v25/customers/${customer}/googleAds:searchStream`);
    const query = JSON.parse(options.body).query;
    const key = query.includes('FROM customer_conversion_goal') ? 'CUSTOMER_CONVERSION_GOALS'
      : query.includes('FROM campaign_conversion_goal') ? 'CAMPAIGN_CONVERSION_GOALS' : null;
    assert.ok(key, 'Unexpected request must never reach a live provider');
    calls.push(key);
    return new Response(native.get(key), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'synthetic-ui-request' } });
  });
  const sources = new SourceRegistry(); const validators = new CollectionValidatorRegistry();
  sources.register(new GoogleAdsConfigurationSource(customer, requester));
  validators.register('google-ads-configuration', new GoogleAdsConfigurationValidator());
  sources.register(new KeywordPlannerManualCsvSource());
  validators.register('google-keyword-planner-csv', new KeywordPlannerManualCsvValidator());
  const orchestrator = new CollectionOrchestrator(repository, storage, sources, validators, new RunManager(repository));
  const executions = new DesktopExecutionService(orchestrator);
  const loader = new ProductionDataPackageLoader(repository, storage);
  const controller = new DesktopMultiSourceController({ repository, application_version: '1.0.0',
    readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) }, package_directory: directories.runs,
    credential_availability: { hasCredential: async () => true },
    load_export: (id) => loader.loadRunExport(id) });

  const browser = await chromium.launch({ headless: true });
  let page;
  const consoleErrors = [];
  const pageErrors = [];
  try {
    page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (e) => { errors.push(e.message); pageErrors.push(e.message); });
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    await page.route('**/*', (route) => (route.request().url().startsWith(url) || route.request().url().startsWith('data:')
      ? route.continue() : route.abort()));
    const forbidden = (name) => async () => { throw Error(`${name} is not permitted in this runtime check`); };
    const bridge = {
      listPresets: (ws) => repository.listSavedCollectionPresets(ws),
      createDraft: (input) => controller.createDraft(input),
      reviewDraft: (draft) => controller.reviewDraft(draft),
      startDraft: async (input) => {
        if (armed?.kind === 'changeBeforeStart') { fs.writeFileSync(armed.file, kwpChangedBytes); armed = null; }
        const state = await controller.startDraft(input);
        if ('review_required' in state) return state;
        if (armed?.kind === 'changeBeforeExecute') { fs.writeFileSync(armed.file, kwpChangedBytes); armed = null; }
        await executions.execute(state.run.run_id); // real Core: DesktopExecutionService → orchestrator → source → validator → artifact
        return controller.getRunState(state.run.run_id);
      },
      arm: (kind, file) => { armed = { kind, file }; return true; },
      listRunCount: (ws) => controller.listRuns(ws).length,
      runState: (runId) => controller.getRunState(runId),
      listRuns: (ws) => controller.listRuns(ws),
      view: () => controller.getWorkspaceView(workspace.workspace_id),
      connections: (ws) => controller.getWorkspaceConnections(ws),
    };
    for (const name of Object.keys(bridge)) await page.exposeBinding(`qa_${name}`, (_s, ...args) => bridge[name](...args));
    await page.addInitScript(({ workspace }) => {
      const b = (name, ...args) => window[`qa_${name}`](...args);
      const forbiddenIpc = async () => { throw Error('Not permitted in this runtime check'); };
      window.qa_exports = [];
      window.roofroom = {
        getApplicationInfo: async () => ({ version: '1.0.0' }),
        getBootstrapStatus: async () => ({ query_config: { status: 'READY', config: { groups: [] } }, source_registry: { status: 'READY', sources: [] }, database: { status: 'READY' } }),
        getDesktopWorkspaces: async () => b('view'),
        getDesktopWorkspaceConnections: async (ws) => b('connections', ws),
        getGoogleProviderConfigurationStatus: async () => ({ oauth_app: { configured: false } }),
        getDesktopPresets: (ws) => b('listPresets', ws),
        createDesktopDraft: (input) => b('createDraft', input),
        reviewDesktopDraft: (draft) => b('reviewDraft', draft),
        startDesktopDraft: (draft) => b('startDraft', draft),
        getDesktopRunState: (runId) => b('runState', runId),
        listDesktopRuns: (ws) => b('listRuns', ws),
        selectDesktopInputFile: forbiddenIpc,
        openDesktopTaskPackage: forbiddenIpc,
        exportDesktopRun: async (input) => { window.qa_exports.push(input); return { export_directory: '/synthetic/export', dataset_count: 2, failed_count: 0, raw_file_count: 2, normalized_file_count: 2, unavailable_evidence_count: 0, normalization_unavailable_count: 0, no_data_file_count: 0, low_data_file_count: 0, collection_status: 'COMPLETE' }; },
      };
      void workspace;
    }, { workspace });

    await page.goto(url, { waitUntil: 'networkidle' });
    const openCollection = async (name) => {
      await page.getByRole('button', { name: 'COLLECTIONS', exact: true }).click();
      await page.locator('.rr-collection-row', { hasText: name }).click();
    };

    // 1. Reopened collection shows its persisted datasets intact.
    await openCollection('Synthetic execution preset');
    const editor = page.getByTestId('preset-editor');
    await editor.getByLabel('Edit preset name').waitFor();
    for (const dataset of datasets) {
      const box = editor.getByRole('checkbox', { name: dataset });
      await box.waitFor();
      for (let i = 0; i < 50 && !(await box.isChecked()); i += 1) await page.waitForTimeout(100);
      assert.equal(await box.isChecked(), true, `${dataset} persisted as checked`);
    }

    // 2. Incomplete collection: Review names the blocker and no Start is offered.
    await openCollection('Synthetic incomplete preset');
    const incomplete = page.getByTestId('preset-editor');
    // The named blocker appears once Workspace connections load; Review stays disabled while it is present.
    await incomplete.getByTestId('preset-blockers').waitFor();
    assert.match(await incomplete.getByTestId('preset-blockers').innerText(), /\S/u);
    assert.equal(await incomplete.getByRole('button', { name: 'Review Preset', exact: true }).isDisabled(), true, 'Review stays disabled while the collection has a named blocker');
    assert.equal(await incomplete.getByRole('button', { name: 'Start Preset Run', exact: true }).count(), 0, 'no Start for an incomplete collection');
    assert.deepEqual(calls, [], 'no provider call for blocked collections');

    // 3. Ready collection: Review → Start Preset Run → real execution → monitoring in the collection's Results tab.
    await openCollection('Synthetic execution preset');
    await page.getByRole('button', { name: 'Review Preset', exact: true }).click();
    await page.getByTestId('preset-review').getByText('1 sources · 2 jobs', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Start Preset Run', exact: true }).isEnabled(), true);
    await page.getByRole('button', { name: 'Start Preset Run', exact: true }).click();
    const monitoring = page.getByTestId('run-monitoring');
    await monitoring.waitFor();
    await page.getByText('Configured Jobs: 2 · Executed: 2 · Not executed: 0').waitFor();
    await page.getByText('Completed: 2 · Failed: 0 · Manual action: 0').waitFor();
    await page.getByText('Accepted artifacts: 2').waitFor();
    assert.deepEqual(calls.sort(), [...datasets].sort(), 'one stubbed provider call per configured dataset');
    assert.equal(await page.locator('.rr-run-job').count(), 2);
    // Export from the workflow that started the Run (stubbed destination: no file is written in this test).
    await page.getByRole('button', { name: 'Export All', exact: true }).click();
    await page.getByText('Raw evidence files: 2', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.qa_exports.length), 1, 'one export request for the started Run');
    assert.equal(await page.locator('.rr-run-job', { hasText: 'Execution: Completed' }).count(), 2);
    assert.equal(await page.locator('.rr-run-job', { hasText: 'Validation: Valid' }).count(), 2);

    // 4. Blocked Start: the reviewed KWP file changes between Review and Start; Start is refused and no Run is reserved.
    const runsBeforeBlockedStart = await bridge.listRunCount(workspace.workspace_id);
    await openCollection('Synthetic KWP changed before start');
    await bridge.arm('changeBeforeStart', kwpStartFile);
    await page.getByRole('button', { name: 'Review Preset', exact: true }).click();
    await page.getByTestId('preset-review').getByText('1 sources · 1 jobs', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Start Preset Run', exact: true }).click();
    await page.getByText(/changed after Review/u).waitFor();
    assert.equal(await bridge.listRunCount(workspace.workspace_id), runsBeforeBlockedStart, 'refused Start reserves no Run');

    // 5. Failed Job display: the file changes after reservation; the Job fails with its named per-Job reason in the collection's Results tab.
    await openCollection('Synthetic KWP changed before execution');
    await bridge.arm('changeBeforeExecute', kwpExecFile);
    await page.getByRole('button', { name: 'Review Preset', exact: true }).click();
    await page.getByTestId('preset-review').getByText('1 sources · 1 jobs', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Start Preset Run', exact: true }).click();
    await page.getByText('Configured Jobs: 1 · Executed: 1 · Not executed: 0').waitFor();
    await page.getByText('Completed: 0 · Failed: 1 · Manual action: 0').waitFor();
    await page.getByText('Accepted artifacts: 0').waitFor();
    await page.locator('.rr-run-job', { hasText: 'Execution: Failed' }).waitFor();
    await page.getByText('Blocked: Failed: FILE_CHANGED_AFTER_REVIEW').waitFor();
    // Results stay reachable from their collection after the application is reopened (persisted collection origin).
    await page.reload({ waitUntil: 'networkidle' });
    await openCollection('Synthetic execution preset');
    await page.getByRole('tab', { name: /^Results/ }).click();
    await page.locator('.rr-ws-latest').getByRole('button', { name: 'Open results and export', exact: true }).waitFor();
    assert.equal(await page.locator('.rr-collection-run-list li').count(), 0, 'the only Run of the collection is the latest, not a previous Run');
    assert.equal(calls.length, 2, 'only the first ready collection and no Keyword Planner provider call');
    assert.deepEqual(errors, []);
    console.log('PASS desktop runtime: reopened collection datasets intact; incomplete collection blocked in Review (no Start, no provider call); ready collection Review → Start Preset Run executed through real Core with stubbed transport; monitoring and per-Job outcomes in its Results tab');
  } catch (error) {
    console.error('RUNTIME DIAGNOSTIC', JSON.stringify(pageErrors), JSON.stringify(consoleErrors), await page?.locator('body').innerText().catch(() => ''));
    throw error;
  } finally {
    await browser.close();
    repository.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
