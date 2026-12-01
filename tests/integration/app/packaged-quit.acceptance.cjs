// Explicit isolated native Quit acceptance; reuses existing synthetic evidence.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { once } = require('node:events');
const { launchPackagedQa, expectedExecutable } = require('../../../scripts/qa/launch-packaged-qa.cjs');
const [buildRoot, candidateRoot, previousReport, reportDirectory] = process.argv.slice(2).map(value => path.resolve(value));
const { createPackagedQaRoot } = require(path.join(buildRoot, 'main/app/packaged-qa-isolation.js'));
const { StateRepository } = require(path.join(buildRoot, 'main/storage/state-repository.js'));
const { getDatabasePath } = require(path.join(buildRoot, 'main/storage/database.js'));
const command = promisify(execFile);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const read = file => JSON.parse(fs.readFileSync(file));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function inventory(root) {
  const files = {};
  const walk = directory => {
    for (const entry of fs.readdirSync(directory).sort()) {
      const file = path.join(directory, entry), stat = fs.lstatSync(file);
      assert.ok(!stat.isSymbolicLink() && (stat.isDirectory() || stat.isFile()), 'Disposable evidence must use regular paths');
      if (stat.isDirectory()) walk(file);
      else files[path.relative(root, file)] = sha(fs.readFileSync(file));
    }
  };
  walk(root); return files;
}
function records(database, runId) {
  const repository = new StateRepository(database);
  try {
    const run = repository.getRun(runId), jobs = repository.listJobs(runId);
    assert.ok(run && jobs.length === 4);
    const attempts = jobs.flatMap(job => repository.listAttempts(job.job_id));
    return { run, jobs, attempts, artifacts: jobs.flatMap(job => repository.listArtifacts(job.job_id)),
      validations: attempts.filter(attempt => attempt.validation_id).map(attempt => repository.getValidationSummary(attempt.validation_id)) };
  } finally { repository.close(); }
}
async function ownedProcesses(bundle) {
  const { stdout } = await command('/bin/ps', ['-axo', 'pid=,ppid=,command=']);
  return stdout.split('\n').flatMap(line => {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/u);
    return match && match[3].startsWith(`${bundle}/Contents/`) ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] }] : [];
  });
}
async function main() {
  const prior = read(previousReport), sourceRoot = prior.qa_root;
  assert.equal(path.dirname(sourceRoot), fs.realpathSync(os.tmpdir()));
  assert.match(path.basename(sourceRoot), /^roofroom-packaged-qa-[A-Za-z0-9]{6}$/u);
  assert.equal(fs.realpathSync(sourceRoot), sourceRoot);
  const sourceData = path.join(sourceRoot, 'user-data/app-data');
  const oldEvidence = inventory(path.join(sourceData, 'data/runs'));
  const oldExports = inventory(path.join(sourceRoot, 'export-output'));
  const raw = read(path.join(prior.results[0].directory, 'RAW_EVIDENCE.json'));
  const qa = createPackagedQaRoot(expectedExecutable(candidateRoot));
  const data = path.join(qa.root, 'user-data/app-data');
  fs.mkdirSync(data, { recursive: true });
  // Only the existing disposable database/evidence are reused; no acquisition.
  fs.cpSync(path.join(sourceData, 'database'), path.join(data, 'database'), { recursive: true });
  fs.cpSync(path.join(sourceData, 'data/runs'), path.join(data, 'data/runs'), { recursive: true });
  fs.cpSync(path.join(sourceRoot, 'export-output'), path.join(qa.root, 'export-output'), { recursive: true });
  assert.deepEqual(inventory(path.join(data, 'data/runs')), oldEvidence);
  assert.deepEqual(inventory(path.join(qa.root, 'export-output')), oldExports);
  const database = getDatabasePath({ database: path.join(data, 'database') });
  const before = records(database, raw.run_id);
  const bundle = path.resolve(path.dirname(expectedExecutable(candidateRoot)), '../..');
  assert.deepEqual(await ownedProcesses(bundle), [], 'Do not share a running candidate');
  const { child } = launchPackagedQa(buildRoot, candidateRoot, qa);
  const exited = once(child, 'exit');
  const log = fs.createWriteStream(path.join(qa.root, 'quit-runtime.log'), { mode: 0o600 });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => log.write(bytes));
  let quitVerified = false;
  try {
    // No CDP client/debugger attaches; actual native window/menu readiness gates Quit.
    await command('/usr/bin/osascript', ['-e', `tell application "System Events"
      repeat 200 times
        set matchingProcesses to (application processes whose unix id is ${child.pid})
        if (count of matchingProcesses) > 0 then
          set targetProcess to item 1 of matchingProcesses
          if (exists window 1 of targetProcess) and (exists menu bar item "RoofRoom Data Collector" of menu bar 1 of targetProcess) then exit repeat
        end if
        delay 0.1
      end repeat
      set matchingProcesses to (application processes whose unix id is ${child.pid})
      if (count of matchingProcesses) = 0 then error "Native application process did not register"
      set targetProcess to item 1 of matchingProcesses
      if not ((exists window 1 of targetProcess) and (exists menu bar item "RoofRoom Data Collector" of menu bar 1 of targetProcess)) then error "Native application did not become ready"
      set frontmost of targetProcess to true
    end tell`], { timeout: 25000 });
    const processesBefore = await ownedProcesses(bundle);
    assert.ok(processesBefore.some(process => process.pid === child.pid));
    const paths = read(path.join(qa.root, 'qa-paths.json'));
    for (const value of Object.values(paths.paths)) assert.ok(value.startsWith(`${qa.root}/`));
    const started = Date.now();
    await command('/usr/bin/osascript', ['-e', `tell application "System Events" to tell first application process whose unix id is ${child.pid}
      click menu bar item "RoofRoom Data Collector" of menu bar 1
      click menu item "Quit RoofRoom Data Collector" of menu 1 of menu bar item "RoofRoom Data Collector" of menu bar 1
    end tell`], { timeout: 10000 });
    let timer;
    const result = await Promise.race([exited, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Native Quit timed out')), 15000); })]).finally(() => clearTimeout(timer));
    assert.deepEqual(result, [0, null]);
    const exitMilliseconds = Date.now() - started;
    let remaining = await ownedProcesses(bundle);
    const deadline = Date.now() + 5000;
    while (remaining.length && Date.now() < deadline) { await pause(100); remaining = await ownedProcesses(bundle); }
    assert.deepEqual(remaining, [], 'Native Quit must leave no candidate application/helper processes');
    quitVerified = true;
    const after = records(database, raw.run_id);
    assert.deepEqual(after, before, 'Run, Job, Attempt, Artifact and Validation history must be unchanged');
    assert.deepEqual(inventory(path.join(data, 'data/runs')), oldEvidence);
    assert.deepEqual(inventory(path.join(qa.root, 'export-output')), oldExports);
    assert.deepEqual(inventory(path.join(sourceData, 'data/runs')), oldEvidence);
    assert.deepEqual(inventory(path.join(sourceRoot, 'export-output')), oldExports);
    const report = { status: 'DONE', native_quit_verified: true, exit_code: result[0], signal: result[1],
      exit_milliseconds: exitMilliseconds, debugger_attached: false, remaining_application_processes: remaining,
      processes_before: processesBefore, executable: expectedExecutable(candidateRoot), qa_root: qa.root, run_id: raw.run_id,
      evidence_file_count: Object.keys(oldEvidence).length, export_file_count: Object.keys(oldExports).length,
      history_preserved: true, native_evidence_and_metadata_preserved: true, existing_exports_preserved: true,
      records_before: before, records_after: after,
      acceptance_boundary: 'Existing synthetic multi-source Run and already-accepted exports reused; no collection, import or export executed.',
      unverified: ['Live provider acquisition', 'Installation into existing application path', 'Full release acceptance'] };
    fs.writeFileSync(path.join(reportDirectory, 'packaged-quit-acceptance.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ status: report.status, exit_milliseconds: exitMilliseconds, qa_root: qa.root,
      processes_remaining: remaining.length, evidence_file_count: report.evidence_file_count,
      export_file_count: report.export_file_count, history_preserved: true }, null, 2));
  } finally {
    if (!quitVerified && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    log.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
