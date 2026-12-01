// Explicit local packaged acceptance with two manual native dialogs: the Keyword Planner CSV picker and the Run export
// destination picker. The driver clicks each control through the real packaged renderer; the user makes only the native
// selection in each dialog. Everything after each selection is verified from persisted state and the exported files.
// Synthetic workspace and CSV only; no provider, no production data, no Accessibility scripting.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { launchPackagedQa, expectedExecutable } = require('../../../scripts/qa/launch-packaged-qa.cjs');

const [buildRoot, projectRoot] = process.argv.slice(2);
const load = (name) => require(path.join(buildRoot, name));
const { createPackagedQaRoot } = load('main/app/packaged-qa-isolation.js');
const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
const { StateRepository } = load('main/storage/state-repository.js');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const PICKER_TIMEOUT_MS = 5 * 60 * 1000; // native dialog selection window; short so a dialog that never appears is reported quickly
const RUN_TIMEOUT_MS = 10 * 60 * 1000;

const WORKSPACE_NAME = 'Packaged manual export acceptance';
const TASK_NAME = 'Keyword Planner — Manual CSV Import';
const SOURCE = 'google-keyword-planner-csv';
const PRESET = 'Manual export preset';

// Valid Keyword Stats export shape (same synthetic shape as the packaged preset workflow), UTF-16LE with BOM.
const headers = ['Keyword', 'Currency', 'Segmentation', 'Avg. monthly searches', 'Three month change', 'YoY change', 'Competition',
  'Competition (indexed value)', 'Top of page bid (low range)', 'Top of page bid (high range)', 'Ad impression share',
  'Organic average position', 'Organic impression share', 'In Account', 'Searches: Aug 2025', 'Searches: Sep 2025',
  'Searches: Oct 2025', 'Searches: Nov 2025', 'Searches: Dec 2025', 'Searches: Jan 2026', 'Searches: Feb 2026',
  'Searches: Mar 2026', 'Searches: Apr 2026', 'Searches: May 2026', 'Searches: Jun 2026', 'Searches: Jul 2026'];
const row = (cells) => Array.from({ length: headers.length }, (_, index) => cells[index] ?? '').join('\t');
const CSV_TEXT = [
  'Keyword Stats 2026-09-08 at 16_21_37',
  '1 August 2025 - 31 July 2026',
  headers.join('\t'),
  row({ 2: 'All', 3: '220.0' }),
  row({ 2: 'Türkiye', 3: '220.0' }),
  row({ 0: 'sample plant', 1: 'TRY', 3: '100.0', 4: '-17%', 5: '26%', 6: 'Orta', 7: '62', 8: '"5,16"', 9: '"23,53"', 13: 'Y',
    14: '10', 15: '20', 16: '30', 17: '40', 18: '50', 19: '60', 20: '70', 21: '80', 22: '90', 23: '100', 24: '110', 25: '120' }),
  row({ 0: 'blank metrics plant', 1: 'TRY' }),
].join('\r\n');
const utf16le = (text) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
const FIXTURE_BYTES = utf16le(CSV_TEXT);

function seedWorkspace(qa) {
  const root = path.join(qa.root, 'user-data/app-data');
  const directories = Object.fromEntries(['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads']
    .map((key) => [key, path.join(root, key)]));
  directories.app_data_root = root;
  directories.runs = path.join(directories.data, 'runs');
  for (const directory of Object.values(directories)) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  assert.equal(initializeDatabase(directories).status, 'READY');
  const repository = new StateRepository(getDatabasePath(directories));
  try {
    return repository.createWorkspace({ workspace_name: WORKSPACE_NAME });
  } finally {
    repository.close();
  }
}

const walk = (directory) => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const filename = path.join(directory, entry.name);
  return entry.isDirectory() ? walk(filename) : [filename];
});
const digestTree = (directory) => createHash('sha256').update(walk(directory).sort()
  .map((filename) => `${path.relative(directory, filename)}\0${sha(fs.readFileSync(filename))}\n`).join('')).digest('hex');

async function waitForManual(label, check, timeoutMs = PICKER_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await Promise.resolve().then(check).catch(() => undefined);
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${label} (no selection detected; the native dialog may not have appeared)`);
    await sleep(1000);
  }
}

async function main() {
  const qa = createPackagedQaRoot(expectedExecutable(projectRoot));
  console.log(`QA_ROOT=${qa.root}`);
  const fixtures = path.join(qa.root, 'fixtures');
  const destination = path.join(qa.root, 'export-destination');
  fs.mkdirSync(fixtures, { mode: 0o700 });
  fs.mkdirSync(destination, { mode: 0o700 });
  const sourceFile = path.join(fixtures, 'manual-keyword-planner.csv');
  fs.writeFileSync(sourceFile, FIXTURE_BYTES, { mode: 0o600 });
  const fixtureSha = sha(FIXTURE_BYTES);
  const workspace = seedWorkspace(qa);

  const { child } = launchPackagedQa(buildRoot, projectRoot, qa);
  const exited = once(child, 'exit');
  const log = fs.createWriteStream(path.join(qa.root, 'runtime.log'), { mode: 0o600 });
  let resolveEndpoint;
  const endpoint = new Promise((resolve) => { resolveEndpoint = resolve; });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      log.write(chunk);
      const match = chunk.toString().match(/DevTools listening on (ws:\/\/\S+)/u);
      if (match) resolveEndpoint(match[1]);
    });
  }
  const timer = setTimeout(() => resolveEndpoint(null), 30000);
  let browser;
  let page;
  const pageErrors = [];
  const report = { status: 'PENDING', qa_root: qa.root, steps: [], manual_steps: [] };
  const step = (name, detail = {}) => { report.steps.push({ name, ...detail }); console.log(`PASS ${name}`); };
  try {
    const address = await Promise.race([endpoint, exited.then(([code, signal]) => ({ code, signal }))]);
    clearTimeout(timer);
    assert.equal(typeof address, 'string', `Packaged renderer endpoint unavailable: ${JSON.stringify(address)}`);
    browser = await chromium.connectOverCDP(address, { timeout: 20000 });
    const context = browser.contexts()[0];
    page = context.pages().find((candidate) => candidate.url().startsWith('file:'))
      ?? await context.waitForEvent('page', { timeout: 30000 });
    page.setDefaultTimeout(30000);
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const waitForBridge = async () => {
      await page.waitForFunction(() => typeof window.roofroom?.getBootstrapStatus === 'function', undefined, { polling: 100, timeout: 30000 });
    };
    await page.waitForURL('file://**/index.html', { timeout: 30000 });
    await waitForBridge();
    const call = (name, ...args) => page.evaluate(([n, a]) => window.roofroom[n](...a), [name, args]);
    const openPreset = async (name) => {
      await page.getByRole('button', { name: 'PRESETS', exact: true }).click();
      await page.locator('.rr-preset-list > div', { hasText: name }).getByRole('button', { name: 'Open', exact: true }).click();
      return page.getByTestId('preset-editor');
    };
    const presetByName = async (name) => (await call('getDesktopPresets', workspace.workspace_id)).find((p) => p.preset_name === name);

    // 0. Real packaged bootstrap with isolated roots.
    const bootstrap = await call('getBootstrapStatus');
    assert.equal(bootstrap.database.status, 'READY');
    for (const directory of Object.values(bootstrap.directories)) assert.ok(directory.startsWith(`${qa.root}/`));
    assert.ok(page.url().includes('/Contents/Resources/app.asar/'));
    step('packaged bootstrap uses isolated roots and app.asar renderer', { url: page.url() });

    // 1. Configure: create the Keyword Planner CSV preset in Presets (automated).
    await page.getByRole('button', { name: 'PRESETS', exact: true }).click();
    const form = page.getByTestId('new-preset');
    await form.getByLabel('New preset name').fill(PRESET);
    await form.getByRole('checkbox', { name: TASK_NAME }).check();
    await form.getByRole('button', { name: 'Create Preset', exact: true }).click();
    const editor = page.getByTestId('preset-editor');
    await editor.getByLabel('Edit preset name').waitFor();
    step('configure: Keyword Planner CSV preset created in Presets');

    // 2. MANUAL native picker #1: the driver opens the picker; the user selects the synthetic CSV in the native dialog.
    const pickerMessage = `MANUAL 1/2 — A native open dialog is opening now. Select this file, then press Open:\n  ${sourceFile}`;
    console.log(pickerMessage);
    report.manual_steps.push({ name: 'keyword-planner-csv-picker', expected_file: sourceFile });
    await editor.getByRole('button', { name: /choose file$/u }).click();
    const pickedText = await waitForManual('a Keyword Planner CSV file selected in the picker', async () => {
      const text = await editor.getByText(/^File: /u).first().innerText({ timeout: 1000 });
      return text;
    });
    const pickedPath = pickedText.replace(/^File: /u, '');
    assert.equal(fs.realpathSync(pickedPath), fs.realpathSync(sourceFile), 'The picker must return the synthetic fixture, not another file');
    assert.equal(sha(fs.readFileSync(pickedPath)), fixtureSha, 'The picked file must be the synthetic fixture bytes');
    await editor.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await page.getByText(/Preset updated/u).waitFor();
    const persistedPath = (await presetByName(PRESET)).reusable_configuration.sources[SOURCE].file_path;
    assert.equal(persistedPath, pickedPath, 'the picked path is persisted in the preset');
    step('keyword planner CSV picker (manual native dialog): selected path persisted in the preset', { picked_path: pickedPath, sha256: fixtureSha });

    // 3. Review and Start (automated) through Home; Run reserved and executed by the packaged Core.
    const runsBeforeStart = new Set((await call('listDesktopRuns', workspace.workspace_id)).map((run) => run.run_id));
    await openPreset(PRESET);
    await page.getByRole('button', { name: 'HOME', exact: true }).click();
    await page.getByRole('button', { name: 'Review Run', exact: true }).click();
    await page.getByText('1 sources · 1 jobs', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Start Run', exact: true }).click();
    const runId = await waitForManual('one new Run reserved by Start', async () => {
      const fresh = (await call('listDesktopRuns', workspace.workspace_id)).filter((run) => !runsBeforeStart.has(run.run_id));
      return fresh.length === 1 ? fresh[0].run_id : undefined;
    });
    step('review and start: exactly one Run reserved', { run_id: runId });

    // 4. Wait for the terminal Run to offer Export All (automated).
    const exportButton = page.getByRole('button', { name: 'Export All', exact: true });
    await exportButton.waitFor({ timeout: RUN_TIMEOUT_MS });
    await page.getByText('Accepted artifacts: 1').first().waitFor({ timeout: 30000 });
    step('run execution completed: Export All offered for the Run');

    // Snapshot canonical evidence and preset state before export; export must not change them.
    const runsDirectory = bootstrap.directories.runs;
    const before = {
      runs_digest: digestTree(runsDirectory),
      presets: JSON.stringify(await call('getDesktopPresets', workspace.workspace_id)),
      run_count: (await call('listDesktopRuns', workspace.workspace_id)).length,
    };

    // 5. MANUAL native folder picker #2: the driver clicks Export All; the user selects the empty destination folder.
    const exportMessage = `MANUAL 2/2 — A native folder dialog is opening now. Select this folder, then press Open:\n  ${destination}\n` +
      '(If you cancel, the driver keeps waiting; click Export All again to retry.)';
    console.log(exportMessage);
    report.manual_steps.push({ name: 'export-destination-folder', expected_folder: destination });
    await exportButton.click();
    const exportDirectory = await waitForManual('export written to the chosen destination', () => {
      const runFolder = fs.readdirSync(destination).find((name) => fs.existsSync(path.join(destination, name, 'exports', 'raw', 'all', 'RAW_EVIDENCE.json')));
      return runFolder ? path.join(destination, runFolder, 'exports', 'raw', 'all') : undefined;
    }, PICKER_TIMEOUT_MS);
    step('export (manual native folder dialog): export written to the chosen destination', { export_directory: exportDirectory });

    // 6. Verify the exported files, raw-byte integrity, manifest/provenance and Run separation.
    const topEntries = fs.readdirSync(destination);
    assert.equal(topEntries.length, 1, `destination holds exactly one export folder: ${topEntries}`);
    assert.match(topEntries[0], /^Run_\d{4}-\d{2}-\d{2}_\d{4}Z_[0-9a-f]{12}$/u);
    assert.ok(!path.resolve(destination).startsWith(path.resolve(qa.root, 'user-data') + path.sep), 'export destination is outside application data');
    assert.ok(!path.resolve(exportDirectory).startsWith(path.resolve(runsDirectory) + path.sep), 'export is outside canonical Run evidence');

    const raw = JSON.parse(fs.readFileSync(path.join(exportDirectory, 'RAW_EVIDENCE.json'), 'utf8'));
    assert.equal(raw.schema_version, 1);
    assert.equal(raw.run_id, runId);
    assert.equal(raw.workspace_id, workspace.workspace_id);
    assert.equal(raw.files.length, 1, 'exactly one raw file is exported');
    const [file] = raw.files;
    assert.equal(file.run_id, runId);
    assert.equal(file.source_id, SOURCE);
    assert.equal(file.validation_status, 'VALID');
    assert.equal(file.byte_size, FIXTURE_BYTES.length);
    assert.equal(file.sha256, fixtureSha);
    assert.match(file.relative_path, /^raw\/000000\/[^/\\]+$/u);
    assert.equal(raw.jobs.length, 1);
    assert.equal(raw.jobs[0].execution_status, 'COMPLETED');
    assert.equal(raw.jobs[0].accepted_artifact_id, file.artifact_id, 'raw file is the accepted artifact of its Job');
    step('RAW_EVIDENCE.json: one accepted raw file with matching Run, Job, artifact, byte size and SHA-256', { relative_path: file.relative_path });

    const exported = fs.readFileSync(path.join(exportDirectory, file.relative_path));
    assert.ok(exported.equals(FIXTURE_BYTES), 'exported raw bytes equal the selected CSV bytes');
    const canonical = walk(path.join(runsDirectory, runId)).filter((f) => !f.endsWith('.json') && fs.readFileSync(f).equals(FIXTURE_BYTES));
    assert.equal(canonical.length, 1, 'the canonical accepted artifact is byte-identical to the export');
    step('raw-byte integrity: exported bytes equal the selected CSV and the canonical accepted artifact', { sha256: sha(exported) });

    const manifest = JSON.parse(fs.readFileSync(path.join(exportDirectory, 'MANIFEST.json'), 'utf8'));
    assert.equal(manifest.run_id, runId);
    assert.equal(manifest.workspace_id, workspace.workspace_id);
    assert.equal(manifest.mode, 'ALL');
    assert.equal(manifest.successful_jobs, 1);
    assert.equal(manifest.failed_jobs, 0);
    assert.ok(manifest.selected_sources.includes(SOURCE));
    assert.ok(['COMPLETED', 'COMPLETED_WITH_WARNINGS'].includes(manifest.run_status), `run status ${manifest.run_status}`);
    const failures = JSON.parse(fs.readFileSync(path.join(exportDirectory, 'FAILURES.json'), 'utf8'));
    assert.deepEqual(failures, []);
    const datasets = JSON.parse(fs.readFileSync(path.join(exportDirectory, 'DATASETS.json'), 'utf8'));
    step('MANIFEST.json and DATASETS.json: run identity, mode ALL, one successful Job, zero failures', {
      run_status: manifest.run_status, collection_status: manifest.collection_status ?? null, dataset_count: datasets.length,
    });

    assert.deepEqual(walk(destination).filter((f) => /\.tmp-|\.publishing$/u.test(f)), [], 'no staging or reservation leftovers');
    const exportFiles = walk(exportDirectory).map((f) => ({ path: path.relative(exportDirectory, f), bytes: fs.statSync(f).size }));
    report.export_files = exportFiles;

    assert.equal(digestTree(runsDirectory), before.runs_digest, 'canonical Run evidence is unchanged by the export');
    assert.equal(JSON.stringify(await call('getDesktopPresets', workspace.workspace_id)), before.presets, 'presets are unchanged by the export');
    assert.equal((await call('listDesktopRuns', workspace.workspace_id)).length, before.run_count, 'export creates no Run');
    assert.deepEqual(pageErrors, [], 'no renderer page errors');
    step('run separation: canonical evidence, presets and Run count unchanged by export; no renderer errors');

    await page.screenshot({ path: path.join(qa.root, 'packaged-manual-export.png') });
    report.status = 'PACKAGED_MANUAL_EXPORT_VERIFIED';
    report.run_id = runId;
    report.unverified = [
      'Changed between Start and execution (covered by the in-process runtime test only)',
      'İkas controller-level Review with an accepted snapshot store',
      'Partial (RETRY_REQUIRED) export and SUCCESSFUL_ONLY mode',
      'Live providers and production data (none used)',
    ];
    fs.writeFileSync(path.join(qa.root, 'packaged-manual-export-acceptance.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ status: report.status, qa_root: qa.root, run_id: runId, export_directory: exportDirectory, steps: report.steps.length }, null, 2));
  } catch (error) {
    if (page) console.log('Failure page text:', JSON.stringify((await page.locator('body').innerText().catch(() => '')).slice(0, 2500)));
    throw error;
  } finally {
    clearTimeout(timer);
    const forceStop = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }, 5000);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exited;
    clearTimeout(forceStop);
    await browser?.close().catch(() => {});
    log.end();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
