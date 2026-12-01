// Electron runtime acceptance (isolated): the real main process, preload and IPC handlers run against a disposable --user-data-dir.
// Only a local Keyword Planner CSV dependency is used (no provider, no credential, no production data, no export).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const [isolatedRoot, cdpPort, workspaceId] = process.argv.slice(2);
const filesDir = path.join(isolatedRoot, 'files');
fs.mkdirSync(filesDir, { recursive: true });

const utf16le = (text) => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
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

const validBytes = Buffer.from(utf16le(observedShape));
const fileFor = (name, bytes) => { const file = path.join(filesDir, name); fs.writeFileSync(file, bytes); return file; };
const presetConfig = (filePath) => ({ sources: { 'google-keyword-planner-csv': { included: true, task_id: 'keyword-planner-manual-csv-import', file_path: filePath } } });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  const page = await (async () => {
    for (let i = 0; i < 60; i += 1) {
      const found = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('http://localhost:5173'));
      if (found) return found;
      await sleep(1000);
    }
    throw new Error('Electron renderer did not load');
  })();
  await page.waitForFunction(() => typeof window.roofroom === 'object', null, { timeout: 60000 });

  // Each IPC call returns { ok, value } or { ok:false, error } so that main-process rejections are asserted as data.
  const ipc = (name, ...args) => page.evaluate(async ([fn, callArgs]) => {
    try { return { ok: true, value: JSON.parse(JSON.stringify(await window.roofroom[fn](...callArgs)) ?? 'null') }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  }, [name, args]);
  const must = async (name, ...args) => { const r = await ipc(name, ...args); assert.equal(r.ok, true, `${name} failed: ${r.error}`); return r.value; };

  const evidence = {};
  const createPreset = (name, filePath) => must('createDesktopPreset', { workspace_id: workspaceId, preset_name: name, reusable_configuration: presetConfig(filePath) });
  const reviewPreset = async (preset) => {
    const draft = await must('createDesktopDraft', { workspace_id: workspaceId, origin: { kind: 'SAVED_PRESET', preset_id: preset.preset_id } });
    return { draft, review: await must('reviewDesktopDraft', draft) };
  };

  // 1. Ready preset: IPC Review → IPC Start → main-process execution → persisted Run state.
  const readyFile = fileFor('kwp-ready.csv', validBytes);
  const ready = await createPreset('Electron KWP ready', readyFile);
  const readyReview = await reviewPreset(ready);
  assert.equal(readyReview.review.can_start, true, JSON.stringify(readyReview.review.planning_blocking_reasons ?? readyReview.review.blocking_sources));
  assert.equal(readyReview.review.job_count, 1);
  const identity = readyReview.review.reviewed_draft.resolved_configuration.sources['google-keyword-planner-csv'].file_evidence;
  assert.equal(identity.byte_size, validBytes.byteLength);
  const started = await must('startDesktopDraft', readyReview.review.reviewed_draft);
  assert.ok(started.run && started.run.run_id, 'Start returns a persisted Run');
  let state;
  for (let i = 0; i < 120; i += 1) {
    state = await must('getDesktopRunState', started.run.run_id);
    if (state.jobs.every((job) => job.execution_status !== 'PENDING' && job.execution_status !== 'RUNNING' && job.execution_status !== 'VALIDATING')) break;
    await sleep(500);
  }
  assert.equal(state.jobs.length, 1, 'configured Job persisted');
  evidence.ready = { run_id: started.run.run_id, run_status: state.run.run_status, jobs: state.jobs.map((j) => ({ job_key: j.job_key, execution_status: j.execution_status, validation_status: j.validation_status, attempts: j.attempt_count, accepted_artifact_id: j.accepted_artifact_id })) };
  assert.ok(state.jobs[0].attempt_count >= 1, 'the Job executed in the main process');
  assert.notEqual(state.jobs[0].execution_status, 'PENDING');

  // 2. Changed after Review: the main process refuses Start and reserves nothing.
  const changedFile = fileFor('kwp-changed.csv', validBytes);
  const changed = await createPreset('Electron KWP changed after review', changedFile);
  const runsBeforeRefusal = await must('listDesktopRuns', workspaceId);
  const changedReview = await reviewPreset(changed);
  assert.equal(changedReview.review.can_start, true);
  fs.writeFileSync(changedFile, Buffer.from(utf16le(observedShape.replace('sample plant', 'changed plant'))));
  const refused = await ipc('startDesktopDraft', changedReview.review.reviewed_draft);
  assert.equal(refused.ok, false, 'changed file must be refused by the main process');
  assert.match(refused.error, /changed after Review/u);
  const runsAfterRefusal = await must('listDesktopRuns', workspaceId);
  assert.equal(runsAfterRefusal.length, runsBeforeRefusal.length, 'no Run reserved for the refused Start');
  evidence.changed = { refused: refused.error };

  // 3. Missing file: Review is blocked by the main process with a named reason; the unreviewed Start is refused too.
  const missing = await createPreset('Electron KWP missing', path.join(filesDir, 'does-not-exist.csv'));
  const missingReview = await reviewPreset(missing);
  assert.equal(missingReview.review.can_start, false);
  assert.equal(missingReview.review.reviewed_draft, null);
  assert.match(missingReview.review.planning_blocking_reasons.join(' '), /google-keyword-planner-csv file unavailable/u);
  const forcedStart = await ipc('startDesktopDraft', missingReview.draft);
  assert.equal(forcedStart.ok, false, 'blocked preset cannot Start from its unreviewed draft');
  assert.match(forcedStart.error, /Run cannot start/u);
  evidence.missing = { reason: missingReview.review.planning_blocking_reasons[0] };

  // 4. Incomplete preset (no file selected): blocked in the main process.
  const incomplete = await createPreset('Electron KWP incomplete', null);
  const incompleteReview = await reviewPreset(incomplete);
  assert.equal(incompleteReview.review.can_start, false);
  assert.equal((await ipc('startDesktopDraft', incompleteReview.draft)).ok, false);

  // 5. Persisted presets are unchanged by execution and by refusals.
  const presets = await must('getDesktopPresets', workspaceId);
  const readBack = presets.find((p) => p.preset_id === ready.preset_id);
  assert.deepEqual(readBack.reusable_configuration, presetConfig(readyFile));

  console.log('PASS electron runtime (isolated): IPC Review and Start executed one configured Keyword Planner CSV Job in the main process; changed-after-Review Start refused with no Run; missing file blocked Review and refused forced Start; incomplete preset refused; persisted presets unchanged');
  console.log(JSON.stringify(evidence));
  await browser.close();
})().catch((error) => { console.error('ELECTRON ACCEPTANCE FAILED', error); process.exitCode = 1; });
