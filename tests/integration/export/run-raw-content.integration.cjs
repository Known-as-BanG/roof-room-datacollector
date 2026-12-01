const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { zipSync, strToU8 } = require('fflate');
const [buildRoot, workRoot] = process.argv.slice(2);
const load = (file) => require(path.join(buildRoot, file));
const { StorageManager } = load('main/storage/storage-manager.js');
const { ProductionDataPackageLoader } = load('main/export/production-data-package-loader.js');
const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const nativeJson = Buffer.from('[ { "rows": [{ "keys": ["ficus"], "clicks": 0, "impressions": 4, "ctr": 0, "position": 2 }], "responseAggregationType": "byProperty" } ]\r\n');
const csv = Buffer.from('\ufefforder;amount\r\nanon-1;001,90\r\nanon-1;001,90\r\n');
const xml = Buffer.from('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://bitkimark.com/ficus</loc></url></urlset>\r\n');
const xlsx = Buffer.from(zipSync({
  'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Ikas Excel File"/></sheets></workbook>'),
  'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="str"><v>Product ID</v></c><c r="B1" t="str"><v>Variant ID</v></c><c r="C1" t="str"><v>Product title</v></c></row><row r="2"><c r="A2" t="str"><v>p1</v></c><c r="B2" t="str"><v>v1</v></c><c r="C2" t="str"><v>Ficus</v></c></row></sheetData></worksheet>'),
}));
const specs = [
  ['google-search-console-query', 'query-a', 'native.json', nativeJson, {}],
  ['google-search-console-query', 'query-b', 'other.json', Buffer.from('[{"rows":[]}]\n'), {}, 'NO_DATA'],
  ['current-orders-csv', 'orders', 'orders.csv', csv, {}],
  ['bitkimark-sitemap', 'sitemap', 'sitemap.xml', xml, { requested_url: 'https://bitkimark.com/sitemap.xml', expected_host: 'bitkimark.com', parent_sitemap_url: null }],
  ['ikas-products', 'products', 'products.xlsx', xlsx, {}, 'LOW_DATA'],
];

async function fixture(t, name, entries = specs) {
  const selectedRoot = path.join(workRoot, name);
  fs.mkdirSync(selectedRoot, { recursive: true });
  const root = fs.realpathSync(selectedRoot);
  const directories = { app_data_root: root, data: path.join(root, 'data'), runs: path.join(root, 'data/runs') };
  const storage = new StorageManager(directories);
  const runs = new Map(), jobs = [], artifacts = new Map(), attempts = [], validations = new Map();
  const run = { run_id: 'rr_20261027T100000000Z_abcdef', workspace_id: 'ws_export', run_status: 'COMPLETED_WITH_WARNINGS', selected_sources: [...new Set(entries.map(s => s[0]))] };
  runs.set(run.run_id, run);
  for (const [i, [source, key, filename, bytes, context, status = 'VALID']] of entries.entries()) {
    const job_id = `job_${i}`, artifact_id = `artifact_${i}`, validation_id = `validation_${i}`;
    const stored = await storage.persistRawArtifact({ run_id: run.run_id, source_id: source, attempt_number: 2, preferred_filename: filename, media_type: 'application/octet-stream', bytes });
    jobs.push({ job_id, run_id: run.run_id, source_id: source, job_key: key, source_context: context, execution_status: 'COMPLETED', validation_status: status, accepted_artifact_id: artifact_id, attempt_count: 2 });
    artifacts.set(artifact_id, { ...stored, artifact_id, run_id: run.run_id, job_id, source_id: source, attempt_number: 2, artifact_kind: 'RAW_SOURCE_FILE', artifact_state: status === 'VALID' ? 'ACCEPTED' : 'ACCEPTED_WITH_WARNING', created_at: '2026-10-27T10:00:00.000Z' });
    attempts.push({ attempt_id: `${job_id}__attempt_1`, job_id, attempt_number: 1, execution_status: 'FAILED', candidate_artifact_id: null, validation_id: null, error_code: 'TRANSPORT_FAILED' });
    attempts.push({ attempt_id: `${job_id}__attempt_2`, job_id, attempt_number: 2, execution_status: 'COMPLETED', candidate_artifact_id: artifact_id, validation_id, error_code: null });
    validations.set(validation_id, { validation_id, run_id: run.run_id, job_id, artifact_id, validation_status: status, checks_failed: 0 });
  }
  const repository = { getRun: id => runs.get(id) ?? null, listJobs: id => jobs.filter(j => j.run_id === id), getArtifact: id => artifacts.get(id) ?? null,
    listAttempts: id => attempts.filter(a => a.job_id === id), getValidationSummary: id => validations.get(id) ?? null, listIncompleteRuns: () => [] };
  const loader = new ProductionDataPackageLoader(repository, storage);
  const controller = new DesktopMultiSourceController({ repository, application_version: 'test', readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) },
    package_directory: directories.runs, load_datasets: id => loader.loadRunDatasets(id), load_export: id => loader.loadRunExport(id) });
  const snapshot = () => JSON.stringify({ runs: [...runs], jobs, artifacts: [...artifacts], attempts, validations: [...validations] });
  return { root, storage, run, runs, jobs, artifacts, attempts, validations, repository, loader, controller, snapshot };
}
const readJson = p => JSON.parse(fs.readFileSync(p));

test('general Run export copies every native file byte-for-byte with its accepted lineage and keeps normalized rows separate', async t => {
  const f = await fixture(t, 'native');
  const before = f.snapshot();
  const result = await f.controller.exportRun(f.run.run_id, 'ALL');
  const raw = readJson(path.join(result.export_directory, 'RAW_EVIDENCE.json'));
  assert.equal(raw.files.length, 5);
  assert.match(raw.snapshot_id, /^[a-f0-9]{64}$/);
  assert.equal(raw.snapshot_id, readJson(path.join(result.export_directory, 'MANIFEST.json')).snapshot_id);
  for (const [i, entry] of raw.files.entries()) {
    const bytes = fs.readFileSync(path.join(result.export_directory, entry.relative_path));
    assert.deepEqual(bytes, specs[i][3]);
    assert.equal(entry.sha256, sha(specs[i][3]));
    assert.equal(entry.run_id, f.run.run_id);
    assert.equal(entry.job_id, `job_${i}`);
    assert.equal(entry.attempt_id, `job_${i}__attempt_2`);
    assert.equal(entry.artifact_id, `artifact_${i}`);
    assert.equal(entry.validation_id, `validation_${i}`);
    assert.equal(entry.filename, f.artifacts.get(entry.artifact_id).filename);
  }
  const index = readJson(path.join(result.export_directory, 'DATASETS.json'));
  const current = index.find(e => e.job_key === 'query-a');
  assert.equal(readJson(path.join(result.export_directory, current.filename))[0].clicks, 0);
  const empty = index.find(e => e.job_key === 'query-b');
  assert.deepEqual(readJson(path.join(result.export_directory, empty.filename)), []);
  assert.equal(raw.files.find(e => e.job_key === 'query-b').validation_status, 'NO_DATA');
  assert.equal(raw.files.find(e => e.job_key === 'products').validation_status, 'LOW_DATA');
  assert.equal(f.snapshot(), before);
  for (const [i, job] of f.jobs.entries()) assert.deepEqual(fs.readFileSync(f.storage.resolveRunRelativePath(job.run_id, f.artifacts.get(job.accepted_artifact_id).relative_path)), specs[i][3]);
  await assert.rejects(f.controller.exportRun(f.run.run_id, 'ALL'), /exist|overwrite/i);
});

test('accepted native evidence survives an unavailable normalizer without claiming normalized or specialized package completeness', async t => {
  const bytes = Buffer.from('{ "providerNativeSnapshot": [1, null, 0] }\r\n');
  const f = await fixture(t, 'unsupported', [['google-ads-configuration', 'settings', 'settings.json', bytes, { dataset_type: 'CAMPAIGN_SETTINGS' }]]);
  const result = await f.controller.exportRun(f.run.run_id, 'ALL');
  const raw = readJson(path.join(result.export_directory, 'RAW_EVIDENCE.json'));
  assert.deepEqual(fs.readFileSync(path.join(result.export_directory, raw.files[0].relative_path)), bytes);
  assert.equal(raw.files[0].normalization_status, 'UNAVAILABLE');
  assert.deepEqual(readJson(path.join(result.export_directory, 'DATASETS.json')), []);
});

test('failed/missing Jobs never create raw files and both modes keep collection status truthful', async t => {
  const f = await fixture(t, 'missing', [specs[0]]);
  f.jobs.push({ job_id: 'failed', run_id: f.run.run_id, source_id: 'google-search-console-query', job_key: 'failed', execution_status: 'FAILED', validation_status: 'NOT_RUN', accepted_artifact_id: null });
  f.jobs.push({ job_id: 'missing', run_id: f.run.run_id, source_id: 'google-search-console-query', job_key: 'missing', execution_status: 'CANCELLED', validation_status: 'NOT_RUN', accepted_artifact_id: null });
  for (const mode of ['ALL', 'SUCCESSFUL_ONLY']) {
    const result = await f.controller.exportRun(f.run.run_id, mode);
    const raw = readJson(path.join(result.export_directory, 'RAW_EVIDENCE.json'));
    assert.deepEqual(raw.files.map(e => e.job_key), ['query-a']);
    assert.equal(raw.jobs.length, 3);
    assert.equal(readJson(path.join(result.export_directory, 'MANIFEST.json')).collection_status, 'INCOMPLETE');
    assert.equal(readJson(path.join(result.export_directory, 'FAILURES.json')).length, mode === 'ALL' ? 2 : 0);
  }
});

test('separate Runs never borrow accepted files from each other', async t => {
  const f = await fixture(t, 'runs', [specs[0]]);
  const second = { ...f.run, run_id: 'rr_20261027T110000000Z_fedcba' };
  f.runs.set(second.run_id, second);
  f.jobs.push({ ...f.jobs[0], job_id: 'foreign', run_id: second.run_id, accepted_artifact_id: 'foreign-artifact' });
  const otherBytes = Buffer.from('[{"rows":[{"keys":["monstera"],"clicks":9,"impressions":90,"ctr":0.1,"position":1}]}]\r\n');
  const stored = await f.storage.persistRawArtifact({ run_id: second.run_id, source_id: 'google-search-console-query', attempt_number: 1, preferred_filename: 'native.json', media_type: 'application/json', bytes: otherBytes });
  f.artifacts.set('foreign-artifact', { ...f.artifacts.get('artifact_0'), ...stored, artifact_id: 'foreign-artifact', job_id: 'foreign', run_id: second.run_id, attempt_number: 1 });
  f.attempts.push({ attempt_id: 'foreign-attempt', job_id: 'foreign', attempt_number: 1, execution_status: 'COMPLETED', candidate_artifact_id: 'foreign-artifact', validation_id: 'foreign-validation', error_code: null });
  f.validations.set('foreign-validation', { ...f.validations.get('validation_0'), validation_id: 'foreign-validation', job_id: 'foreign', run_id: second.run_id, artifact_id: 'foreign-artifact' });
  const result = await f.controller.exportRun(f.run.run_id, 'ALL');
  const raw = readJson(path.join(result.export_directory, 'RAW_EVIDENCE.json'));
  assert.deepEqual(raw.files.map(e => e.artifact_id), ['artifact_0']);
  assert.deepEqual(fs.readFileSync(path.join(result.export_directory, raw.files[0].relative_path)), nativeJson);
  const other = await f.controller.exportRun(second.run_id, 'ALL');
  const otherRaw = readJson(path.join(other.export_directory, 'RAW_EVIDENCE.json'));
  assert.equal(otherRaw.run_id, second.run_id);
  assert.deepEqual(otherRaw.files.map(e => e.artifact_id), ['foreign-artifact']);
  assert.deepEqual(fs.readFileSync(path.join(other.export_directory, otherRaw.files[0].relative_path)), otherBytes);
});

test('corrected raw export leaves a previously generated normalized-only package unchanged', async t => {
  const f = await fixture(t, 'legacy', [specs[0]]);
  const legacy = path.join(f.root, 'data/runs', f.run.run_id, 'exports/all');
  fs.mkdirSync(legacy, { recursive: true });
  const oldReceipt = Buffer.from('{"package_version":1,"legacy":true}\n');
  fs.writeFileSync(path.join(legacy, 'MANIFEST.json'), oldReceipt);
  const result = await f.controller.exportRun(f.run.run_id, 'ALL');
  assert.notEqual(result.export_directory, legacy);
  assert.deepEqual(fs.readFileSync(path.join(legacy, 'MANIFEST.json')), oldReceipt);
  const raw = readJson(path.join(result.export_directory, 'RAW_EVIDENCE.json'));
  assert.deepEqual(fs.readFileSync(path.join(result.export_directory, raw.files[0].relative_path)), nativeJson);
});

test('changed bytes or inconsistent accepted lineage fail before publishing an export', async t => {
  for (const corrupt of ['bytes', 'validation', 'attempt', 'ownership', 'missing-artifact']) {
    const f = await fixture(t, corrupt, [specs[0]]);
    if (corrupt === 'bytes') fs.appendFileSync(f.storage.resolveRunRelativePath(f.run.run_id, f.artifacts.get('artifact_0').relative_path), 'tampered');
    if (corrupt === 'validation') f.validations.get('validation_0').artifact_id = 'wrong';
    if (corrupt === 'attempt') f.attempts[1].candidate_artifact_id = 'wrong';
    if (corrupt === 'ownership') f.artifacts.get('artifact_0').run_id = 'foreign';
    if (corrupt === 'missing-artifact') f.jobs[0].accepted_artifact_id = null;
    await assert.rejects(f.controller.exportRun(f.run.run_id, 'ALL'), /integrity|artifact|accepted|identity|provenance/i);
    assert.equal(fs.existsSync(path.join(f.root, 'data/runs', f.run.run_id, 'exports/raw/all')), false);
  }
});

test('changed snapshots, symbolic raw paths and unsafe output names fail closed', async t => {
  for (const corrupt of ['snapshot', 'symlink', 'filename', 'metadata']) {
    const f = await fixture(t, corrupt, [specs[0]]);
    const artifact = f.artifacts.get('artifact_0');
    if (corrupt === 'snapshot') {
      let reads = 0;
      f.repository.listAttempts = id => {
        if (++reads === 2) f.attempts[1].validation_id = null;
        return f.attempts.filter(a => a.job_id === id);
      };
    }
    if (corrupt === 'symlink') {
      const filename = f.storage.resolveRunRelativePath(f.run.run_id, artifact.relative_path);
      fs.renameSync(filename, `${filename}.original`);
      fs.symlinkSync(`${filename}.original`, filename);
    }
    if (corrupt === 'filename') artifact.filename = '../escape.json';
    if (corrupt === 'metadata') {
      const filename = f.storage.resolveRunRelativePath(f.run.run_id, 'google-search-console-query/metadata/query-a.attempt_2.metadata.json');
      fs.writeFileSync(filename, JSON.stringify({ schema_version: 2, run_id: 'wrong' }));
    }
    await assert.rejects(f.controller.exportRun(f.run.run_id, 'ALL'), /changed|symbolic|unsafe|metadata/i);
    assert.equal(fs.existsSync(path.join(f.root, 'data/runs', f.run.run_id, 'exports/raw/all')), false);
  }
});
