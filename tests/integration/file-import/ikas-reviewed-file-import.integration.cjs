const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { zipSync, strToU8, unzipSync, strFromU8 } = require('fflate');

const [buildRoot, workRoot] = process.argv.slice(2);
if (!buildRoot || !workRoot) throw new Error('Expected compiled build and work roots.');

const load = (file) => require(path.join(buildRoot, file));
const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');
const { createProductionCollectionRuntime } = load('main/app/production-collection-runtime.js');
const { IkasProductsSource } = load('main/sources/ikas/ikas-products-source.js');
const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
const { StateRepository } = load('main/storage/state-repository.js');
const { DesktopExecutionService } = load('main/app/desktop-execution-service.js');

const SOURCE = 'ikas-products';
const TASK = 'ikas-products-import';

const columnName = (index) => {
  let value = index + 1;
  let output = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    output = String.fromCharCode(65 + remainder) + output;
    value = Math.floor((value - 1) / 26);
  }
  return output;
};

const sheet = (rows) => `<?xml version="1.0"?><worksheet><sheetData>${rows.map((row, rowIndex) => `<row r="${rowIndex + 1}">${row.map((value, columnIndex) => `<c r="${columnName(columnIndex)}${rowIndex + 1}" t="str"><v>${value}</v></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`;

const createWorkbook = (productId, variantId, title) => new Uint8Array(zipSync({
  'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Ikas Excel File"/></sheets></workbook>'),
  'xl/worksheets/sheet1.xml': strToU8(sheet([
    ['Ürün Grup ID', 'Varyant ID', 'İsim', 'Satış Fiyatı', 'İndirimli Fiyatı'],
    [productId, variantId, title, '129.90', ''],
  ])),
}));

const contextFor = (filePath) => ({
  task_id: TASK,
  source_id: SOURCE,
  source_mode: 'FILE_IMPORT',
  file_path: filePath,
});

test('IKAS-FILE-CONTEXT-001: source reads each explicit Job path and rejects invalid context before file access', async () => {
  const root = path.join(workRoot, 'source-context');
  fs.mkdirSync(root, { recursive: true });
  const firstPath = path.join(root, 'first.xlsx');
  const secondPath = path.join(root, 'second.xlsx');
  const firstBytes = createWorkbook('p1', 'v1', 'Ficus');
  const secondBytes = createWorkbook('p2', 'v2', 'Monstera');
  fs.writeFileSync(firstPath, firstBytes);
  fs.writeFileSync(secondPath, secondBytes);

  const source = new IkasProductsSource();
  const first = await source.collect({ source_id: SOURCE, source_context: contextFor(firstPath) });
  const second = await source.collect({ source_id: SOURCE, source_context: contextFor(secondPath) });
  assert.equal(first.result_type, 'ARTIFACT_PRODUCED');
  assert.equal(second.result_type, 'ARTIFACT_PRODUCED');
  assert.deepEqual([...first.bytes], [...firstBytes]);
  assert.deepEqual([...second.bytes], [...secondBytes]);

  for (const invalid of [
    { ...contextFor(firstPath), task_id: 'other-task' },
    { ...contextFor(firstPath), source_id: 'other-source' },
    { ...contextFor(firstPath), source_mode: 'OFFICIAL_API' },
    { ...contextFor(firstPath), file_path: 'relative.xlsx' },
    { ...contextFor(firstPath), file_path: root },
    {},
  ]) {
    const result = await source.collect({ source_id: SOURCE, source_context: invalid });
    assert.equal(result.result_type, 'FAILED');
  }
});

test('IKAS-REVIEW-CORE-001: reviewed file path persists through Start and Core preserves exact XLSX bytes before validation', async (t) => {
  const root = path.join(workRoot, 'review-core');
  const directories = Object.fromEntries(
    ['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads']
      .map((key) => [key, path.join(root, key)]),
  );
  directories.app_data_root = root;
  directories.runs = path.join(directories.data, 'runs');
  for (const directory of Object.values(directories)) fs.mkdirSync(directory, { recursive: true });
  assert.equal(initializeDatabase(directories).status, 'READY');

  const selectedPath = path.join(root, 'selected-products.xlsx');
  const selectedBytes = createWorkbook('p1', 'v1', 'Ficus');
  fs.writeFileSync(selectedPath, selectedBytes);

  let repository = new StateRepository(getDatabasePath(directories));
  t.after(() => repository.close());
  const workspace = repository.createWorkspace({ workspace_name: 'İkas test' });
  let clock = new Date('2026-09-18T10:00:00.000Z');
  const controller = new DesktopMultiSourceController({
    repository,
    application_version: 'test',
    now: () => clock,
    readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) },
  });
  const draft = await controller.createDraft({ workspace_id: workspace.workspace_id, origin: { kind: 'BLANK' } });
  draft.reusable_configuration = {
    sources: {
      [SOURCE]: {
        included: true,
        task_id: TASK,
        file_path: selectedPath,
      },
    },
  };

  const invalidDraft = structuredClone(draft);
  invalidDraft.reusable_configuration.sources[SOURCE].file_path = 'relative.xlsx';
  const invalidReview = await controller.reviewDraft(invalidDraft);
  assert.equal(invalidReview.reviewed_draft, null);
  assert.equal(invalidReview.job_count, 0);
  assert.equal(invalidReview.can_start, false);

  const legacyDraft = structuredClone(draft);
  delete legacyDraft.reusable_configuration.sources[SOURCE].task_id;
  const legacyReview = await controller.reviewDraft(legacyDraft);
  assert.ok(legacyReview.reviewed_draft, 'A saved pre-task İkas path must be enriched into the current reviewed contract.');
  assert.deepEqual(
    legacyReview.reviewed_draft.resolved_configuration.sources[SOURCE],
    {
      included: true,
      task_id: TASK,
      source_id: SOURCE,
      source_mode: 'FILE_IMPORT',
      file_path: selectedPath,
      // Review captures the selected file's identity so Start refuses a changed file.
      file_evidence: legacyReview.reviewed_draft.resolved_configuration.sources[SOURCE].file_evidence,
    },
  );
  assert.equal(typeof legacyReview.reviewed_draft.resolved_configuration.sources[SOURCE].file_evidence.sha256, 'string');

  const review = await controller.reviewDraft(draft);
  assert.ok(review.reviewed_draft, 'İkas Review must lock an exact FILE_IMPORT artifact.');
  assert.equal(review.can_start, true);
  assert.equal(review.job_count, 1);
  assert.deepEqual(review.reviewed_draft.resolved_configuration.sources[SOURCE], {
    included: true,
    task_id: TASK,
    source_id: SOURCE,
    source_mode: 'FILE_IMPORT',
    file_path: selectedPath,
    file_evidence: review.reviewed_draft.resolved_configuration.sources[SOURCE].file_evidence,
  });
  const reviewed = structuredClone(review.reviewed_draft);

  clock = new Date('2026-09-19T10:00:00.000Z');
  const started = await controller.startDraft(review.reviewed_draft);
  assert.deepEqual(review.reviewed_draft, reviewed);
  assert.deepEqual(started.jobs[0].source_context, contextFor(selectedPath));
  assert.equal(started.run.configuration_snapshot.reference_date, '2026-09-18');

  repository.close();
  repository = new StateRepository(getDatabasePath(directories));
  assert.deepEqual(repository.listJobs(started.run.run_id)[0].source_context, contextFor(selectedPath));

  const runtime = createProductionCollectionRuntime({
    repository,
    directories,
    credentialStore: { readCredential: async () => '' },
    googleTrendsSource: { id: 'google-trends' },
  });
  await new DesktopExecutionService(runtime.orchestrator, runtime.ikas_snapshots?.observeExecution).execute(started.run.run_id);
  const completedJob = repository.listJobs(started.run.run_id)[0];
  assert.equal(completedJob.execution_status, 'COMPLETED');
  assert.equal(completedJob.validation_status, 'VALID');
  const artifact = repository.getArtifact(completedJob.accepted_artifact_id);
  assert.ok(artifact);
  assert.deepEqual([...fs.readFileSync(path.join(directories.runs, started.run.run_id, artifact.relative_path))], [...selectedBytes]);
  assert.deepEqual([...fs.readFileSync(selectedPath)], [...selectedBytes], 'Collection must not mutate the selected workbook.');

  repository.close();
  repository = new StateRepository(getDatabasePath(directories));
  const reopenedRuntime = createProductionCollectionRuntime({ repository, directories,
    credentialStore: { readCredential: async () => { throw Error('No credentials'); } },
    googleTrendsSource: { id: 'google-trends' } });
  const reopened = new DesktopMultiSourceController({ repository, application_version: 'test',
    ikas_snapshots: reopenedRuntime.ikas_snapshots, now: () => clock,
    readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) } });
  const next = await reopened.createDraft({ workspace_id: workspace.workspace_id, origin: { kind: 'BLANK' } });
  next.reusable_configuration = { sources: {
    [SOURCE]: { included: true, task_id: TASK, file_path: null },
    'bitkimark-sitemap': { included: true, task_id: 'bitkimark-sitemap',
      sitemaps: [{ requested_url: 'https://bitkimark.com/sitemap.xml', expected_host: 'bitkimark.com', parent_sitemap_url: null }] },
  } };
  const reused = await reopened.reviewDraft(next);
  assert.equal(reused.can_start, true, 'Accepted Workspace import must survive restart and permit collection without reselecting XLSX');
  assert.equal(reused.job_count, 1, 'Only Sitemap acquisition needs a new Job; reused import is not a new observation');
  assert.equal(reused.source_cards.find(card => card.source_id === SOURCE).readiness_status, 'READY');

  const store = reopenedRuntime.ikas_snapshots;
  const initial = await store.active(workspace.workspace_id);
  const initialPointer = fs.readFileSync(path.join(directories.data, 'active-imports', `${workspace.workspace_id}.json`));
  const { ProductionDataPackageLoader } = load('main/export/production-data-package-loader.js');
  const { StorageManager } = load('main/storage/storage-manager.js');
  const loader = new ProductionDataPackageLoader(repository, new StorageManager(directories));
  const databaseState = () => JSON.stringify(repository.listRuns(workspace.workspace_id).map(run => ({ run,
    jobs: repository.listJobs(run.run_id).map(job => ({ job, attempts: repository.listAttempts(job.job_id),
      artifact: job.accepted_artifact_id && repository.getArtifact(job.accepted_artifact_id) })) })));

  await t.test('restart freezes original provenance; tampered Review cannot reserve a Run', async () => {
    assert.equal(initial.run_id, started.run.run_id);
    assert.equal(initial.artifact_id, artifact.artifact_id);
    assert.equal(initial.imported_at, repository.listAttempts(completedJob.job_id)[0].completed_at);
    const frozen = reused.reviewed_draft.resolved_configuration.sources[SOURCE].active_snapshot;
    assert.deepEqual(frozen, initial);
    const changed = structuredClone(reused.reviewed_draft);
    changed.resolved_configuration.sources[SOURCE].active_snapshot.sha256 = '0'.repeat(64);
    const before = databaseState();
    await assert.rejects(reopened.startDraft(changed), /Products import Review changed/);
    assert.equal(databaseState(), before);
  });

  await t.test('mixed collection acquires only its own source; export excludes reused raw; Blog explicitly selects original evidence', async () => {
    const mixed = await reopened.startDraft(reused.reviewed_draft);
    assert.deepEqual(mixed.run.selected_sources, ['bitkimark-sitemap']);
    assert.equal(mixed.jobs.length, 1);
    assert.deepEqual(mixed.run.configuration_snapshot.sources[SOURCE].active_snapshot, initial);
    const isolatedRuntime = createProductionCollectionRuntime({ repository, directories, ikas_snapshots: store,
      credentialStore: { readCredential: async () => { throw Error('No credentials'); } },
      googleTrendsSource: { id: 'google-trends' }, bitkimarkFetcher: async () => new Response(
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://bitkimark.com/test</loc></url></urlset>',
        { status: 200, headers: { 'content-type': 'application/xml' } }) });
    await new DesktopExecutionService(isolatedRuntime.orchestrator, store.observeExecution).execute(mixed.run.run_id);
    const exported = await loader.loadRunExport(mixed.run.run_id);
    assert.equal(exported.raw.files.length, 1);
    assert.ok(exported.raw.files.every(file => file.run_id === mixed.run.run_id && file.source_id !== SOURCE));
    const { resolveBlogWritingPackV2Selections } = load('main/blog-writing-packs/blog-writing-pack-v2-selection-resolver.js');
    const [blog] = await resolveBlogWritingPackV2Selections({ recipe_version: 2, workspace_id: workspace.workspace_id,
      selections: [{ run_id: initial.run_id, job_id: initial.job_id, artifact_id: initial.artifact_id }] }, { repository, loader });
    assert.equal(blog.artifact_id, initial.artifact_id);
    assert.equal(blog.attempt_id, initial.attempt_id);
    assert.deepEqual((await loader.readAcceptedJobArtifact(initial.run_id, initial.job_id)).bytes, selectedBytes);

    const before = databaseState();
    const { assembleBlogWritingPack, assembleBlogWritingPackV2Draft } = load('main/blog-writing-packs/blog-writing-pack-assembler.js');
    const { BlogWritingPackStore } = load('main/blog-writing-packs/blog-writing-pack-store.js');
    const { publishBlogWritingPack } = load('main/blog-writing-packs/blog-writing-pack-publisher.js');
    const { publishBlogWritingPackV2 } = load('main/blog-writing-packs/blog-writing-pack-v2-publisher.js');
    const { BLOG_WRITING_PACK_V2_CURRENT_REQUIREMENTS: requirements } = load('shared/blog-writing-pack-v2-readiness.js');
    const packagesRoot = path.join(root, 'verification-packages');
    const packages = new BlogWritingPackStore(packagesRoot);
    for (const [package_id, run_id, products] of [
      ['mixed-run', mixed.run.run_id, false], ['original-import', initial.run_id, true],
    ]) {
      const assembled = assembleBlogWritingPack({ package_id, run: repository.getRun(run_id),
        jobs: repository.listJobs(run_id), datasets: await loader.loadRunDatasets(run_id),
        created_at: clock.toISOString(), application_version: 'test' });
      assert.equal(assembled.status, 'READY');
      await publishBlogWritingPack(packages, assembled.assembly);
      const directory = path.join(packagesRoot, package_id);
      const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'BLOG_PACKAGE.json')));
      const index = JSON.parse(fs.readFileSync(path.join(directory, 'DATASETS.json')));
      assert.equal(manifest.run_id, run_id);
      assert.equal(manifest.coverage_status, 'PARTIAL');
      assert.equal(manifest.coverage_by_dataset.PRODUCTS.status, products ? 'COVERED' : 'MISSING');
      assert.equal(index.some(item => item.dataset_type === 'PRODUCTS'), products);
      const workbook = unzipSync(fs.readFileSync(path.join(directory, 'BLOG_WRITING_PACK.xlsx')));
      const productSheet = strFromU8(workbook['xl/worksheets/sheet8.xml']);
      assert.equal((productSheet.match(/<row\b/g) ?? []).length, products ? 2 : 1,
        'The fixed PRODUCTS worksheet must contain the exact rows or only its header');
      if (products) {
        const product = index.find(item => item.dataset_type === 'PRODUCTS');
        assert.equal(product.row_count, 1);
        assert.equal(product.job_id, initial.job_id);
        assert.equal(product.provenance.raw_artifact_id, initial.artifact_id);
        assert.equal(product.provenance.raw_artifact_sha256, initial.sha256);
        assert.equal(product.provenance.validation_status, 'VALID');
        const [row] = JSON.parse(fs.readFileSync(path.join(directory, product.filename)));
        assert.equal(row.product_id, 'p1'); assert.equal(row.variant_id, 'v1'); assert.equal(row.product_title, 'Ficus');
        assert.match(strFromU8(workbook['xl/workbook.xml']), /name="PRODUCTS"/);
        const xml = Object.entries(workbook).filter(([name]) => name.endsWith('.xml')).map(([, bytes]) => strFromU8(bytes)).join('');
        for (const value of ['Ficus', initial.job_id, initial.artifact_id]) assert.ok(xml.includes(value));
      }
      assert.deepEqual(await packages.readManifest(package_id), manifest);
    }
    const draft = await assembleBlogWritingPackV2Draft({ package_id: 'selected-import-draft',
      created_at: clock.toISOString(), application_version: 'test', requirements,
      selection: { recipe_version: 2, workspace_id: workspace.workspace_id,
        selections: [{ run_id: initial.run_id, job_id: initial.job_id, artifact_id: initial.artifact_id }] } }, { repository, loader });
    await packages.saveDraft(draft);
    assert.deepEqual(draft.selected_evidence, [blog]);
    const blocked = await publishBlogWritingPackV2({ package_id: 'blocked-v2', draft_id: draft.package_id,
      workspace_id: workspace.workspace_id, requirements, application_version: 'test' },
    { repository, loader, store: packages, now: () => clock });
    assert.equal(blocked.status, 'BLOCKED');
    assert.ok(blocked.readiness.blockers.some(item => item.dataset_type === 'PRODUCTS' && item.requirement_id === 'currency_context'));
    assert.equal(fs.existsSync(path.join(packagesRoot, 'blocked-v2')), false);
    assert.equal(databaseState(), before, 'Blog delivery must not mutate any Run, Job or Attempt');
  });

  const replacement = async (name, bytes, cancel = false) => {
    const filename = path.join(root, name); fs.writeFileSync(filename, bytes);
    const controller = new DesktopMultiSourceController({ repository, application_version: 'test', ikas_snapshots: store,
      readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) } });
    const input = await controller.createDraft({ workspace_id: workspace.workspace_id, origin: { kind: 'BLANK' } });
    input.reusable_configuration = { sources: { [SOURCE]: { included: true, task_id: TASK, file_path: filename } } };
    const reviewed = await controller.reviewDraft(input);
    const reserved = await controller.startDraft(reviewed.reviewed_draft);
    if (cancel) {
      const { RunManager } = load('main/core/run-manager.js'); new RunManager(repository).cancelRun(reserved.run.run_id);
    }
    await new DesktopExecutionService(reopenedRuntime.orchestrator, store.observeExecution).execute(reserved.run.run_id);
    return reserved;
  };

  await t.test('failed and cancelled replacements preserve previous active snapshot and bytes', async () => {
    const failed = await replacement('invalid.xlsx', Buffer.from('not XLSX'));
    assert.notEqual(repository.listJobs(failed.run.run_id)[0].validation_status, 'VALID');
    const cancelled = await replacement('cancelled.xlsx', createWorkbook('p2', 'v2', 'Cancelled'), true);
    assert.equal(repository.getRun(cancelled.run.run_id).run_status, 'CANCELLED');
    assert.deepEqual(await store.active(workspace.workspace_id), initial);
    assert.deepEqual(fs.readFileSync(path.join(directories.data, 'active-imports', `${workspace.workspace_id}.json`)), initialPointer);
  });

  let updated;
  await t.test('explicit successful replacement updates active identity; frozen old Review cannot start; original history remains intact', async () => {
    const pending = await reopened.reviewDraft(next);
    const newer = await replacement('replacement.xlsx', createWorkbook('p2', 'v2', 'Replacement'));
    updated = await store.active(workspace.workspace_id);
    assert.equal(updated.run_id, newer.run.run_id);
    assert.equal(updated.filename, 'replacement.xlsx');
    assert.notEqual(updated.artifact_id, initial.artifact_id);
    assert.equal(updated.imported_at, repository.listAttempts(updated.job_id)[0].completed_at);
    const before = databaseState();
    await assert.rejects(reopened.startDraft(pending.reviewed_draft), /Saved Products import changed or is unavailable; Review again/);
    assert.equal(databaseState(), before);
    assert.equal(repository.getArtifact(initial.artifact_id).artifact_state, 'ACCEPTED');
    assert.deepEqual((await loader.readAcceptedJobArtifact(initial.run_id, initial.job_id)).bytes, selectedBytes);
  });

  await t.test('Workspace isolation, explicit historical activation and no implicit migration or database rewrite', async () => {
    const other = repository.createWorkspace({ workspace_name: 'Other import Workspace' });
    assert.equal((await store.status(other.workspace_id)).status, 'NOT_ACTIVATED');
    await assert.rejects(store.activate(other.workspace_id, initial), /outside the Workspace/);
    const pointerPath = path.join(directories.data, 'active-imports', `${workspace.workspace_id}.json`);
    fs.unlinkSync(pointerPath);
    const before = databaseState();
    assert.equal((await store.status(workspace.workspace_id)).status, 'NOT_ACTIVATED');
    assert.equal((await store.candidates(workspace.workspace_id)).length, 2);
    assert.equal((await store.status(workspace.workspace_id)).status, 'NOT_ACTIVATED');
    const historicalCompletion = await store.observeExecution(initial.run_id); await historicalCompletion();
    assert.equal((await store.status(workspace.workspace_id)).status, 'NOT_ACTIVATED', 'No implicit historical activation on execution/reopen');
    await store.activate(workspace.workspace_id, initial);
    assert.deepEqual(await store.active(workspace.workspace_id), initial, 'User may explicitly select older accepted evidence');
    assert.equal(databaseState(), before);
    await assert.rejects(store.activate(workspace.workspace_id, { ...initial, artifact_id: 'unknown' }));
    assert.deepEqual(await store.active(workspace.workspace_id), initial);
  });

  await t.test('trusted strict IPC permits only explicit verified activation and hides raw paths and failures', async () => {
    const { createDesktopIkasSnapshotHandler } = load('main/app/desktop-ikas-snapshot-ipc.js');
    const handler = createDesktopIkasSnapshotHandler({ store, assertTrustedSender: event => {
      if (event !== 'trusted') throw Error('Untrusted sender');
    } });
    const request = { action: 'STATUS', workspace_id: workspace.workspace_id };
    await assert.rejects(handler('untrusted', request), /Untrusted sender/);
    for (const invalid of [null, [], { ...request, path: '/private/file' },
      { action: 'ACTIVATE', workspace_id: workspace.workspace_id }, { ...request, workspace_id: '../escape' },
      { ...request, action: 'IMPORT' }]) await assert.rejects(handler('trusted', invalid), /Invalid Products/);
    const before = databaseState();
    const catalog = await handler('trusted', { ...request, action: 'CANDIDATES' });
    assert.equal(catalog.candidates.length, 2);
    assert.ok(!JSON.stringify(catalog).includes(root));
    const activated = await handler('trusted', { action: 'ACTIVATE', workspace_id: workspace.workspace_id,
      run_id: initial.run_id, job_id: initial.job_id, artifact_id: initial.artifact_id });
    assert.deepEqual(activated.active.snapshot, initial);
    assert.equal(databaseState(), before);
    await assert.rejects(handler('trusted', { action: 'ACTIVATE', workspace_id: workspace.workspace_id,
      run_id: 'missing', job_id: 'missing', artifact_id: 'missing' }), /^Error: Products snapshot unavailable/);
  });

  await t.test('missing, corrupt and mismatched evidence block reuse without falling back to historical imports', async () => {
    const rawPath = path.join(directories.runs, initial.run_id, repository.getArtifact(initial.artifact_id).relative_path);
    const original = fs.readFileSync(rawPath);
    fs.writeFileSync(rawPath, 'corrupt');
    assert.equal((await store.status(workspace.workspace_id)).status, 'INVALID');
    assert.equal((await reopened.reviewDraft(next)).can_start, false);
    fs.unlinkSync(rawPath);
    assert.equal((await store.status(workspace.workspace_id)).status, 'INVALID');
    fs.writeFileSync(rawPath, original);
    const pointerPath = path.join(directories.data, 'active-imports', `${workspace.workspace_id}.json`);
    const pointer = fs.readFileSync(pointerPath); fs.writeFileSync(pointerPath, '{broken');
    assert.equal((await store.status(workspace.workspace_id)).status, 'INVALID');
    fs.writeFileSync(pointerPath, pointer);
    assert.deepEqual(await store.active(workspace.workspace_id), initial);
  });

  await t.test('local calendar age is truthful at 0/7 days and across DST; age never expires readiness', async () => {
    const { ikasImportAgeDays, ikasSnapshotLabel } = load('shared/ikas-products-snapshot.js');
    const imported = new Date(initial.imported_at);
    assert.equal(ikasImportAgeDays(initial.imported_at, imported), 0);
    const seven = new Date(imported); seven.setDate(seven.getDate() + 7);
    assert.equal(ikasImportAgeDays(initial.imported_at, seven), 7);
    assert.match(ikasSnapshotLabel(initial, seven), /READY \(! 7 gün önce yüklendi\)/);
    assert.ok(ikasSnapshotLabel(initial, seven).includes(imported.toLocaleString()));
    const { execFileSync } = require('node:child_process');
    const code = `const {ikasImportAgeDays}=require(${JSON.stringify(path.join(buildRoot, 'shared/ikas-products-snapshot.js'))}); if(ikasImportAgeDays('2026-11-01T04:30:00Z',new Date('2026-11-02T05:30:00Z'))!==1)process.exit(1);`;
    execFileSync(process.execPath, ['-e', code], { env: { ...process.env, TZ: 'America/New_York' } });
    clock = new Date(seven); clock.setFullYear(clock.getFullYear() + 10);
    assert.equal((await reopened.reviewDraft(next)).can_start, true);
    assert.deepEqual(await store.active(workspace.workspace_id), initial);
  });

  await t.test('legacy saved paths never trigger an implicit replacement; reuse-only Review is READY without fabricating a Run', async () => {
    const config = structuredClone(next.reusable_configuration); config.sources[SOURCE].file_path = selectedPath;
    const saved = repository.createSavedCollectionPreset({ workspace_id: workspace.workspace_id, preset_name: 'Legacy path', reusable_configuration: config });
    const draft = await reopened.createDraft({ workspace_id: workspace.workspace_id, origin: { kind: 'SAVED_PRESET', preset_id: saved.preset_id } });
    const reviewed = await reopened.reviewDraft(draft);
    assert.equal(reviewed.can_start, true); assert.equal(reviewed.job_count, 1);
    assert.deepEqual(reviewed.reviewed_draft.resolved_configuration.sources[SOURCE].active_snapshot, initial);
    // A saved-preset Review stamps the preset origin on the returned draft; Start must still accept that exact draft.
    assert.equal(reviewed.reviewed_draft.origin.kind, 'SAVED_PRESET');
    const savedStart = await reopened.startDraft(reviewed.reviewed_draft);
    assert.ok(savedStart.run.run_id);
    repository.cancelRun?.(savedStart.run.run_id);
    assert.equal(repository.getSavedCollectionPreset(workspace.workspace_id, saved.preset_id).reusable_configuration.sources[SOURCE].file_path, selectedPath);
    const only = structuredClone(next); delete only.reusable_configuration.sources['bitkimark-sitemap'];
    const ready = await reopened.reviewDraft(only);
    assert.equal(ready.source_cards.find(card => card.source_id === SOURCE).readiness_status, 'READY');
    assert.equal(ready.job_count, 0); assert.equal(ready.can_start, false);
    assert.deepEqual(ready.planning_blocking_sources, []);
    const before = databaseState(); await assert.rejects(reopened.startDraft(only), /Run cannot start/); assert.equal(databaseState(), before);
  });

  await t.test('accepted import pending another source survives application/database restart and activates after explicit retry completion', async () => {
    const filename = path.join(root, 'continued.xlsx'); fs.writeFileSync(filename, createWorkbook('p3', 'v3', 'Continued'));
    const input = structuredClone(next);
    input.reusable_configuration.sources[SOURCE].file_path = filename;
    const reviewed = await reopened.reviewDraft(input);
    const reserved = await reopened.startDraft(reviewed.reviewed_draft);
    const failing = createProductionCollectionRuntime({ repository, directories, ikas_snapshots: store,
      credentialStore: { readCredential: async () => { throw Error('No credentials'); } }, googleTrendsSource: { id: 'google-trends' },
      bitkimarkFetcher: async () => new Response('temporary fixture failure', { status: 503 }) });
    await new DesktopExecutionService(failing.orchestrator, store.observeExecution).execute(reserved.run.run_id);
    assert.equal(repository.getRun(reserved.run.run_id).run_status, 'RETRY_REQUIRED');
    assert.equal(repository.listJobs(reserved.run.run_id).find(job => job.source_id === SOURCE).validation_status, 'VALID');
    assert.equal((await store.active(workspace.workspace_id)).artifact_id, initial.artifact_id);
    repository.close(); repository = new StateRepository(getDatabasePath(directories));
    const resumed = createProductionCollectionRuntime({ repository, directories,
      credentialStore: { readCredential: async () => { throw Error('No credentials'); } }, googleTrendsSource: { id: 'google-trends' },
      bitkimarkFetcher: async () => new Response('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://bitkimark.com/test</loc></url></urlset>',
        { status: 200, headers: { 'content-type': 'application/xml' } }) });
    const service = new DesktopExecutionService(resumed.orchestrator, resumed.ikas_snapshots.observeExecution);
    let execution;
    const retryController = new DesktopMultiSourceController({ repository, application_version: 'test',
      readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) },
      execute_retry: (runId, jobId, attempt) => execution = service.executeStartedAttemptAndContinue(runId, jobId, attempt) });
    await retryController.retryFailed(reserved.run.run_id); await execution;
    assert.equal(repository.getRun(reserved.run.run_id).run_status, 'COMPLETED');
    assert.equal((await resumed.ikas_snapshots.active(workspace.workspace_id)).run_id, reserved.run.run_id);
  });
});
