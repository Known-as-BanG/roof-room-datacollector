// Explicit local packaged acceptance only; never included in routine test/release gates.
// Configure → Save → Reopen → Review → Start → Execute → Validate → Export for a saved Keyword Planner CSV preset,
// driven through the real packaged renderer and preload IPC. Synthetic workspace and CSV bytes only; no provider.
// Native file-dialog automation is not available in this environment, so the picker's selected path is persisted
// through the packaged IPC contract (createDesktopPreset/updateDesktopPreset), exactly as the picker result is saved.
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

const WORKSPACE_NAME = 'Packaged preset acceptance';
const TASK_NAME = 'Keyword Planner — Manual CSV Import';
const SOURCE = 'google-keyword-planner-csv';
const PRESETS = {
  ready: 'Packaged KWP preset',
  changedBeforeStart: 'Packaged KWP changed before start',
  missingFile: 'Packaged KWP missing file',
};

// Valid Keyword Stats export shape (the same synthetic shape the accepted in-process contract tests use), UTF-16LE with BOM.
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
const CHANGED_BYTES = utf16le(CSV_TEXT.replace('sample plant', 'changed plant'));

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

async function main() {
  const qa = createPackagedQaRoot(expectedExecutable(projectRoot));
  console.log(`QA_ROOT=${qa.root}`);
  const fixtures = path.join(qa.root, 'fixtures');
  fs.mkdirSync(fixtures, { mode: 0o700 });
  const files = {
    ready: path.join(fixtures, 'keyword-planner-ready.csv'),
    changedBeforeStart: path.join(fixtures, 'keyword-planner-changed-before-start.csv'),
    missingFile: path.join(fixtures, 'keyword-planner-missing.csv'),
  };
  fs.writeFileSync(files.ready, FIXTURE_BYTES, { mode: 0o600 });
  fs.writeFileSync(files.changedBeforeStart, FIXTURE_BYTES, { mode: 0o600 });
  fs.writeFileSync(files.missingFile, FIXTURE_BYTES, { mode: 0o600 });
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
  const report = { status: 'PENDING', qa_root: qa.root, executable: expectedExecutable(projectRoot), steps: [] };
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
    const attach = (p) => p.on('pageerror', (error) => pageErrors.push(error.message));
    attach(page);
    const waitForBridge = async () => {
      try {
        // Predicate must return a serializable boolean over CDP; a bridge function reference is never reported as truthy.
        await page.waitForFunction(() => typeof window.roofroom?.getBootstrapStatus === 'function', undefined, { polling: 100, timeout: 30000 });
      } catch (error) {
        console.log('Preload diagnostics:', JSON.stringify(await page.evaluate(() => ({ url: location.href, title: document.title,
          ready: document.readyState, api: typeof window.roofroom, text: document.body?.innerText.slice(0, 800) })).catch((e) => String(e))));
        console.log('Page URLs:', context.pages().map((p) => p.url()));
        throw error;
      }
    };
    await page.waitForURL('file://**/index.html', { timeout: 30000 });
    await waitForBridge();
    const call = (name, ...args) => page.evaluate(([n, a]) => window.roofroom[n](...a), [name, args]);
    const reload = async () => {
      await page.reload({ waitUntil: 'networkidle' });
      await waitForBridge();
    };
    const openPreset = async (name) => {
      await page.getByRole('button', { name: 'PRESETS', exact: true }).click();
      await page.locator('.rr-preset-list > div', { hasText: name }).getByRole('button', { name: 'Open', exact: true }).click();
      return page.getByTestId('preset-editor');
    };
    const createPresetInUi = async (name) => {
      await page.getByRole('button', { name: 'PRESETS', exact: true }).click();
      const form = page.getByTestId('new-preset');
      await form.getByLabel('New preset name').fill(name);
      await form.getByRole('checkbox', { name: TASK_NAME }).check();
      await form.getByRole('button', { name: 'Create Preset', exact: true }).click();
      const editor = page.getByTestId('preset-editor');
      await editor.getByLabel('Edit preset name').waitFor();
      return editor;
    };
    const attachFileThroughIpc = async (name, filePath) => {
      const ws = (await call('getDesktopWorkspaces')).workspaces.find((w) => w.workspace_id === workspace.workspace_id);
      assert.ok(ws, 'seeded workspace is visible to the packaged app');
      const preset = (await call('getDesktopPresets', workspace.workspace_id)).find((p) => p.preset_name === name);
      assert.ok(preset, `preset ${name} persisted`);
      const configuration = structuredClone(preset.reusable_configuration);
      configuration.sources[SOURCE].file_path = filePath;
      return call('updateDesktopPreset', { workspace_id: workspace.workspace_id, preset_id: preset.preset_id,
        preset_name: name, reusable_configuration: configuration });
    };
    const runCount = async () => (await call('listDesktopRuns', workspace.workspace_id)).length;

    // 0. Real packaged bootstrap, isolated roots, app.asar renderer.
    const bootstrap = await call('getBootstrapStatus');
    assert.equal(bootstrap.database.status, 'READY');
    assert.equal(bootstrap.database.quick_check, 'ok');
    for (const directory of Object.values(bootstrap.directories)) assert.ok(directory.startsWith(`${qa.root}/`));
    assert.ok(page.url().includes('/Contents/Resources/app.asar/'));
    step('packaged bootstrap uses isolated roots and app.asar renderer', { url: page.url() });

    // 1. Configure: create the preset in Presets with the Keyword Planner CSV task; the file is not yet chosen.
    const editor = await createPresetInUi(PRESETS.ready);
    await editor.getByTestId('preset-task-blocker-keyword-planner-manual-csv-import')
      .getByText(/Choose a Keyword Planner CSV file for this preset\./u).waitFor();
    assert.equal(await editor.getByRole('button', { name: 'Review Preset', exact: true }).isDisabled(), true,
      'Review Preset disabled while the Keyword Planner CSV file is missing');
    assert.ok(await editor.getByRole('button', { name: /choose file$/u }).count() > 0, 'Keyword Planner CSV picker is rendered');
    step('configure: Keyword Planner CSV preset saved with a named blocker and disabled Review');

    // 2. Attach the selected file (picker result persisted through IPC), then Reopen after reload.
    await attachFileThroughIpc(PRESETS.ready, files.ready);
    await reload();
    const reopened = await openPreset(PRESETS.ready);
    await reopened.getByLabel('Edit preset name').waitFor();
    await reopened.getByText(`File: ${files.ready}`, { exact: true }).waitFor();
    assert.equal(await reopened.getByText('Choose a Keyword Planner CSV file for this preset.').count(), 0);
    step('reopen: persisted Keyword Planner CSV file is shown and the blocker is cleared');

    // 3. Review in the editor.
    await reopened.getByRole('button', { name: 'Review Preset', exact: true }).click();
    await reopened.getByTestId('preset-review').getByText('1 sources · 1 jobs', { exact: true }).waitFor();
    const presetBeforeRun = (await call('getDesktopPresets', workspace.workspace_id)).find((p) => p.preset_name === PRESETS.ready);
    step('review (editor): ready with 1 source and 1 job');

    // 4. Home Review → Start → real execution → monitoring with validation.
    const runIdsBeforeStart = new Set((await call('listDesktopRuns', workspace.workspace_id)).map((run) => run.run_id));
    await openPreset(PRESETS.ready);
    await page.getByRole('button', { name: 'HOME', exact: true }).click();
    await page.getByRole('button', { name: 'Review Run', exact: true }).click();
    await page.getByText('1 sources · 1 jobs', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Start Run', exact: true }).click();
    const monitoring = page.getByTestId('run-monitoring');
    await monitoring.waitFor();
    await page.getByText('Configured Jobs: 1 · Executed: 1 · Not executed: 0').waitFor();
    await page.getByText('Completed: 1 · Failed: 0 · Manual action: 0').waitFor();
    await page.getByText('Accepted artifacts: 1').waitFor();
    await page.locator('.rr-run-job', { hasText: 'Execution: Completed' }).waitFor();
    await page.locator('.rr-run-job', { hasText: 'Validation: Valid' }).waitFor();
    const newRuns = (await call('listDesktopRuns', workspace.workspace_id)).filter((run) => !runIdsBeforeStart.has(run.run_id));
    assert.equal(newRuns.length, 1, 'exactly one Run reserved for the ready preset');
    const runId = newRuns[0].run_id;
    step('home review → start → execution → monitoring: configured 1, executed 1, completed, valid, accepted artifact', { run_id: runId });

    // 5. Persisted raw evidence: the accepted artifact written by the packaged Core must equal the selected CSV bytes.
    // The UI "Export All" action opens a native folder picker (desktop-run-export-ipc.ts), which cannot be automated here
    // without Accessibility access, so the export step is not driven from the packaged UI (see report.unverified).
    const walk = (directory) => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const filename = path.join(directory, entry.name);
      return entry.isDirectory() ? walk(filename) : [filename];
    });
    const runDirectory = path.join(bootstrap.directories.runs, runId);
    const matches = walk(runDirectory).filter((filename) => !filename.endsWith('.json') && fs.readFileSync(filename).equals(FIXTURE_BYTES));
    assert.equal(matches.length, 1, 'exactly one persisted artifact equals the selected CSV bytes');
    assert.ok(matches[0].includes(`${path.sep}google-keyword-planner-csv${path.sep}`), 'artifact persisted under its source directory');
    step('persisted accepted artifact bytes equal the selected CSV bytes', { artifact: path.relative(runDirectory, matches[0]), sha256: fixtureSha });

    // 6. File-dependency validation: a file changed after Review is refused at Start before any Run is reserved.
    await createPresetInUi(PRESETS.changedBeforeStart);
    await attachFileThroughIpc(PRESETS.changedBeforeStart, files.changedBeforeStart);
    await openPreset(PRESETS.changedBeforeStart);
    await page.getByRole('button', { name: 'HOME', exact: true }).click();
    await page.getByRole('button', { name: 'Review Run', exact: true }).click();
    await page.getByText('1 sources · 1 jobs', { exact: true }).waitFor();
    const runsBeforeRefusal = await runCount();
    fs.writeFileSync(files.changedBeforeStart, CHANGED_BYTES);
    await page.getByRole('button', { name: 'Start Run', exact: true }).click();
    await page.getByText(/changed after Review/u).waitFor();
    assert.equal(await runCount(), runsBeforeRefusal, 'refused Start reserves no Run');
    step('file changed after Review: Start refused with the named reason and no Run reserved');

    // 7. File-dependency validation: a missing file blocks Review and Start.
    await createPresetInUi(PRESETS.missingFile);
    await attachFileThroughIpc(PRESETS.missingFile, files.missingFile);
    fs.rmSync(files.missingFile);
    await openPreset(PRESETS.missingFile);
    await page.getByRole('button', { name: 'HOME', exact: true }).click();
    await page.getByRole('button', { name: 'Review Run', exact: true }).click();
    await page.getByText(/file unavailable/u).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Start Run', exact: true }).isDisabled(), true);
    assert.equal(await runCount(), runsBeforeRefusal, 'missing-file preset reserves no Run');
    step('missing Keyword Planner CSV: Review blocked with a named reason; Start disabled; no Run reserved');

    // 8. Preservation: preset configuration, original file bytes and the single Run are intact after execution and refusals.
    const presetAfter = (await call('getDesktopPresets', workspace.workspace_id)).find((p) => p.preset_name === PRESETS.ready);
    assert.deepEqual(presetAfter.reusable_configuration, presetBeforeRun.reusable_configuration, 'ready preset unchanged');
    assert.equal(sha(fs.readFileSync(files.ready)), fixtureSha, 'ready source file bytes unchanged');
    assert.equal(await runCount(), runIdsBeforeStart.size + 1, 'only the accepted Run exists');
    assert.deepEqual(pageErrors, [], 'no renderer page errors');
    step('preservation: preset, source bytes and Run history unchanged; no renderer errors');

    await page.screenshot({ path: path.join(qa.root, 'packaged-preset-workflow.png') });
    report.status = 'PACKAGED_PRESET_WORKFLOW_VERIFIED';
    report.url = page.url();
    report.run_id = runId;
    report.unverified = [
      'Native Keyword Planner CSV open dialog: System Events accessibility is disabled here, so the selected path was persisted through the IPC contract instead of clicking the dialog',
      'Packaged Run export (Export All): the export handler opens a native folder picker that cannot be automated here; the raw bytes were checked in the persisted run directory instead',
      'Changed between Start and execution (covered by the in-process runtime test, not reproducible in the packaged app without fault injection)',
      'İkas controller-level Review with an accepted snapshot store',
      'Live providers and production data (none used)',
    ];
    fs.writeFileSync(path.join(qa.root, 'packaged-preset-acceptance.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ status: report.status, qa_root: qa.root, run_id: runId, steps: report.steps.length }, null, 2));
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
