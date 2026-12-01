const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { fixture, families } = require('../blog-writing-packs/blog-v2-readiness-fixture.cjs');
const controllerFile = path.join(process.argv[2], 'main/app/desktop-blog-writing-pack-v2-controller.js');
const { DesktopBlogWritingPackV2Controller } = fs.existsSync(controllerFile) ? require(controllerFile) : {};
const ipcFile = path.join(process.argv[2], 'main/app/desktop-blog-writing-pack-v2-ipc.js');
const { createDesktopBlogWritingPackV2Handler } = fs.existsSync(ipcFile) ? require(ipcFile) : {};
const input = () => ({ keyword_planner_keywords: ['synthetic'], serp_queries: ['synthetic query'],
  ads_requested_dates: { start_date: '2026-09-01', end_date: '2026-09-28' },
  gsc_requested_dates: { start_date: '2026-09-01', end_date: '2026-09-28' },
  ga4_requested_dates: { start_date: '2026-09-01', end_date: '2026-09-28' },
  keyword_planner_scope: { requested_date_start: '2025-08-01', requested_date_end: '2026-07-31', country_code: 'TR', language_code: 'tr', keyword_plan_network: 'GOOGLE_SEARCH' },
});
const setup = () => {
  assert.equal(typeof DesktopBlogWritingPackV2Controller, 'function', 'Desktop v2 must expose the accepted backend');
  const f = fixture(); let serial = 0;
  const repository = { ...f.repository,
    getWorkspace: (id) => ['workspace_one', 'workspace_other'].includes(id) ? { workspace_id: id } : null,
    listRuns: (id) => [...f.runs.values()].filter((run) => run.workspace_id === id),
  };
  const options = { repository, loader: f.loader, store: f.store, now: () => new Date('2026-10-15T12:00:00.000Z'),
    application_version: 'desktop-test', create_id: () => `desktop_blog_${++serial}` };
  return { f, controller: new DesktopBlogWritingPackV2Controller(options), options };
};
const command = (controller, action, details = {}, workspace_id = 'workspace_one') => controller.execute({ action, workspace_id, ...details });
const review = (controller, selections, requirements = input(), workspace_id) => command(controller, 'REVIEW', { selections, requirements }, workspace_id);
const freeze = (controller, reviewed) => command(controller, 'FREEZE', { review_id: reviewed.draft_id });
const dataset = (result, type) => result.readiness.datasets.find((item) => item.dataset_type === type);

test('catalog exposes only same-Workspace completed Run candidates and all independent identities', async () => {
  const { f, controller } = setup();
  const selections = families.map(([source, type], i) => f.add(`family_${i}`, source, type));
  const optional = f.add('trends', 'google-trends', 'INTEREST_OVER_TIME');
  const foreign = f.add('foreign'); f.runs.get(foreign.run_id).workspace_id = 'workspace_other';
  const running = f.add('running'); f.runs.get(running.run_id).run_status = 'RUNNING';
  const failed = f.add('failed'); f.runs.get(failed.run_id).run_status = 'FAILED';
  const broken = f.add('broken'); fs.appendFileSync(path.join(f.root, 'runs', broken.run_id, 'raw.json'), ' ');
  const paid = f.add('paid', 'google-analytics-4', 'GA4_PAID_FUNNEL');
  f.jobs.get(paid.job_id).source_context.dataset_type = 'GA4_PAID_FUNNEL';
  const result = await command(controller, 'CATALOG');
  assert.equal(result.kind, 'CATALOG'); assert.equal(result.workspace_id, 'workspace_one');
  assert.equal(result.candidates.length, 10);
  for (const selection of selections) {
    const candidate = result.candidates.find((item) => item.job_id === selection.job_id);
    assert.equal(candidate.eligibility, 'ELIGIBLE');
    assert.equal(candidate.evidence.attempt_id, `attempt_family_${selections.indexOf(selection)}`);
    assert.equal(candidate.evidence.validation_id, `validation_family_${selections.indexOf(selection)}`);
    assert.equal(candidate.evidence.artifact_id, selection.artifact_id);
  }
  assert.equal(result.candidates.find((item) => item.job_id === optional.job_id).dataset_type, 'INTEREST_OVER_TIME');
  for (const selection of [broken, paid]) assert.equal(result.candidates.find((item) => item.job_id === selection.job_id).eligibility, 'INELIGIBLE');
  for (const selection of [foreign, running, failed]) assert.equal(result.candidates.some((item) => item.run_id === selection.run_id), false);
  assert.deepEqual(result.drafts, []);
  assert.equal(fs.existsSync(path.join(f.root, 'packages')), false);
});

test('review observes real coverage and blockers, then freezes and reloads exact requirements/membership', async () => {
  const { f, controller, options } = setup(); const requirements = input();
  requirements.keyword_planner_keywords.push('missing keyword');
  const selections = families.map(([source, type], i) => f.add(`review_${i}`, source, type));
  f.jobs.get(selections[0].job_id).source_context.password = 'must-not-reach-renderer';
  const pending = review(controller, selections, requirements); requirements.serp_queries.push('caller change');
  const reviewed = await pending;
  assert.equal(reviewed.kind, 'REVIEW'); assert.equal(reviewed.readiness.datasets.length, 7);
  assert.equal(reviewed.readiness.coverage_status, 'PARTIAL');
  assert.deepEqual(dataset(reviewed, 'KEYWORD_HISTORICAL_METRICS').required_set_coverage.missing, ['missing keyword']);
  assert.ok(reviewed.readiness.blockers.some((b) => b.requirement_id === 'currency_context'));
  assert.ok(reviewed.readiness.field_checks.some((item) => item.fields.some((field) => field.status === 'UNSUPPORTED')));
  assert.equal(fs.existsSync(path.join(f.root, 'packages')), false, 'Review must not persist');
  assert.equal(JSON.stringify(reviewed).includes('must-not-reach-renderer'), false);
  assert.equal(JSON.stringify(reviewed).includes('metadata_relative_path'), false);
  const frozen = await freeze(controller, reviewed);
  assert.equal(frozen.kind, 'DRAFT'); assert.match(frozen.revision, /^[a-f0-9]{64}$/);
  const stored = await f.store.readDraft(frozen.draft_id);
  assert.deepEqual(stored.requirements.serp_queries, ['synthetic query']);
  assert.deepEqual(stored.selected_evidence.map(({ run_id, job_id, artifact_id }) => ({ run_id, job_id, artifact_id })), selections);
  const reopened = new DesktopBlogWritingPackV2Controller(options);
  const catalog = await command(reopened, 'CATALOG');
  assert.equal(catalog.drafts[0].draft_id, frozen.draft_id);
  const loaded = await command(reopened, 'LOAD', { draft_id: frozen.draft_id });
  assert.deepEqual(loaded.evidence, frozen.evidence); assert.equal(loaded.revision, frozen.revision);
  assert.deepEqual(loaded.requirements, frozen.requirements);
  for (const [family, decision] of [['SEARCH_TERMS', 'approved_account'], ['QUERY_PAGE', 'approved_property'],
    ['KEYWORD_HISTORICAL_METRICS', 'approved_targeting'], ['GA4_CONTENT_PERFORMANCE', 'landing_page_scope']]) {
    assert.ok(loaded.requirements.datasets[family].open_decisions.includes(decision));
    assert.ok(loaded.readiness.blockers.some((b) => b.dataset_type === family
      && b.requirement_id === decision && b.code === 'DECISION_REQUIRED'));
  }
  assert.equal(loaded.can_publish, false);
  await assert.rejects(freeze(controller, reviewed), /REVIEW_UNAVAILABLE/);
});

test('blank sets remain unresolved without blocking review/freeze or creating default lists', async () => {
  const { f, controller } = setup(); const requirements = input();
  requirements.keyword_planner_keywords = null; requirements.serp_queries = null;
  const reviewed = await review(controller, [f.add('kwp', ...families[2])], requirements);
  assert.equal(dataset(reviewed, 'KEYWORD_HISTORICAL_METRICS').required_set_coverage.status, 'UNRESOLVED');
  assert.equal(dataset(reviewed, 'GOOGLE_SERP').coverage_status, 'MISSING');
  const frozen = await freeze(controller, reviewed);
  assert.equal(frozen.requirements.keyword_planner_keywords, null);
  const result = await command(controller, 'EVALUATE', { draft_id: frozen.draft_id, revision: frozen.revision });
  assert.equal(result.readiness.delivery_readiness, 'NOT_EVALUATED');
  assert.equal(dataset(result, 'KEYWORD_HISTORICAL_METRICS').required_set_coverage.status, 'UNRESOLVED');
});

test('review/freeze revalidates accepted evidence and rejects stale or cross-Workspace selection', async () => {
  const { f, controller } = setup(); const selected = f.add('selected');
  const reviewed = await review(controller, [selected]);
  await assert.rejects(command(controller, 'FREEZE', { review_id: reviewed.draft_id }, 'workspace_other'), /REVIEW_UNAVAILABLE/);
  fs.appendFileSync(path.join(f.root, 'runs', selected.run_id, 'raw.json'), ' ');
  await assert.rejects(freeze(controller, reviewed), /EVIDENCE_CHANGED/);
  assert.equal(fs.existsSync(path.join(f.root, 'packages', reviewed.draft_id)), false);
  await assert.rejects(review(controller, [selected], input(), 'workspace_other'), /EVIDENCE|Workspace/);
});

test('desktop evaluation reports artifact drift and publisher cannot turn it into a package', async () => {
  const { f, controller } = setup(); const selected = f.add('kwp', ...families[2]);
  const frozen = await freeze(controller, await review(controller, [selected]));
  fs.appendFileSync(path.join(f.root, 'runs', selected.run_id, 'raw.json'), ' ');
  const result = await command(controller, 'EVALUATE', { draft_id: frozen.draft_id, revision: frozen.revision });
  assert.ok(result.readiness.blockers.some((b) => b.code === 'ARTIFACT_INTEGRITY_FAILED'));
  const outcome = await command(controller, 'PUBLISH', { draft_id: frozen.draft_id, revision: frozen.revision });
  assert.equal(outcome.kind, 'BLOCKED');
  assert.deepEqual(fs.readdirSync(path.join(f.root, 'packages')), [frozen.draft_id]);
});

test('publication and evaluation reject drifted frozen requirements or membership by revision', async () => {
  const { f, controller } = setup(); const frozen = await freeze(controller, await review(controller, [f.add('kwp', ...families[2])]));
  const filename = path.join(f.root, 'packages', frozen.draft_id, 'BLOG_DRAFT.json'); const before = fs.readFileSync(filename);
  const changed = JSON.parse(before); changed.requirements.keyword_planner_keywords = ['tampered selection'];
  fs.writeFileSync(filename, JSON.stringify(changed));
  for (const action of ['EVALUATE', 'PUBLISH']) await assert.rejects(command(controller, action, { draft_id: frozen.draft_id, revision: frozen.revision }), /DRAFT_CHANGED/);
  fs.writeFileSync(filename, before);
  const changedMembership = JSON.parse(before); changedMembership.selected_evidence[0].requested_context.group_name = 'Changed frozen context';
  fs.writeFileSync(filename, JSON.stringify(changedMembership));
  await assert.rejects(command(controller, 'PUBLISH', { draft_id: frozen.draft_id, revision: frozen.revision }), /DRAFT_CHANGED/);
  await assert.rejects(command(controller, 'LOAD', { draft_id: frozen.draft_id }, 'workspace_other'), /DRAFT_UNAVAILABLE/);
  assert.equal(fs.readdirSync(path.join(f.root, 'packages')).length, 1);
});

test('desktop publication returns actual current source blockers, with no completed output or Run changes', async () => {
  const { f, controller } = setup(); const selections = families.map(([source, type], i) => f.add(`publish_${i}`, source, type));
  const frozen = await freeze(controller, await review(controller, selections));
  const counts = [f.runs.size, f.jobs.size, f.attempts.size, f.artifacts.size, f.validations.size];
  const result = await command(controller, 'PUBLISH', { draft_id: frozen.draft_id, revision: frozen.revision });
  assert.equal(result.kind, 'BLOCKED');
  for (const id of ['keyword_planner_calendar_context', 'currency_context', 'gsc_finality']) assert.ok(result.readiness.blockers.some((b) => b.requirement_id === id), id);
  assert.deepEqual([f.runs.size, f.jobs.size, f.attempts.size, f.artifacts.size, f.validations.size], counts);
  assert.deepEqual(fs.readdirSync(path.join(f.root, 'packages')), [frozen.draft_id]);
});

test('strict trusted IPC rejects injected requirements, foreign fields and paths without leaking errors', async () => {
  const { f, controller } = setup();
  assert.equal(typeof createDesktopBlogWritingPackV2Handler, 'function');
  const handler = createDesktopBlogWritingPackV2Handler({ assertTrustedSender: (event) => { if (event !== 'trusted') throw new Error('untrusted'); }, controller });
  await assert.rejects(handler('foreign', { action: 'CATALOG', workspace_id: 'workspace_one' }), /untrusted/);
  for (const value of [
    { action: 'CATALOG', workspace_id: 'workspace_one', file_path: '/tmp/secret' },
    { action: 'LOAD', workspace_id: 'workspace_one', draft_id: '../outside' },
    { action: 'REVIEW', workspace_id: 'workspace_one', selections: [f.add('selected')], requirements: { ...input(), datasets: {} } },
    { action: 'REVIEW', workspace_id: 'workspace_one', selections: [], requirements: input() },
    { action: 'PUBLISH', workspace_id: 'workspace_one', draft_id: 'draft', revision: 'bad', requirements: input() },
  ]) assert.deepEqual(await handler('trusted', value), { ok: false, error: { code: 'INVALID_INTENT', retryable: false } });
  const invalid = input(); invalid.keyword_planner_keywords = ['duplicate', 'duplicate'];
  const badRequirements = await handler('trusted', { action: 'REVIEW', workspace_id: 'workspace_one', selections: [f.add('requirements')], requirements: invalid });
  assert.equal(badRequirements.ok, false);
  const absent = await handler('trusted', { action: 'LOAD', workspace_id: 'workspace_one', draft_id: 'unavailable' });
  assert.equal(absent.ok, false); assert.equal(JSON.stringify(absent).includes(f.root), false);
  const valid = await handler('trusted', { action: 'CATALOG', workspace_id: 'workspace_one' }); assert.equal(valid.ok, true);
});

test('IPC returns only safe v2 diagnostics and refuses malformed or leaked nested local results', async () => {
  const { f, controller } = setup();
  const reviewed = await review(controller, [f.add('kwp', ...families[2])]);
  const handler = createDesktopBlogWritingPackV2Handler({ assertTrustedSender: () => {}, controller });
  const frozen = await handler('trusted', { action: 'FREEZE', workspace_id: 'workspace_one', review_id: reviewed.draft_id });
  assert.equal(frozen.ok, true); assert.equal(frozen.result.kind, 'DRAFT');
  for (const change of [
    (value) => { value.evidence[0].requested_scope.credential_ref = 'private-marker'; },
    (value) => { value.readiness.field_checks[0].raw_provider_body = 'private-marker'; },
    (value) => { value.workspace_id = 'workspace_other'; },
    (value) => { value.can_publish = true; },
    (value) => { value.readiness.datasets[0].coverage_status = 'invented'; },
    (value) => { value.readiness.blockers[0].debug = 'private-marker'; },
  ]) {
    const unsafe = structuredClone(frozen.result); change(unsafe);
    const unsafeHandler = createDesktopBlogWritingPackV2Handler({ assertTrustedSender: () => {}, controller: { execute: async () => unsafe } });
    const response = await unsafeHandler('trusted', { action: 'LOAD', workspace_id: 'workspace_one', draft_id: reviewed.draft_id });
    assert.deepEqual(response, { ok: false, error: { code: 'LOCAL_RESULT_INVALID', retryable: false } });
    assert.equal(JSON.stringify(response).includes('private-marker'), false);
  }
  const failing = createDesktopBlogWritingPackV2Handler({ assertTrustedSender: () => {}, controller: { execute: async () => { throw new Error('private-marker /private/provider'); } } });
  assert.deepEqual(await failing('trusted', { action: 'CATALOG', workspace_id: 'workspace_one' }), { ok: false, error: { code: 'OPERATION_FAILED', retryable: false } });
});

test('preload invokes the installed Blog v2 channel with the exact typed user intent', async () => {
  const Module = require('node:module'); const original = Module._load;
  const invocations = []; let api;
  Module._load = function(name, ...args) {
    if (name === 'electron') return { contextBridge: { exposeInMainWorld: (_name, exposed) => { api = exposed; } },
      ipcRenderer: { invoke: (channel, value) => { invocations.push([channel, value]); return Promise.resolve({ ok: true }); } } };
    return original.call(this, name, ...args);
  };
  try { require(path.join(process.argv[2], 'preload.js')); }
  finally { Module._load = original; }
  const intent = { action: 'REVIEW', workspace_id: 'workspace_one', requirements: input(), selections: [{ run_id: 'run', job_id: 'job', artifact_id: 'artifact' }] };
  assert.equal(typeof api.blogWritingPackV2, 'function');
  await api.blogWritingPackV2(intent);
  assert.deepEqual(invocations, [['desktop:blog-writing-pack:v2', intent]]);
});

test('a delayed older review cannot replace the latest review selected for freezing', async () => {
  const { f, options } = setup(); const first = f.add('first'); const second = f.add('second');
  let release; let entered;
  const paused = new Promise((resolve) => { release = resolve; }); const started = new Promise((resolve) => { entered = resolve; });
  let delayed = false;
  const controller = new DesktopBlogWritingPackV2Controller({ ...options, loader: {
    verifyAcceptedJobArtifact: async (...args) => {
      if (args[0] === first.run_id && !delayed) { delayed = true; entered(); await paused; }
      return f.loader.verifyAcceptedJobArtifact(...args);
    }, readAcceptedJobArtifact: (...args) => f.loader.readAcceptedJobArtifact(...args),
  } });
  const old = review(controller, [first]); await started;
  const current = await review(controller, [second]); release();
  await assert.rejects(old, /REVIEW_UNAVAILABLE/);
  const frozen = await freeze(controller, current);
  assert.equal(frozen.evidence[0].job_id, second.job_id);
});

test('draft catalog excludes other Workspaces, legacy v1 output, invalid directories and symlinks', async () => {
  const { f, controller } = setup();
  const first = await freeze(controller, await review(controller, [f.add('one')]));
  const selected = f.add('other'); f.runs.get(selected.run_id).workspace_id = 'workspace_other';
  const otherReview = await review(controller, [selected], input(), 'workspace_other');
  const other = await command(controller, 'FREEZE', { review_id: otherReview.draft_id }, 'workspace_other');
  const root = path.join(f.root, 'packages');
  fs.mkdirSync(path.join(root, 'v1-output')); fs.writeFileSync(path.join(root, 'v1-output', 'BLOG_PACKAGE.json'), '{}');
  fs.mkdirSync(path.join(root, 'invalid')); fs.writeFileSync(path.join(root, 'invalid', 'BLOG_DRAFT.json'), '{invalid');
  fs.symlinkSync(path.join(root, first.draft_id), path.join(root, 'symlink'), 'dir');
  const firstCatalog = await command(controller, 'CATALOG');
  const otherCatalog = await command(controller, 'CATALOG', {}, 'workspace_other');
  assert.deepEqual(firstCatalog.drafts.map((item) => item.draft_id), [first.draft_id]);
  assert.deepEqual(otherCatalog.drafts.map((item) => item.draft_id), [other.draft_id]);
});

test('legacy drafts and accepted warning verdicts remain visible with unresolved eligibility', async () => {
  const { f, controller } = setup(); const selected = f.add('legacy', ...families[2]);
  f.jobs.get(selected.job_id).validation_status = 'LOW_DATA';
  f.validations.get('validation_legacy').validation_status = 'LOW_DATA';
  f.artifacts.get(selected.artifact_id).artifact_state = 'ACCEPTED_WITH_WARNING';
  f.runs.get(selected.run_id).run_status = 'COMPLETED_WITH_WARNINGS';
  await f.persist([selected]);
  const catalog = await command(controller, 'CATALOG');
  assert.equal(catalog.candidates[0].evidence.validation_status, 'LOW_DATA');
  assert.equal(catalog.drafts[0].requirements_frozen, false);
  const loaded = await command(controller, 'LOAD', { draft_id: 'draft' });
  assert.equal(loaded.requirements, null); assert.equal(loaded.can_publish, false);
  assert.equal(dataset(loaded, 'KEYWORD_HISTORICAL_METRICS').required_set_coverage.status, 'UNRESOLVED');
  const outcome = await command(controller, 'PUBLISH', { draft_id: 'draft', revision: loaded.revision });
  assert.equal(outcome.kind, 'BLOCKED');
});
