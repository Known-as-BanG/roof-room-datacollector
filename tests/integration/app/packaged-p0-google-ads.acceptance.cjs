// Explicit disposable packaged P0 Google Ads delivery acceptance; never part of routine gates.
// Synthetic provider-shaped evidence only: no live provider, OAuth, credential or production state.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const fixture = require('./p0-google-ads-packaged-fixture.cjs');
const { launchPackagedQa, expectedExecutable } = require('../../../scripts/qa/launch-packaged-qa.cjs');
const [buildRoot, artifactRoot] = process.argv.slice(2);
const load = name => require(path.join(buildRoot, name));
const { createPackagedQaRoot } = load('main/app/packaged-qa-isolation.js');
const { StateRepository } = load('main/storage/state-repository.js');
const { getDatabasePath } = load('main/storage/database.js');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const command = promisify(execFile);
const PERIOD_TASKS = [
  { start: '2026-08-24', end: '2026-09-23', startLabel: '2026-08-24', endLabel: '2026-09-23' },
  { start: '2026-09-24', end: '2026-09-30', startLabel: '2026-09-24', endLabel: '2026-09-30' },
  { start: '2026-10-29', end: '2026-11-09', startLabel: '2026-10-29', endLabel: '2026-11-09' },
];

async function chooseFolder(pid, directory) {
  await command('/usr/bin/osascript', ['-e', `tell application "System Events"
    tell first application process whose unix id is ${pid}
      set frontmost to true
      repeat 80 times
        if exists sheet 1 of window 1 then exit repeat
        delay 0.1
      end repeat
      if not (exists sheet 1 of window 1) then error "Export folder picker did not open"
      keystroke "g" using {command down, shift down}
      delay 0.4
      keystroke ${JSON.stringify(directory)}
      key code 36
      delay 0.7
      key code 36
    end tell
  end tell`], { timeout: 15000 });
}

const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const csv = (file) => {
  const [header, ...lines] = fs.readFileSync(file, 'utf8').trim().split('\n');
  const keys = header.split(',');
  return lines.map(line => Object.fromEntries(line.split(',').map((value, i) => [keys[i], value])));
};

async function main() {
  const qa = createPackagedQaRoot(expectedExecutable(artifactRoot));
  console.log(`QA_ROOT=${qa.root}`);
  const runSpecs = [
    [['SEARCH_TERMS', PERIOD_TASKS[0]]],
    [['SEARCH_TERMS', PERIOD_TASKS[1]]],
    [['SEARCH_TERMS', PERIOD_TASKS[2]]],
    [['CONFIG', 'CONVERSION_ACTIONS'], ['CONFIG', 'CAMPAIGN_CONVERSION_GOALS'], ['ACTION']],
    [['EXPLICIT_ACTION', PERIOD_TASKS[0]]],
    [['EXPLICIT_ACTION', PERIOD_TASKS[1]]],
    [['EXPLICIT_ACTION', PERIOD_TASKS[2]]],
  ];
  const f = await fixture(buildRoot, path.join(qa.root, 'user-data/app-data'), { plans: runSpecs });
  const immutable = new Map();
  for (const run of f.runs) for (const item of run.evidence) {
    for (const relative of [item.artifact.relative_path]) {
      const filename = f.storage.resolveRunRelativePath(run.run_id, relative);
      immutable.set(filename, sha(fs.readFileSync(filename)));
    }
  }
  const seeded = f.runs.map(run => ({ run_id: run.run_id, jobs: f.repository.listJobs(run.run_id), evidence: run.evidence }));
  const workspace = f.workspace;
  const databasePath = getDatabasePath(f.directories);
  f.close();

  const parent = path.join(qa.root, 'export-output'); fs.mkdirSync(parent);
  // Manual mode: a person performs native folder selection; this companion only waits for their normal Quit.
  const manualExport = process.env.P0_MANUAL_EXPORT === '1';
  const { child } = launchPackagedQa(buildRoot, artifactRoot, qa);
  const exited = once(child, 'exit');
  const log = fs.createWriteStream(path.join(qa.root, 'runtime.log'), { mode: 0o600 });
  let endpointResolve;
  const endpoint = new Promise(resolve => { endpointResolve = resolve; });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => {
    log.write(bytes);
    const match = bytes.toString().match(/DevTools listening on (ws:\/\/\S+)/);
    if (match) endpointResolve(match[1]);
  });
  const startupTimer = setTimeout(() => endpointResolve(null), 30000);
  let browser, quitVerified = false;
  const report = { qa_root: qa.root, workspace_id: workspace.workspace_id, seeded_runs: seeded.map(s => s.run_id), review: [], exports: [] };
  try {
    const address = await Promise.race([endpoint, exited.then(([code, signal]) => ({ code, signal }))]);
    clearTimeout(startupTimer);
    assert.equal(typeof address, 'string', `Packaged startup failed: ${JSON.stringify(address)}`);
    browser = await chromium.connectOverCDP(address, { timeout: 20000 });
    const context = browser.contexts()[0];
    const page = context.pages().find(p => p.url().startsWith('file:')) ?? await context.waitForEvent('page', { timeout: 30000 });
    page.setDefaultTimeout(20000);
    page.on('pageerror', error => console.log(`Packaged page error: ${error.message}`));
    try {
      await page.waitForFunction(() => window.roofroom?.getBootstrapStatus, undefined, { timeout: 30000, polling: 100 });
    } catch (error) {
      console.log('Preload diagnostics:', JSON.stringify({ pages: context.pages().map(p => p.url()), url: page.url(),
        api: await page.evaluate(() => typeof window.roofroom).catch(e => `eval:${e.message}`),
        text: await page.evaluate(() => document.body?.innerText.slice(0, 800)).catch(() => null) }));
      throw error;
    }
    assert.ok(page.url().includes('/Contents/Resources/app.asar/'));
    const bootstrap = await page.evaluate(() => window.roofroom.getBootstrapStatus());
    assert.equal(bootstrap.database.status, 'READY'); assert.equal(bootstrap.database.quick_check, 'ok');
    for (const value of Object.values(bootstrap.directories)) assert.ok(value.startsWith(`${qa.root}/`));
    report.application = await page.evaluate(() => window.roofroom.getApplicationInfo());
    assert.equal(report.application.architecture, 'arm64');
    report.bootstrap_database = bootstrap.database;

    // Actual configuration and Review of the three exact Search Terms periods (no Start; Review writes nothing).
    await page.getByRole('combobox', { name: 'Active Workspace', exact: true }).selectOption(workspace.workspace_id);
    await page.getByRole('button', { name: 'TASKS', exact: true }).click();
    await page.getByTestId('task-card').filter({ hasText: 'Google Ads — Search Terms (Explicit Period)' }).click();
    const review = page.getByRole('button', { name: 'Review Quick Run', exact: true });
    const startInput = page.getByLabel('Search Terms period start', { exact: true });
    const endInput = page.getByLabel('Search Terms period end', { exact: true });
    for (const period of PERIOD_TASKS) {
      await startInput.fill(period.startLabel); await endInput.fill(period.endLabel);
      const enabled = await review.isEnabled();
      const entry = { requested_start: period.startLabel, requested_end: period.endLabel, review_enabled: enabled, outcome: null };
      if (enabled) {
        await review.click();
        const outcome = await Promise.race([
          page.getByRole('button', { name: 'Start Run', exact: true }).waitFor().then(() => 'START_RUN_AVAILABLE'),
          page.getByText(/CONFIGURATION_REQUIRED|blocked|Blocked|not ready|requires/u).first().waitFor().then(() => 'BLOCKED_TEXT_VISIBLE'),
        ]).catch(() => 'NO_REVIEW_OUTCOME');
        entry.outcome = outcome;
        entry.visible_text = (await page.evaluate(() => document.body.innerText)).split('\n').filter(line => /period|Period|Review|Start|PENDING|CONFIGURATION|blocked|Blocked|Search Terms/u.test(line)).slice(0, 12);
        await page.getByRole('button', { name: /Back|Cancel|Edit/u }).first().click().catch(() => {});
      }
      report.review.push(entry);
    }

    console.log('REVIEW_RESULTS', JSON.stringify(report.review));
    report.run_detail = [];
    for (const seededRun of seeded) {
      await page.getByRole('button', { name: 'RUNS', exact: true }).click();
      const back = page.getByRole('button', { name: 'Back to Run History', exact: true });
      if (await back.count()) await back.click();
      await page.getByRole('button', { name: new RegExp(seededRun.run_id) }).click();
      await page.getByRole('heading', { name: 'Run Detail', exact: true }).waitFor();
      const state = await page.evaluate(id => window.roofroom.getDesktopRunState(id), seededRun.run_id);
      assert.equal(state.jobs.filter(j => j.accepted_artifact_id).length, seededRun.evidence.length);
      report.run_detail.push({ run_id: seededRun.run_id, jobs: state.jobs.map(j => ({ source_id: j.source_id, job_key: j.job_key,
        execution_status: j.execution_status, validation_status: j.validation_status })) });
    }
    await page.bringToFront();
    await page.screenshot({ path: path.join(qa.root, 'packaged-p0-google-ads.png') });
    report.screenshot = path.join(qa.root, 'packaged-p0-google-ads.png');

    if (manualExport) {
      // Manual acceptance: the operator chooses the folder in the packaged app, then quits normally from its menu.
      report.status = 'MANUAL_EXPORT_SESSION_STARTED';
      report.manual_export_parent = parent;
      report.manual_run_ids = seeded.map(s => s.run_id);
      fs.writeFileSync(path.join(qa.root, 'packaged-p0-google-ads-report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
      console.log(`MANUAL_EXPORT_PARENT=${parent}`);
      console.log(`MANUAL_RUN_IDS=${seeded.map(s => s.run_id).join(',')}`);
      console.log('Waiting for the packaged app to exit (normal Quit from the app menu).');
      const [code, signal] = await exited;
      quitVerified = true;
      const reopenedManual = new StateRepository(databasePath);
      try {
        for (const item of seeded) assert.deepEqual(reopenedManual.listJobs(item.run_id), item.jobs);
      } finally { reopenedManual.close(); }
      for (const [filename, digest] of immutable) assert.equal(sha(fs.readFileSync(filename)), digest);
      report.manual_session_exit = { code, signal };
      report.status = 'MANUAL_EXPORT_SESSION_ENDED';
      fs.writeFileSync(path.join(qa.root, 'packaged-p0-google-ads-report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    // Native export drives the macOS folder dialog through System Events (requires Accessibility for this terminal).
    report.exports = [];
    for (const seededRun of seeded) {
      await page.getByRole('button', { name: 'RUNS', exact: true }).click();
      const back = page.getByRole('button', { name: 'Back to Run History', exact: true });
      if (await back.count()) await back.click();
      await page.getByRole('button', { name: new RegExp(seededRun.run_id) }).click();
      await page.getByRole('heading', { name: 'Run Detail', exact: true }).waitFor();
      const clicked = page.getByRole('button', { name: 'Export All', exact: true }).click();
      await chooseFolder(child.pid, parent); await clicked;
      await page.getByText(`Raw evidence files: ${seededRun.evidence.length}`, { exact: true }).waitFor();
      const shown = (await page.evaluate(() => document.body.innerText)).split('\n').find(line => line.startsWith(parent));
      assert.ok(shown, 'Export directory must be shown by the packaged renderer');
      report.exports.push({ run_id: seededRun.run_id, directory: shown.trim(), raw_files: seededRun.evidence.length });
    }

    // Stop only this launcher-owned child; a native Quit requires the same blocked automation.
    child.kill('SIGTERM');
    let stopTimer;
    const stopped = await Promise.race([exited, new Promise((_, reject) => { stopTimer = setTimeout(() => reject(new Error('Launcher stop timed out')), 15000); })])
      .finally(() => clearTimeout(stopTimer));
    report.launcher_stop = { code: stopped[0], signal: stopped[1] };
    quitVerified = false;
    const reopened = new StateRepository(databasePath);
    try {
      for (const item of seeded) {
        assert.deepEqual(reopened.listJobs(item.run_id), item.jobs);
        for (const ev of item.evidence) assert.deepEqual(reopened.getArtifact(ev.artifact.artifact_id), ev.artifact);
      }
    } finally { reopened.close(); }
    report.sqlite_reopen_unchanged = true;
    for (const [filename, digest] of immutable) assert.equal(sha(fs.readFileSync(filename)), digest);
    report.raw_bytes_unchanged = true;
    report.status = 'PACKAGED_UI_REVIEW_AND_RUN_DETAIL_RECORDED';
    fs.writeFileSync(path.join(qa.root, 'packaged-p0-google-ads-report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
    console.log(JSON.stringify(report, null, 2));
  } finally {
    clearTimeout(startupTimer);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await browser?.close().catch(() => {}); log.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
