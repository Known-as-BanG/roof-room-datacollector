const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const [buildRoot, workRoot] = process.argv.slice(2);
const load = (file) => require(path.join(buildRoot, file));
const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');
const { createProductionCollectionRuntime } = load('main/app/production-collection-runtime.js');
const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
const { StateRepository } = load('main/storage/state-repository.js');
const { StorageManager } = load('main/storage/storage-manager.js');
const { ProductionDataPackageLoader } = load('main/export/production-data-package-loader.js');
const SOURCE = 'current-orders-csv';
const TASK = 'current-orders-csv-import';
const original = Buffer.from('\ufefforder_ref;item;amount\r\nanon-1;"plant;\r\nlarge";001,90\r\nanon-1;"plant;\r\nlarge";001,90\r\n', 'utf8');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function setup(name, t) {
  const root = path.join(workRoot, name);
  const directories = Object.fromEntries(['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads'].map((key) => [key, path.join(root, key)]));
  directories.app_data_root = root;
  directories.runs = path.join(directories.data, 'runs');
  for (const directory of Object.values(directories)) fs.mkdirSync(directory, { recursive: true });
  assert.equal(initializeDatabase(directories).status, 'READY');
  let repository = new StateRepository(getDatabasePath(directories));
  t.after(() => repository.close());
  const workspace = repository.createWorkspace({ workspace_name: name });
  const storage = new StorageManager(directories);
  const controller = () => new DesktopMultiSourceController({
    repository, application_version: 'test',
    readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) },
    package_directory: directories.runs,
    load_datasets: (runId) => new ProductionDataPackageLoader(repository, storage).loadRunDatasets(runId),
  });
  const draft = (config, workspaceId = workspace.workspace_id) => ({
    workspace_id: workspaceId, origin: { kind: 'BLANK' }, source_cards: [],
    reusable_configuration: { sources: { [SOURCE]: { included: true, task_id: TASK, ...config } } },
  });
  const collect = async (config, presetDraft = draft(config)) => {
    const review = await controller().reviewDraft(presetDraft);
    assert.equal(review.can_start, true);
    if (Object.keys(presetDraft.reusable_configuration.sources).length === 1) assert.ok(review.reviewed_draft, 'Single-source orders must have a frozen native Start artifact');
    assert.equal(review.job_count, Object.keys(presetDraft.reusable_configuration.sources).length);
    const state = await controller().startDraft(review.reviewed_draft ?? presetDraft);
    const runtime = createProductionCollectionRuntime({ repository, directories, bitkimarkFetcher: async () => new Response('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://bitkimark.com/example</loc></url></urlset>', { headers: { 'content-type': 'application/xml' } }), credentialStore: { readCredential: async () => { throw new Error('No credentials permitted'); } }, googleTrendsSource: { id: 'google-trends' } });
    await runtime.orchestrator.runUntilBlocked(state.run.run_id);
    return repository.listJobs(state.run.run_id).find((job) => job.source_id === SOURCE);
  };
  return { root, directories, workspace, storage, controller, draft, collect,
    repo: () => repository,
    restart: () => { repository.close(); repository = new StateRepository(getDatabasePath(directories)); },
    rawPath: (artifact) => storage.resolveRunRelativePath(artifact.run_id, artifact.relative_path),
  };
}

test('orders: exact import, immutable history, restart, accepted preset reuse and combined raw delivery', async (t) => {
  const env = setup('lifecycle', t);
  const selectedPath = path.join(env.root, 'anonymized-orders.csv');
  fs.writeFileSync(selectedPath, original);
  const first = await env.collect({ file_path: selectedPath });
  assert.equal(first.execution_status, 'COMPLETED');
  assert.equal(first.validation_status, 'VALID');
  const artifact = env.repo().getArtifact(first.accepted_artifact_id);
  assert.equal(artifact.sha256, hash(original));
  assert.equal(artifact.filename, 'anonymized-orders.csv');
  assert.deepEqual(fs.readFileSync(env.rawPath(artifact)), original);
  const history = env.repo().listArtifacts(first.job_id);
  const metadataPath = path.join((await env.storage.ensureRunSourceDirectories(first.run_id, SOURCE)).metadata, 'current-orders-csv.metadata.json');
  const metadataBytes = fs.readFileSync(metadataPath);
  const metadata = JSON.parse(metadataBytes);
  assert.match(JSON.stringify(metadata), /original_filename/);
  assert.match(JSON.stringify(metadata), /imported_at/);
  assert.match(JSON.stringify(metadata), /FILE_IMPORT/);
  const firstAttempts = env.repo().listAttempts(first.job_id);
  const reusable = env.draft({ accepted_import_artifact_id: artifact.artifact_id }).reusable_configuration;
  reusable.sources['bitkimark-sitemap'] = { included: true, task_id: 'bitkimark-sitemap', sitemaps: [{ requested_url: 'https://bitkimark.com/sitemap.xml', expected_host: 'bitkimark.com', parent_sitemap_url: null }] };
  const preset = await env.controller().createPreset({ workspace_id: env.workspace.workspace_id, preset_name: 'Orders retained', reusable_configuration: reusable });
  fs.unlinkSync(selectedPath);
  env.restart();
  const presetDraft = await env.controller().createDraft({ workspace_id: env.workspace.workspace_id, origin: { kind: 'SAVED_PRESET', preset_id: preset.preset_id } });
  assert.equal(presetDraft.reusable_configuration.sources[SOURCE].accepted_import_artifact_id, artifact.artifact_id);
  const review = await env.controller().reviewDraft(presetDraft);
  assert.equal(review.can_start, true);
  const second = await env.collect(presetDraft.reusable_configuration.sources[SOURCE], presetDraft);
  assert.equal(second.execution_status, 'COMPLETED');
  const copied = env.repo().getArtifact(second.accepted_artifact_id);
  assert.notEqual(copied.artifact_id, artifact.artifact_id);
  assert.deepEqual(fs.readFileSync(env.rawPath(copied)), original);
  assert.deepEqual(env.repo().getArtifact(artifact.artifact_id), artifact);
  assert.deepEqual(env.repo().listAttempts(first.job_id), firstAttempts);
  assert.deepEqual(env.repo().listArtifacts(first.job_id), history);
  assert.deepEqual(fs.readFileSync(metadataPath), metadataBytes);

  const runId = second.run_id;
  const loaded = await new ProductionDataPackageLoader(env.repo(), env.storage).loadRunExport(runId);
  assert.equal(loaded.raw.files.length, 2);
  const raw = loaded.raw.files.find(item => item.source_id === SOURCE);
  assert.equal(raw.dataset_type, 'ORDERS_CSV');
  assert.equal(raw.filename, artifact.filename);
  assert.deepEqual(Buffer.from(raw.bytes), original);
  assert.equal(raw.sha256, hash(original));
  assert.equal(raw.normalization_status, 'UNAVAILABLE');
  assert.equal(loaded.datasets.filter(item => item.source_id === SOURCE).length, 0);
  assert.equal(raw.requested_context.accepted_import_artifact_id, artifact.artifact_id);
  assert.equal(raw.acquisition_context.original_import.raw_artifact_id, artifact.artifact_id);
  assert.equal(raw.acquisition_context.original_import.acquired_at, artifact.created_at);
  assert.equal(raw.acquisition_context.original_import.filename, artifact.filename);

});

test('orders: invalid inputs and invalid accepted references fail closed', async (t) => {
  const env = setup('invalid', t);
  const validPath = path.join(env.root, 'valid.csv');
  fs.writeFileSync(validPath, original);
  for (const config of [
    {}, { file_path: 'relative.csv' }, { accepted_import_artifact_id: '' },
    { accepted_import_artifact_id: 'missing' },
    { file_path: validPath, accepted_import_artifact_id: 'ambiguous' },
    { file_path: validPath, source_mode: 'OFFICIAL_API' },
  ]) {
    assert.equal((await env.controller().reviewDraft(env.draft(config))).can_start, false);
  }
  const accepted = await env.collect({ file_path: validPath });
  const artifact = env.repo().getArtifact(accepted.accepted_artifact_id);
  const foreign = env.repo().createWorkspace({ workspace_name: 'Other' });
  assert.equal((await env.controller().reviewDraft(env.draft({ accepted_import_artifact_id: artifact.artifact_id }, foreign.workspace_id))).can_start, false);
  for (const [name, bytes] of [
    ['empty.csv', Buffer.alloc(0)], ['binary.csv', Buffer.from([0x50, 0x4b, 0, 1])],
    ['html.csv', Buffer.from('<html><body>error</body></html>')],
    ['broken.csv', Buffer.from('a,b\n"unclosed,b\n')],
    ['invalid-utf8.csv', Buffer.from([255, 128, 10])],
  ]) {
    const selected = path.join(env.root, name);
    fs.writeFileSync(selected, bytes);
    const rejected = await env.collect({ file_path: selected });
    assert.equal(rejected.validation_status, 'INVALID_SCHEMA', name);
    assert.equal(rejected.accepted_artifact_id, null, name);
    const raw = env.repo().listArtifacts(rejected.job_id).find((item) => item.artifact_kind === 'RAW_SOURCE_FILE');
    assert.deepEqual(fs.readFileSync(env.rawPath(raw)), bytes, 'Rejected bytes remain preserved');
    assert.equal((await env.controller().reviewDraft(env.draft({ accepted_import_artifact_id: raw.artifact_id }))).can_start, false);
  }
  for (const invalidPath of [env.root, path.join(env.root, 'missing.csv')]) {
    const review = await env.controller().reviewDraft(env.draft({ file_path: invalidPath }));
    assert.equal(review.can_start, false, invalidPath);
  }

  fs.writeFileSync(env.rawPath(artifact), Buffer.from(original).fill(120));
  const corrupt = await env.collect({ accepted_import_artifact_id: artifact.artifact_id });
  assert.equal(corrupt.execution_status, 'FAILED');
  assert.equal(corrupt.accepted_artifact_id, null);
  await assert.rejects(new ProductionDataPackageLoader(env.repo(), env.storage).loadRunExport(accepted.run_id), /checksum/);
});

test('orders: framing validation preserves UTF encodings, quoted delimiters, multiline cells and header-only files', () => {
  const { assertOrdersCsvShape } = load('main/sources/orders/current-orders-csv-validator.js');
  for (const bytes of [
    Buffer.from('"reference,anonymous",value\n"a""b",001.00\n'),
    Buffer.from('reference\tvalue\r\na\t\r\n'),
    Buffer.from('reference;value\n'),
    Buffer.from('[order_ref],item\nanon-1,plant\n'),
    Buffer.from('order_ref\nanon-1\nanon-1\n'),
    Buffer.from('order_ref'),
    Buffer.from('"order,ref"\n"anon;1"\n'),
    Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('reference;value\r\na;001,00\r\n', 'utf16le')]),
    Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('reference,value\na,1\n', 'utf16le').swap16()]),
  ]) assert.doesNotThrow(() => assertOrdersCsvShape(bytes));
  for (const text of ['a,b\n1,2,3\n', 'a,b\n"x"junk,2\n', 'a,b\nx"y,2\n']) {
    assert.throws(() => assertOrdersCsvShape(Buffer.from(text)), /CSV/);
  }
});

test('orders: references reject foreign-source, non-raw and inconsistent accepted identities', () => {
  const { requireAcceptedOrdersImport } = load('main/sources/orders/current-orders-csv-request.js');
  const artifact = { artifact_id: 'a', run_id: 'r', job_id: 'j', source_id: SOURCE, artifact_kind: 'RAW_SOURCE_FILE', artifact_state: 'ACCEPTED', sha256: 'hash' };
  const run = { run_id: 'r', workspace_id: 'w' };
  const job = { job_id: 'j', run_id: 'r', source_id: SOURCE, execution_status: 'COMPLETED', validation_status: 'VALID', accepted_artifact_id: 'a' };
  const repository = (artifactOverrides = {}, jobOverrides = {}) => ({
    getArtifact: () => ({ ...artifact, ...artifactOverrides }), getRun: () => run,
    listJobs: () => [{ ...job, ...jobOverrides }],
  });
  assert.deepEqual(requireAcceptedOrdersImport(repository(), 'w', 'a'), artifact);
  for (const overrides of [{ artifact_kind: 'METADATA_JSON' }, { source_id: 'ikas-products' }, { artifact_state: 'CANDIDATE' }, { sha256: null }, { job_id: 'other' }]) {
    assert.throws(() => requireAcceptedOrdersImport(repository(overrides), 'w', 'a'), /accepted orders import/);
  }
  for (const overrides of [{ source_id: 'ikas-products' }, { accepted_artifact_id: 'other' }, { execution_status: 'FAILED' }, { validation_status: 'INVALID_SCHEMA' }, { run_id: 'other' }]) {
    assert.throws(() => requireAcceptedOrdersImport(repository({}, overrides), 'w', 'a'), /accepted orders import/);
  }
});
