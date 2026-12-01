const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const [build] = process.argv.slice(2);
const load = name => require(path.join(build, name));
const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');
const { GoogleSearchConsoleSource, GoogleSearchConsoleQuerySource } = load('main/sources/google-search-console/google-search-console-source.js');
const { fetchGscQuery, fetchGscQueryPage } = load('main/sources/google-search-console/query-page-adapter.js');
const PAGE = 'google-search-console-query-page';
const QUERY = 'google-search-console-query';
const TASK = 'gsc-finalized-current-28-days';
const DISCOVERY = 'gsc-finality-discovery';
const site = 'https://bitkimark.com';
const at = '2026-10-25T10:00:00.000Z';
const proof = () => ({ evidence_version: 1, workspace_id: 'ws', site_url: site, search_type: 'web', country_filter: 'TUR',
  run_id: 'probe-run', job_id: 'probe-job', artifact_id: 'probe-artifact', attempt_id: 'probe-attempt', validation_id: 'probe-validation',
  artifact_sha256: 'a'.repeat(64), artifact_byte_size: 500, validation_status: 'VALID',
  request_start_date: '2026-08-31', request_end_date: '2026-10-25',
  first_incomplete_date: '2026-10-23', response_received_at: '2026-10-25T09:00:00.000Z' });
function fixture() {
  let property = site; let now = at; let evidence = [proof()]; let writes = 0;
  const repository = new Proxy({ getWorkspace: () => ({ workspace_id: 'ws', workspace_name: 'Synthetic GSC' }),
    listSourceConnections: () => [{ source_id: PAGE, safe_metadata: { site_url: property } }],
    listRuns: () => [], listJobs: () => [], getLastRunSettings: () => null, listSavedCollectionPresets: () => [],
  }, { get(target, key) { if (key in target) return target[key]; return () => { writes++; throw Error('Unexpected write ' + String(key)); }; } });
  const controller = new DesktopMultiSourceController({ repository, source_order: [QUERY, PAGE], application_version: 'synthetic',
    readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) }, now: () => new Date(now), load_gsc_finality: async () => structuredClone(evidence) });
  const draft = { workspace_id: 'ws', origin: { kind: 'BLANK' }, source_cards: [], reusable_configuration: { sources: { [PAGE]: { included: true, task_id: TASK, site_url: site } } } };
  return { controller, draft, setProperty: x => { property = x; }, setNow: x => { now = x; }, setEvidence: x => { evidence = x; }, writes: () => writes };
}
test('positive accepted cutoff resolves exactly two existing current Jobs with frozen exact property and Pacific dates', async () => {
  const f = fixture(); const r = await f.controller.reviewDraft(f.draft);
  assert.equal(r.job_count, 2); assert.equal(r.can_start, true); assert.ok(r.reviewed_draft);
  const sources = r.reviewed_draft.resolved_configuration.sources;
  assert.deepEqual(Object.keys(sources).sort(), [QUERY, PAGE].sort());
  for (const [source, key] of [[QUERY, 'gsc-query-current-28'], [PAGE, 'gsc-query-page-current-28-days']]) {
    assert.equal(sources[source].site_url, site); assert.equal(sources[source].country_filter, 'TUR');
    assert.equal(sources[source].time_zone, 'America/Los_Angeles');
    assert.deepEqual(sources[source].date_ranges.map(r => r.job_key), [key]);
    assert.equal(sources[source].date_ranges[0].requested_date_start, '2026-09-25');
    assert.equal(sources[source].date_ranges[0].requested_date_end, '2026-10-22');
    assert.deepEqual(sources[source].finality_evidence, proof());
  }
  assert.equal(f.writes(), 0);
});
test('no accepted positive boundary cannot produce a runnable finalized Review', async () => {
  const f = fixture(); f.setEvidence([]); const r = await f.controller.reviewDraft(f.draft);
  assert.equal(r.can_start, false); assert.equal(r.reviewed_draft, null); assert.equal(f.writes(), 0);
});
test('discovery Review freezes one date-only request ending on the Pacific calendar date', async () => {
  const f = fixture(); f.draft.reusable_configuration.sources[PAGE].task_id = DISCOVERY;
  f.setNow('2026-10-25T01:00:00.000Z');
  const r = await f.controller.reviewDraft(f.draft); assert.equal(r.job_count, 1); assert.equal(r.can_start, true);
  const source = r.reviewed_draft.resolved_configuration.sources[PAGE];
  assert.equal(source.date_ranges[0].requested_date_end, '2026-10-24');
  assert.equal(source.site_url, site); assert.equal(source.country_filter, 'TUR'); assert.equal(f.writes(), 0);
});
test('discovery source makes only an all/date/web/TUR native request and retains its unchanged response', async () => {
  const calls = []; const body = { rows: [], metadata: { first_incomplete_date: '2026-10-23' } };
  const source = new GoogleSearchConsoleSource(site, async request => { calls.push(request); return { status: 200, body }; }, () => new Date(at));
  const result = await source.collect({ source_context: { task_id: DISCOVERY, site_url: site, search_type: 'web', country_filter: 'TUR', requested_date_start: '2026-08-31', requested_date_end: '2026-10-25' } });
  assert.equal(calls.length, 1); assert.deepEqual(calls[0].body.dimensions, ['date']); assert.equal(calls[0].body.dataState, 'all');
  assert.equal(calls[0].body.type, 'web'); assert.equal(calls[0].body.dimensionFilterGroups[0].filters[0].expression, 'TUR');
  assert.equal(result.result_type, 'ARTIFACT_PRODUCED');
  const retained = JSON.parse(new TextDecoder().decode(result.bytes)); assert.deepEqual(retained.raw_response, body);
  assert.equal(retained.response_received_at, at);
});
for (const [grain, fetch] of [['query', fetchGscQuery], ['query-page', fetchGscQueryPage]]) test(`${grain}: full page at cap is explicitly incomplete instead of a successful result`, async () => {
  const row = { keys: grain === 'query' ? ['q'] : ['q', 'https://example.test/'], clicks: 0, impressions: 1, ctr: 0, position: 1 };
  await assert.rejects(fetch({ site_url: site, start_date: '2026-09-25', end_date: '2026-10-22', country_filter: 'TUR' },
    async () => ({ status: 200, body: { rows: Array(25000).fill(row) } }), 1), /page cap/iu);
});

test('discovery parsing requires positive metadata without inventing a cutoff from empty or final rows', () => {
  const { parseGscDiscovery, finalizedGscWindow } = load('main/sources/google-search-console/gsc-finality-discovery.js');
  const context = { task_id: DISCOVERY, site_url: site, country_filter: 'TUR', requested_date_start: '2026-08-31', requested_date_end: '2026-10-25' };
  const envelope = body => ({ schema_version: 1, request: { site_url: site, country_filter: 'TUR', search_type: 'web', data_state: 'all', dimensions: ['date'], start_date: '2026-08-31', end_date: '2026-10-25' }, raw_response: body, response_received_at: at, response_received_at_origin: 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT' });
  for (const body of [{}, { rows: [] }, { rows: [{ keys: ['2026-10-22'] }] }]) assert.equal(parseGscDiscovery(envelope(body), context).first_incomplete_date, undefined);
  assert.equal(parseGscDiscovery(envelope({ rows: [], metadata: { first_incomplete_date: '2026-10-23' } }), context).first_incomplete_date, '2026-10-23');
  for (const cutoff of [null, '2026-02-30', '2026-10-26', '2026-08-30']) assert.throws(() => parseGscDiscovery(envelope({ metadata: { first_incomplete_date: cutoff } }), context));
  assert.throws(() => finalizedGscWindow({ ...proof(), first_incomplete_date: undefined }, 'ws', site, new Date(at)));
  assert.throws(() => finalizedGscWindow({ ...proof(), request_start_date: '2026-10-01' }, 'ws', site, new Date(at)));
});

test('frozen Review rejects property, date, Job, proof and Pacific-day drift before any persistence', async () => {
  for (const mutation of ['property', 'date', 'job', 'proof', 'day', 'sources', 'task-identity']) {
    const f = fixture(); const r = await f.controller.reviewDraft(f.draft); const intent = structuredClone(r.reviewed_draft);
    if (mutation === 'property') f.setProperty('sc-domain:bitkimark.com');
    if (mutation === 'date') intent.resolved_configuration.sources[QUERY].date_ranges[0].requested_date_end = '2026-10-24';
    if (mutation === 'job') intent.resolved_configuration.sources[QUERY].date_ranges[0].job_key = 'gsc-query-previous-28';
    if (mutation === 'proof') f.setEvidence([{ ...proof(), artifact_sha256: 'b'.repeat(64) }]);
    if (mutation === 'day') f.setNow('2026-10-26T08:00:00.000Z');
    if (mutation === 'sources') intent.included_sources.push('google-ads-search-reporting');
    if (mutation === 'task-identity') {
      delete intent.reusable_configuration.sources[PAGE].task_id;
      for (const value of Object.values(intent.resolved_configuration.sources)) delete value.task_id;
    }
    await assert.rejects(f.controller.startDraft(intent), /GSC|property|Review|source/i, mutation);
    assert.equal(f.writes(), 0, mutation);
  }
});

test('discovery validator preserves inconclusive native evidence as LOW_DATA and invalid scope as INVALID_SCHEMA', async () => {
  const { GoogleSearchConsoleValidator } = load('main/sources/google-search-console/google-search-console-validator.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-native-proof-'));
  try {
    for (const [body, status] of [[{}, 'LOW_DATA'], [{ rows: [] }, 'LOW_DATA'], [{ rows: [], metadata: { first_incomplete_date: '2026-10-23' } }, 'VALID'], [{ metadata: { first_incomplete_date: 'invalid' } }, 'INVALID_SCHEMA']]) {
      const source = new GoogleSearchConsoleSource(site, async () => ({ status: 200, body }), () => new Date(at));
      const source_context = { task_id: DISCOVERY, site_url: site, search_type: 'web', country_filter: 'TUR', requested_date_start: '2026-08-31', requested_date_end: '2026-10-25' };
      const result = await source.collect({ source_context }); assert.equal(result.result_type, 'ARTIFACT_PRODUCED');
      const filename = path.join(dir, 'native.json'); fs.writeFileSync(filename, result.bytes);
      const validated = await new GoogleSearchConsoleValidator(PAGE).validate({ job: { source_id: PAGE, source_context }, artifact: { source_id: PAGE }, absolute_path: filename });
      assert.equal(validated.validation_status, status);
      assert.deepEqual(JSON.parse(fs.readFileSync(filename)).raw_response, body);
    }
  } finally { fs.rmSync(dir, { recursive: true }); }
});

for (const [sourceId, Source, keys] of [[QUERY, GoogleSearchConsoleQuerySource, ['q']], [PAGE, GoogleSearchConsoleSource, ['q', 'https://example.test/']]]) {
  test(`${sourceId}: scoped request reuses v2 proof before native report and rejects changed boundary without retargeting`, async () => {
    const f = fixture(); const r = await f.controller.reviewDraft(f.draft); const config = r.reviewed_draft.resolved_configuration.sources[sourceId];
    const context = { ...config.date_ranges[0], site_url: site, country_filter: 'TUR' };
    for (const cutoff of ['2026-10-23', '2026-10-24', undefined]) {
      const calls = []; const source = new Source(site, async request => {
        calls.push(request);
        if (request.body.dataState === 'final') return { status: 200, body: { rows: [] } };
        if (request.body.dataState === 'all') return { status: 200, body: cutoff === undefined ? {} : { metadata: { first_incomplete_date: cutoff } } };
        return { status: 200, body: { rows: [{ keys, clicks: 0, impressions: 2, ctr: 0, position: 1 }] } };
      }, () => new Date(at));
      const result = await source.collect({ source_context: context });
      if (cutoff === '2026-10-23') {
        assert.equal(result.result_type, 'ARTIFACT_PRODUCED'); assert.equal(calls.length, 3);
        assert.equal(result.acquisition_metadata.gsc_date_coverage.schema_version, 2);
        assert.deepEqual(calls[2].body.dimensions, keys.length === 1 ? ['query'] : ['query', 'page']);
        assert.equal(calls[2].body.dataState, undefined);
        assert.equal(JSON.parse(new TextDecoder().decode(result.bytes))[0].rows[0].clicks, 0);
        const { GoogleSearchConsoleValidator } = load('main/sources/google-search-console/google-search-console-validator.js');
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-scoped-validation-'));
        try {
          const filename = path.join(dir, 'native.json'); fs.writeFileSync(filename, result.bytes);
          const validator = new GoogleSearchConsoleValidator(sourceId);
          const validationContext = { job: { source_id: sourceId, source_context: context }, artifact: { source_id: sourceId }, absolute_path: filename, acquisition_metadata: result.acquisition_metadata };
          assert.equal((await validator.validate(validationContext)).validation_status, 'VALID');
          const tampered = structuredClone(validationContext); tampered.acquisition_metadata.gsc_date_coverage.finality_probe.request.site_url = 'sc-domain:other.test';
          assert.equal((await validator.validate(tampered)).validation_status, 'INVALID_SCHEMA');
        } finally { fs.rmSync(dir, { recursive: true }); }
      } else {
        assert.equal(result.result_type, 'ARTIFACT_PRODUCED'); assert.equal(calls.length, 2);
        assert.equal(result.preferred_filename, 'gsc-finality-blocked.json');
        const native = JSON.parse(new TextDecoder().decode(result.bytes));
        assert.equal(native.report_acquired, false);
        assert.deepEqual(native.gsc_date_coverage.finality_probe.raw_response, cutoff === undefined ? {} : { metadata: { first_incomplete_date: cutoff } });
        const { GoogleSearchConsoleValidator } = load('main/sources/google-search-console/google-search-console-validator.js');
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-blocked-proof-'));
        try {
          const filename = path.join(dir, 'candidate.json'); fs.writeFileSync(filename, result.bytes);
          const validation = await new GoogleSearchConsoleValidator(sourceId).validate({ job: { source_id: sourceId, source_context: context }, artifact: { source_id: sourceId }, absolute_path: filename, acquisition_metadata: result.acquisition_metadata });
          assert.equal(validation.validation_status, 'INVALID_SCHEMA');
        } finally { fs.rmSync(dir, { recursive: true }); }
      }
      for (const request of calls) assert.equal(request.body.dimensionFilterGroups[0].filters[0].expression, 'TUR');
      assert.equal(context.requested_date_end, '2026-10-22');
    }
    let calls = 0; const source = new Source(site, async () => { calls++; throw Error('Must not call'); }, () => new Date(at));
    assert.equal((await source.collect({ source_context: { ...context, site_url: 'sc-domain:bitkimark.com' } })).result_type, 'FAILED');
    assert.equal((await source.collect({ source_context: { ...context, finality_evidence: undefined } })).result_type, 'FAILED');
    assert.equal(calls, 0);
  });
}

test('accepted discovery reader verifies immutable provenance and does not reuse an older cutoff after an inconclusive latest probe', async () => {
  const { readAcceptedGscFinality } = load('main/sources/google-search-console/gsc-finality-evidence.js');
  const probe = { schema_version: 1, request: { site_url: site, country_filter: 'TUR', search_type: 'web', data_state: 'all', dimensions: ['date'], start_date: '2026-08-31', end_date: '2026-10-25' },
    raw_response: { metadata: { first_incomplete_date: '2026-10-23' } }, response_received_at: '2026-10-25T09:00:00.000Z', response_received_at_origin: 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT' };
  const context = { task_id: DISCOVERY, site_url: site, country_filter: 'TUR', requested_date_start: '2026-08-31', requested_date_end: '2026-10-25' };
  const bytes = Buffer.from(JSON.stringify(probe)); const later = Buffer.from(JSON.stringify({ ...probe, raw_response: {}, response_received_at: at }));
  const jobs = [0, 1].map(i => ({ job_id: 'j' + i, run_id: 'r' + i, source_id: PAGE, job_key: DISCOVERY, source_context: context, execution_status: 'COMPLETED', validation_status: i ? 'LOW_DATA' : 'VALID', accepted_artifact_id: 'a' + i }));
  const artifacts = [bytes, later].map((b, i) => ({ artifact_id: 'a' + i, run_id: 'r' + i, job_id: 'j' + i, source_id: PAGE, artifact_state: 'ACCEPTED', artifact_kind: 'RAW_SOURCE_FILE', attempt_number: 1, byte_size: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') }));
  const repository = { listRuns: () => jobs.map(j => ({ run_id: j.run_id })), getRun: id => ({ run_id: id, workspace_id: 'ws' }), listJobs: id => jobs.filter(j => j.run_id === id), getArtifact: id => artifacts.find(a => a.artifact_id === id),
    listAttempts: id => [{ attempt_id: 't' + id, job_id: id, attempt_number: 1, execution_status: 'COMPLETED', candidate_artifact_id: jobs.find(j => j.job_id === id).accepted_artifact_id, validation_id: 'v' + id }],
    getValidationSummary: id => { const j = jobs.find(j => 'v' + j.job_id === id); return { run_id: j.run_id, job_id: j.job_id, artifact_id: j.accepted_artifact_id, validation_id: id, validation_status: j.validation_status, checks_failed: 0 }; } };
  const loader = { readAcceptedJobArtifact: async (r, j) => ({ artifact: artifacts.find(a => a.run_id === r), requested_context: context, bytes: j === 'j0' ? bytes : later }) };
  assert.deepEqual(await readAcceptedGscFinality({ workspace_id: 'ws', site_url: site }, { repository, loader }), []);
  jobs.pop();
  const accepted = await readAcceptedGscFinality({ workspace_id: 'ws', site_url: site }, { repository, loader });
  assert.equal(accepted.length, 1); assert.equal(accepted[0].artifact_sha256, artifacts[0].sha256);
  assert.equal(accepted[0].first_incomplete_date, '2026-10-23');
  await assert.rejects(readAcceptedGscFinality({ workspace_id: 'foreign', site_url: site }, { repository, loader }), /Workspace/);
  const corrupt = { readAcceptedJobArtifact: async (...args) => ({ ...await loader.readAcceptedJobArtifact(...args), bytes: Buffer.from('{}') }) };
  await assert.rejects(readAcceptedGscFinality({ workspace_id: 'ws', site_url: site }, { repository, loader: corrupt }), /integrity/);
});

test('older LOW_DATA warning evidence cannot authorize Review and does not hide newer VALID finality evidence', async () => {
  const { readAcceptedGscFinality } = load('main/sources/google-search-console/gsc-finality-evidence.js');
  const context = { task_id: DISCOVERY, site_url: site, country_filter: 'TUR', requested_date_start: '2026-08-31', requested_date_end: '2026-10-25' };
  const makeRecord = (runId, jobId, artifactId, validationStatus, artifactState, response, receipt) => {
    const bytes = Buffer.from(JSON.stringify({ schema_version: 1, request: { site_url: site, country_filter: 'TUR', search_type: 'web', data_state: 'all', dimensions: ['date'], start_date: context.requested_date_start, end_date: context.requested_date_end },
      raw_response: response, response_received_at: receipt, response_received_at_origin: 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT' }));
    const job = { job_id: jobId, run_id: runId, source_id: PAGE, job_key: DISCOVERY, source_context: context, execution_status: 'COMPLETED', validation_status: validationStatus, accepted_artifact_id: artifactId };
    const artifact = { artifact_id: artifactId, run_id: runId, job_id: jobId, source_id: PAGE, artifact_state: artifactState, artifact_kind: 'RAW_SOURCE_FILE', attempt_number: 1,
      byte_size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    return { job, artifact, bytes };
  };
  const records = [makeRecord('older-run', 'older-job', 'artifact-a-low-data', 'LOW_DATA', 'ACCEPTED_WITH_WARNING', {}, '2026-10-25T09:29:50.030Z')];
  const repository = {
    listRuns: () => records.map(({ job }) => ({ run_id: job.run_id })),
    getRun: runId => ({ run_id: runId, workspace_id: 'ws' }),
    listJobs: runId => records.filter(({ job }) => job.run_id === runId).map(({ job }) => job),
    getArtifact: artifactId => records.find(({ artifact }) => artifact.artifact_id === artifactId)?.artifact,
    listAttempts: jobId => {
      const record = records.find(({ job }) => job.job_id === jobId);
      return [{ attempt_id: `attempt-${jobId}`, job_id: jobId, attempt_number: 1, execution_status: 'COMPLETED',
        candidate_artifact_id: record.artifact.artifact_id, validation_id: `validation-${jobId}` }];
    },
    getValidationSummary: validationId => {
      const record = records.find(({ job }) => `validation-${job.job_id}` === validationId);
      return { run_id: record.job.run_id, job_id: record.job.job_id, artifact_id: record.artifact.artifact_id,
        validation_id: validationId, validation_status: record.job.validation_status, checks_failed: 0 };
    },
  };
  const loader = { readAcceptedJobArtifact: async (_runId, jobId) => {
    const record = records.find(({ job }) => job.job_id === jobId);
    return { artifact: record.artifact, requested_context: context, bytes: record.bytes };
  } };
  const f = fixture();
  f.setEvidence(await readAcceptedGscFinality({ workspace_id: 'ws', site_url: site }, { repository, loader }));
  const lowDataReview = await f.controller.reviewDraft(f.draft);
  assert.equal(lowDataReview.can_start, false);
  assert.equal(lowDataReview.reviewed_draft, null);

  records.push(makeRecord('newer-run', 'newer-job', 'artifact-z-valid', 'VALID', 'ACCEPTED',
    { metadata: { first_incomplete_date: '2026-10-24' } }, '2026-10-25T09:30:00.000Z'));
  const evidence = await readAcceptedGscFinality({ workspace_id: 'ws', site_url: site }, { repository, loader });
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].run_id, 'newer-run');
  assert.equal(evidence[0].first_incomplete_date, '2026-10-24');
  f.setEvidence(evidence);
  const review = await f.controller.reviewDraft(f.draft);
  assert.equal(review.job_count, 2);
  assert.equal(review.can_start, true);
  const sources = review.reviewed_draft.resolved_configuration.sources;
  assert.deepEqual(Object.keys(sources).sort(), [QUERY, PAGE].sort());
  for (const source of [QUERY, PAGE]) {
    assert.deepEqual(sources[source].date_ranges.map(range => [range.requested_date_start, range.requested_date_end]), [['2026-09-26', '2026-10-23']]);
  }
  assert.equal(f.writes(), 0);
});

test('page-cap native candidate survives source collection and is rejected by validation', async () => {
  const { GscPaginationLimitError } = load('main/sources/google-search-console/query-page-adapter.js');
  const { GoogleSearchConsoleValidator } = load('main/sources/google-search-console/google-search-console-validator.js');
  const pages = [{ rows: [{ keys: ['q', 'https://example.test/'], clicks: 0, impressions: 2, ctr: 0, position: 1 }] }];
  const source = new GoogleSearchConsoleSource(site, async () => { throw new GscPaginationLimitError(pages, 1); });
  const source_context = { requested_date_start: '2026-09-25', requested_date_end: '2026-10-22', site_url: site };
  const result = await source.collect({ source_context });
  assert.equal(result.result_type, 'ARTIFACT_PRODUCED'); assert.deepEqual(JSON.parse(new TextDecoder().decode(result.bytes)), pages);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-cap-'));
  try {
    const filename = path.join(dir, 'candidate.json'); fs.writeFileSync(filename, result.bytes);
    const validation = await new GoogleSearchConsoleValidator(PAGE).validate({ job: { source_id: PAGE, source_context }, artifact: { source_id: PAGE }, absolute_path: filename, acquisition_metadata: result.acquisition_metadata });
    assert.equal(validation.validation_status, 'INVALID_SCHEMA'); assert.match(validation.findings[0].message, /page cap/);
  } finally { fs.rmSync(dir, { recursive: true }); }
});

test('frozen two-Job intent reserves the identical property/window/proof through the existing lifecycle in disposable SQLite', async () => {
  const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
  const { StateRepository } = load('main/storage/state-repository.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-two-job-intent-'));
  let repository;
  try {
    const directories = Object.fromEntries(['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads'].map(key => [key, path.join(dir, key)]));
    directories.app_data_root = dir; directories.runs = path.join(directories.data, 'runs');
    for (const value of Object.values(directories)) fs.mkdirSync(value, { recursive: true });
    assert.equal(initializeDatabase(directories).status, 'READY'); repository = new StateRepository(getDatabasePath(directories));
    const workspace = repository.createWorkspace({ workspace_name: 'Disposable GSC intent QA' });
    repository.upsertSourceConnection({ workspace_id: workspace.workspace_id, source_id: PAGE, credential_ref: 'synthetic-no-secret', safe_metadata: { site_url: site } });
    const accepted = { ...proof(), workspace_id: workspace.workspace_id };
    const controller = new DesktopMultiSourceController({ repository, source_order: [QUERY, PAGE], application_version: 'synthetic', now: () => new Date(at),
      readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) }, load_gsc_finality: async () => [accepted] });
    const draft = await controller.createDraft({ workspace_id: workspace.workspace_id, origin: { kind: 'BLANK' } });
    draft.reusable_configuration = { sources: { [PAGE]: { included: true, task_id: TASK, site_url: site } } };
    const before = repository.listSavedCollectionPresets(workspace.workspace_id);
    const review = await controller.reviewDraft(draft); assert.equal(repository.listRuns(workspace.workspace_id).length, 0);
    const state = await controller.startDraft(review.reviewed_draft);
    assert.equal(state.jobs.length, 2);
    assert.deepEqual(state.jobs.map(j => j.job_key).sort(), ['gsc-query-current-28', 'gsc-query-page-current-28-days']);
    for (const job of state.jobs) {
      assert.equal(job.source_context.site_url, site); assert.equal(job.source_context.requested_date_start, '2026-09-25');
      assert.equal(job.source_context.requested_date_end, '2026-10-22'); assert.equal(job.source_context.country_filter, 'TUR');
      assert.deepEqual(job.source_context.finality_evidence, accepted);
      assert.equal(repository.listAttempts(job.job_id).length, 0, 'No executor/provider invoked by reservation-only QA');
    }
    assert.deepEqual(repository.listSavedCollectionPresets(workspace.workspace_id), before);
  } finally { repository?.close(); fs.rmSync(dir, { recursive: true }); }
});

test('capped scoped reports preserve already acquired v2 companion responses with native candidate pages', async () => {
  const { GscPaginationLimitError } = load('main/sources/google-search-console/query-page-adapter.js');
  const f = fixture(); const review = await f.controller.reviewDraft(f.draft);
  for (const [id, Source] of [[QUERY, GoogleSearchConsoleQuerySource], [PAGE, GoogleSearchConsoleSource]]) {
    const config = review.reviewed_draft.resolved_configuration.sources[id];
    const context = { ...config.date_ranges[0], site_url: site, country_filter: 'TUR' };
    const source = new Source(site, async request => {
      if (request.body.dataState === 'final') return { status: 200, body: { rows: [] } };
      if (request.body.dataState === 'all') return { status: 200, body: { metadata: { first_incomplete_date: '2026-10-23' } } };
      throw new GscPaginationLimitError([{ rows: [] }], 1);
    }, () => new Date(at));
    const result = await source.collect({ source_context: context });
    assert.equal(result.result_type, 'ARTIFACT_PRODUCED');
    assert.equal(result.acquisition_metadata.gsc_pagination.status, 'PAGE_CAP_REACHED');
    assert.equal(result.acquisition_metadata.gsc_date_coverage.schema_version, 2);
  }
});
