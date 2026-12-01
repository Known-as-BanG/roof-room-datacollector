// Explicit disposable packaged acceptance; never part of routine provider tests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const fixture = require('./collector-v1-integration-fixture.cjs');
const { launchPackagedQa, expectedExecutable } = require('../../../scripts/qa/launch-packaged-qa.cjs');
const [buildRoot, artifactRoot] = process.argv.slice(2);
const load = name => require(path.join(buildRoot, name));
const { createPackagedQaRoot } = load('main/app/packaged-qa-isolation.js');
const { createRunExportFolderName } = load('main/export/data-package-exporter.js');
const { StateRepository } = load('main/storage/state-repository.js');
const { getDatabasePath } = load('main/storage/database.js');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = p => JSON.parse(fs.readFileSync(p));
const command = promisify(execFile);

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

async function main() {
  const qa = createPackagedQaRoot(expectedExecutable(artifactRoot));
  const f = await fixture(buildRoot, path.join(qa.root, 'user-data/app-data'));
  const expected = f.evidence;
  const beforeRun = structuredClone(f.run), beforeJobs = structuredClone(f.jobs);
  const immutableFiles = new Map();
  for (const entry of expected) {
    for (const relative of [entry.artifact.relative_path, `${entry.job.source_id}/metadata/${entry.job.job_key}.metadata.json`]) {
      const filename = f.storage.resolveRunRelativePath(f.run.run_id, relative);
      immutableFiles.set(filename, sha(fs.readFileSync(filename)));
    }
  }
  f.close();
  const parent = path.join(qa.root, 'export-output'); fs.mkdirSync(parent);
  const exportsRoot = path.join(parent, createRunExportFolderName(beforeRun), 'exports');
  const legacy = path.join(exportsRoot, 'all'); fs.mkdirSync(legacy, { recursive: true });
  const legacyBytes = Buffer.from('{"legacy_normalized_only":true}\n');
  fs.writeFileSync(path.join(legacy, 'MANIFEST.json'), legacyBytes);
  console.log(`QA_ROOT=${qa.root}`);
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
  try {
    const address = await Promise.race([endpoint, exited.then(([code, signal]) => ({ code, signal }))]);
    clearTimeout(startupTimer);
    assert.equal(typeof address, 'string', `Packaged startup failed: ${JSON.stringify(address)}`);
    browser = await chromium.connectOverCDP(address, { timeout: 20000 });
    const context = browser.contexts()[0];
    const page = context.pages().find(p => p.url().startsWith('file:')) ?? await context.waitForEvent('page', { timeout: 30000 });
    page.setDefaultTimeout(20000);
    await page.waitForFunction(() => window.roofroom?.getBootstrapStatus, undefined, { timeout: 30000, polling: 100 });
    assert.ok(page.url().includes('/Contents/Resources/app.asar/'));
    const bootstrap = await page.evaluate(() => window.roofroom.getBootstrapStatus());
    assert.equal(bootstrap.database.status, 'READY'); assert.equal(bootstrap.database.quick_check, 'ok');
    for (const value of Object.values(bootstrap.directories)) assert.ok(value.startsWith(`${qa.root}/`));
    const application = await page.evaluate(() => window.roofroom.getApplicationInfo());
    assert.equal(application.version, '1.0.0'); assert.equal(application.architecture, 'arm64');
    await page.getByRole('combobox', { name: 'Active Workspace', exact: true }).selectOption(f.workspace.workspace_id);
    await page.getByRole('button', { name: 'RUNS', exact: true }).click();
    await page.getByRole('button', { name: new RegExp(beforeRun.run_id) }).click();
    await page.getByRole('heading', { name: 'Run Detail', exact: true }).waitFor();
    const state = await page.evaluate(id => window.roofroom.getDesktopRunState(id), beforeRun.run_id);
    assert.equal(state.jobs.filter(j => j.accepted_artifact_id).length, 3);
    assert.equal(state.jobs.find(j => j.source_id === 'google-ads-change-history').validation_status, 'ERROR_NOT_DATA');
    const results = [];
    for (const mode of ['ALL', 'SUCCESSFUL_ONLY']) {
      const name = mode === 'ALL' ? 'Export All' : 'Export Successful Only';
      const clicked = page.getByRole('button', { name, exact: true }).click();
      await chooseFolder(child.pid, parent); await clicked;
      await page.getByText('Raw evidence files: 3', { exact: true }).waitFor();
      await page.getByText('Normalized dataset files: 2', { exact: true }).waitFor();
      const directory = path.join(exportsRoot, 'raw', mode.toLowerCase());
      await page.getByText(directory, { exact: true }).waitFor();
      const manifest = read(path.join(directory, 'MANIFEST.json'));
      const raw = read(path.join(directory, 'RAW_EVIDENCE.json'));
      const datasets = read(path.join(directory, 'DATASETS.json'));
      assert.equal(manifest.collection_status, 'INCOMPLETE'); assert.equal(raw.files.length, 3);
      assert.equal(raw.jobs.length, 4); assert.equal(raw.snapshot_id, manifest.snapshot_id);
      assert.ok(raw.files.every(entry => entry.source_id !== 'google-ads-change-history'));
      for (const entry of raw.files) {
        const original = expected.find(item => item.artifact.artifact_id === entry.artifact_id);
        const bytes = fs.readFileSync(path.join(directory, entry.relative_path));
        assert.deepEqual(bytes, original.bytes); assert.equal(sha(bytes), original.artifact.sha256);
        assert.equal(entry.run_id, beforeRun.run_id); assert.equal(entry.job_id, original.job.job_id);
        assert.equal(entry.attempt_id, original.attempt.attempt_id); assert.equal(entry.validation_id, original.validation.validation_id);
      }
      assert.equal(datasets.length, 2);
      for (const dataset of datasets) {
        const rows = read(path.join(directory, dataset.filename));
        assert.equal(rows.length, 1); assert.equal(rows[0].biddable, null);
      }
      const receiptBytes = fs.readFileSync(path.join(directory, 'RAW_EVIDENCE.json'));
      const again = page.getByRole('button', { name, exact: true }).click();
      await chooseFolder(child.pid, parent); await again;
      await page.waitForFunction(() => document.body.innerText.includes('Data Package export exists; refusing overwrite'), undefined, { polling: 100, timeout: 20000 });
      assert.deepEqual(fs.readFileSync(path.join(directory, 'RAW_EVIDENCE.json')), receiptBytes);
      console.log(`PASS packaged ${mode}: native bytes/provenance, null goals and overwrite refusal`);
      results.push({ mode, directory, raw_file_count: raw.files.length, normalized_file_count: datasets.length });
    }
    assert.deepEqual(fs.readFileSync(path.join(legacy, 'MANIFEST.json')), legacyBytes);
    for (const [filename, digest] of immutableFiles) assert.equal(sha(fs.readFileSync(filename)), digest);
    await page.bringToFront();
    await page.screenshot({ path: path.join(qa.root, 'integrated-package.png') });
    console.log('Checking normal application menu Quit');
    await command('/usr/bin/osascript', ['-e', `tell application "System Events" to tell first application process whose unix id is ${child.pid}
      set frontmost to true
      delay 0.4
      click menu item "Quit RoofRoom Data Collector" of menu 1 of menu bar item "RoofRoom Data Collector" of menu bar 1
    end tell`], { timeout: 10000 });
    let quitTimer;
    const stopTimer = new Promise((_, reject) => { quitTimer = setTimeout(() => reject(new Error('Normal application Quit timed out')), 15000); });
    const [exitCode, signal] = await Promise.race([exited, stopTimer]).finally(() => clearTimeout(quitTimer));
    assert.equal(exitCode, 0); assert.equal(signal, null); quitVerified = true;
    const reopened = new StateRepository(getDatabasePath(f.directories));
    try {
      assert.deepEqual(reopened.getRun(beforeRun.run_id), beforeRun);
      assert.deepEqual(reopened.listJobs(beforeRun.run_id), beforeJobs);
      for (const item of expected) {
        assert.deepEqual(reopened.getArtifact(item.artifact.artifact_id), item.artifact);
        assert.deepEqual(reopened.listAttempts(item.job.job_id)[0], item.attempt);
        assert.deepEqual(reopened.getValidationSummary(item.validation.validation_id), item.validation);
      }
    } finally { reopened.close(); }
    const report = { status: 'PACKAGED_THREE_FIXES_ACCEPTED', application, executable: expectedExecutable(artifactRoot),
      qa_root: qa.root, run_id: beforeRun.run_id, results, legacy_preserved: true, history_preserved: true,
      normal_quit_verified: quitVerified, source_requests: f.calls,
      acceptance_boundary: 'Mock-source Core lifecycle seeded disposable evidence; actual packaged renderer, IPC, goal normalization and raw exports verified.',
      unverified: ['Live provider acquisition', 'Installation into current application path'] };
    fs.writeFileSync(path.join(artifactRoot, 'verification/packaged-acceptance.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    clearTimeout(startupTimer);
    if (!quitVerified && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    if (!quitVerified && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await browser?.close().catch(() => {}); log.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
