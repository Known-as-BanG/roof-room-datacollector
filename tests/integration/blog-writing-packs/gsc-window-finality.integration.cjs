const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { fixture, syntheticRequirements } = require('./blog-v2-readiness-fixture.cjs');
const load = (file) => require(path.join(process.argv[2], file));
const { GoogleSearchConsoleSource } = load('main/sources/google-search-console/google-search-console-source.js');
const { GoogleSearchConsoleValidator } = load('main/sources/google-search-console/google-search-console-validator.js');
const { inspectGscDateCoverage } = load('main/sources/google-search-console/gsc-date-coverage.js');
const received = '2026-10-01T10:00:00.000Z';
const reference = '2026-10-01T11:00:00.000Z';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const request = { site_url: 'sc-domain:example.test', search_type: 'web', start_date: '2026-09-01', end_date: '2026-09-28', dimensions: ['date'], data_state: 'final' };
const support = () => ({ schema_version: 2, request: structuredClone(request),
  query_page_request_started_at: received, query_page_request_started_at_origin: 'COLLECTOR_OBSERVED_REQUEST_START',
  response_received_at: received, response_received_at_origin: 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT',
  raw_response: { rows: [{ keys: ['2026-09-15'], clicks: 0, impressions: 1, ctr: 0, position: 2 }] },
  finality_probe: { request: { ...structuredClone(request), end_date: '2026-10-01', data_state: 'all' },
    response_received_at: received, response_received_at_origin: 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT',
    raw_response: { metadata: { first_incomplete_date: '2026-09-29' }, rows: [] } },
});
const context = () => ({ site_url: request.site_url, requested_date_start: request.start_date, requested_date_end: request.end_date });
const bind = (f, selection, evidence) => {
  const job = f.jobs.get(selection.job_id); Object.assign(job.source_context, context());
  const artifact = f.artifacts.get(selection.artifact_id);
  const attempt = [...f.attempts.values()].find((a) => a.job_id === job.job_id);
  const filename = path.join(f.root, 'runs', job.run_id, job.source_id, 'metadata', `${job.job_key}.metadata.json`);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, JSON.stringify({ schema_version: 2, source_id: job.source_id, source_mode: 'OFFICIAL_API',
    run_id: job.run_id, job_id: job.job_id, job_key: job.job_key, attempt_id: attempt.attempt_id, attempt_number: 1,
    raw_artifact_id: artifact.artifact_id, raw_relative_path: artifact.relative_path, source_context: job.source_context,
    acquisition_metadata: { gsc_date_coverage: evidence } }));
  return filename;
};

test('same-Attempt acquisition preserves raw Query × Page and final/all responses, exact requests and observed receipts', async () => {
  const calls = []; const evidence = support();
  const queryPage = { rows: [{ keys: ['query', 'https://example.test/p'], clicks: 1, impressions: 2, ctr: 0.5, position: 1 }], responseAggregationType: 'byPage' };
  const source = new GoogleSearchConsoleSource(request.site_url, async (r) => {
    calls.push(structuredClone(r));
    return { status: 200, body: r.body.dimensions[0] === 'query' ? queryPage : r.body.dataState === 'final' ? evidence.raw_response : evidence.finality_probe.raw_response };
  }, () => new Date(received));
  const result = await source.collect({ source_context: context() });
  assert.equal(result.result_type, 'ARTIFACT_PRODUCED');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map((r) => [r.body.dimensions, r.body.dataState]), [[['date'], 'final'], [['date'], 'all'], [['query', 'page'], undefined]]);
  assert.equal(calls[1].body.startDate, request.start_date);
  assert.equal(calls[1].body.endDate, '2026-10-01');
  assert.ok(calls.every((r) => r.url.includes(encodeURIComponent(request.site_url))));
  assert.deepEqual(JSON.parse(Buffer.from(result.bytes)), [queryPage]);
  assert.deepEqual(result.acquisition_metadata.gsc_date_coverage, evidence);
});

test('provider cutoff proves all selected days finalized despite missing reported dates, without synthetic metrics', async () => {
  const f = fixture(); const s = f.add('finalized-window', 'google-search-console-query-page', 'QUERY_PAGE');
  const filename = bind(f, s, support()); const metadata = fs.readFileSync(filename);
  const rawPath = path.join(f.root, 'runs', s.run_id, 'raw.json'); const raw = fs.readFileSync(rawPath);
  const validation = await new GoogleSearchConsoleValidator('google-search-console-query-page').validate({ job: f.jobs.get(s.job_id), artifact: f.artifacts.get(s.artifact_id), absolute_path: rawPath, acquisition_metadata: { gsc_date_coverage: support() } });
  assert.equal(validation.validation_status, 'VALID');
  const draft = await f.persist([s], reference);
  const result = await f.evaluate(syntheticRequirements(), reference);
  const check = result.field_checks[0];
  assert.equal(check.gsc_date_coverage.status, 'FINALIZED_28_DAY_WINDOW');
  assert.equal(check.gsc_date_coverage.finality.status, 'SUPPORTED');
  assert.equal(check.gsc_date_coverage.finality.first_incomplete_date, '2026-09-29');
  assert.equal(check.gsc_date_coverage.missing_dates.length, 27);
  assert.equal(check.row_count, 1);
  assert.ok(!result.blockers.some((b) => ['gsc_finality', 'gsc_date_coverage'].includes(b.requirement_id)));
  assert.equal(result.datasets.find((d) => d.dataset_type === 'QUERY_PAGE').coverage_status, 'SATISFIED');
  assert.deepEqual(fs.readFileSync(rawPath), raw); assert.deepEqual(fs.readFileSync(filename), metadata);
  assert.equal(draft.selected_evidence[0].gsc_date_coverage.metadata_sha256, hash(metadata));
  const publication = await f.evaluate(syntheticRequirements(), reference, 'PUBLICATION');
  assert.ok(!publication.blockers.some((b) => b.requirement_id === 'gsc_finality'));
  assert.ok(publication.blockers.some((b) => b.requirement_id === 'gsc_latest_window'), 'Historical cutoff must not establish latest eligibility at publication.');
});

for (const [label, mutate, status] of [
  ['start boundary incomplete', (e) => { e.finality_probe.raw_response.metadata.first_incomplete_date = '2026-09-01'; }, 'INCOMPLETE_WINDOW'],
  ['end boundary incomplete', (e) => { e.finality_probe.raw_response.metadata.first_incomplete_date = '2026-09-28'; }, 'INCOMPLETE_WINDOW'],
  ['missing metadata', (e) => { delete e.finality_probe.raw_response.metadata; }, 'MISSING_BOUNDARY'],
  ['empty metadata', (e) => { e.finality_probe.raw_response.metadata = {}; }, 'MISSING_BOUNDARY'],
  ['missing proof', (e) => { delete e.finality_probe; e.schema_version = 1; }, 'MISSING_PROOF'],
  ['failed proof', (e) => { e.finality_probe = { unavailable: 'REQUEST_FAILED' }; }, 'MISSING_PROOF'],
  ['wrong property', (e) => { e.finality_probe.request.site_url = 'sc-domain:wrong.test'; }, 'CONTEXT_MISMATCH'],
  ['wrong start', (e) => { e.finality_probe.request.start_date = '2026-09-02'; }, 'CONTEXT_MISMATCH'],
  ['wrong country', (e) => { e.finality_probe.request.country_filter = 'TUR'; }, 'CONTEXT_MISMATCH'],
  ['future receipt', (e) => { e.finality_probe.response_received_at = '2026-10-02T10:00:00.000Z'; }, 'FUTURE_EVIDENCE'],
  ['proof obtained after Query × Page started', (e) => { e.query_page_request_started_at = '2026-10-01T09:59:59.000Z'; }, 'CONTEXT_MISMATCH'],
  ['missing Query × Page timing', (e) => { delete e.query_page_request_started_at; delete e.query_page_request_started_at_origin; }, 'MISSING_PROOF'],
]) test(`readiness retains accepted evidence and specific finality blocker for ${label}`, async () => {
  const f = fixture(); const s = f.add('blocked-window', 'google-search-console-query-page', 'QUERY_PAGE');
  const e = support(); mutate(e); const filename = bind(f, s, e); const bytes = fs.readFileSync(filename);
  const draft = await f.persist([s], reference); const result = await f.evaluate(syntheticRequirements(), reference);
  assert.equal(result.field_checks[0].gsc_date_coverage.finality.status, status);
  assert.ok(result.blockers.some((b) => b.requirement_id === 'gsc_finality' && b.actual.includes(status)));
  assert.deepEqual(result.selected_evidence, draft.selected_evidence); assert.deepEqual(fs.readFileSync(filename), bytes);
});

test('unreported dates are neither zero nor incomplete when positive boundary supports the window', () => {
  const e = support(); e.raw_response = {}; e.finality_probe.raw_response.rows = [];
  const inspected = inspectGscDateCoverage(e, context(), reference);
  assert.equal(inspected.status, 'FINALIZED_28_DAY_WINDOW');
  assert.deepEqual(inspected.observed_dates, []); assert.equal(inspected.missing_dates.length, 28);
  assert.deepEqual(e.raw_response, {});
});

test('invalid or ambiguous cutoff cannot establish whole-window finality', () => {
  for (const cutoff of [null, '', '2026-02-30', '2026-08-31', '2026-10-02']) {
    const e = support(); e.finality_probe.raw_response.metadata.first_incomplete_date = cutoff;
    assert.equal(inspectGscDateCoverage(e, context(), reference).finality.status, 'INVALID_PROOF');
  }
  const e = support(); e.finality_probe.request.data_state = 'final';
  assert.equal(inspectGscDateCoverage(e, context(), reference).finality.status, 'INVALID_PROOF');
});

test('30-day Query × Page evidence and mismatched selected endpoints never become 28-day evidence', () => {
  const e = support();
  assert.equal(inspectGscDateCoverage(e, { ...context(), requested_date_end: '2026-09-30' }, reference).status, 'CONTEXT_MISMATCH');
  e.request.end_date = '2026-09-30';
  assert.equal(inspectGscDateCoverage(e, { ...context(), requested_date_end: '2026-09-30' }, reference).status, 'CONTEXT_MISMATCH');
});

test('a finalized historical window cannot substitute for the latest 28-day interval supported by the captured cutoff', async () => {
  const f = fixture(); const s = f.add('historical-window', 'google-search-console-query-page', 'QUERY_PAGE');
  const e = support(); e.finality_probe.raw_response.metadata.first_incomplete_date = '2026-09-30';
  bind(f, s, e); await f.persist([s], reference);
  const result = await f.evaluate(syntheticRequirements(), reference);
  assert.equal(result.field_checks[0].gsc_date_coverage.finality.status, 'SUPPORTED');
  assert.ok(result.blockers.some((b) => b.requirement_id === 'gsc_latest_window' && b.code === 'WINDOW_MISMATCH'));
  assert.equal(result.datasets.find((d) => d.dataset_type === 'QUERY_PAGE').coverage_status, 'BLOCKED');
});

test('Query × Page web semantics cannot be rewritten by matching image request contexts', () => {
  const e = support(); e.request.search_type = 'image'; e.finality_probe.request.search_type = 'image';
  assert.equal(inspectGscDateCoverage(e, { ...context(), search_type: 'image' }, reference).status, 'CONTEXT_MISMATCH');
});

test('unavailable provider probe preserves successfully collected Query × Page instead of failing or retrying', async () => {
  let calls = 0;
  const source = new GoogleSearchConsoleSource(request.site_url, async (r) => {
    calls += 1;
    if (r.body.dataState === 'all') return { status: 429, body: { secret: 'never retained' } };
    return { status: 200, body: r.body.dimensions[0] === 'date' ? support().raw_response : { rows: [] } };
  }, () => new Date(received));
  const result = await source.collect({ source_context: context() });
  assert.equal(result.result_type, 'ARTIFACT_PRODUCED'); assert.equal(calls, 3);
  assert.deepEqual(result.acquisition_metadata.gsc_date_coverage.finality_probe, { unavailable: 'REQUEST_FAILED' });
  assert.ok(!JSON.stringify(result).includes('never retained'));
});

test('malformed successful probe remains raw supporting evidence without invalidating native Query × Page', async () => {
  for (const raw_response of [
    null, [],
    { rows: [], metadata: { first_incomplete_date: null } },
    { rows: [], metadata: { first_incomplete_date: '2026-02-30' } },
    { rows: [], metadata: { first_incomplete_date: '2026-10-02' } },
    { rows: [], metadata: { first_incomplete_hour: '2026-10-01T00:00:00-07:00' } },
  ]) {
    const f = fixture(); const s = f.add('malformed-probe', 'google-search-console-query-page', 'QUERY_PAGE');
    const rawPath = path.join(f.root, 'runs', s.run_id, 'raw.json');
    const queryPage = JSON.parse(fs.readFileSync(rawPath))[0];
    const source = new GoogleSearchConsoleSource(request.site_url, async (r) => ({ status: 200,
      body: r.body.dimensions[0] === 'query' ? queryPage : r.body.dataState === 'all' ? raw_response : support().raw_response,
    }), () => new Date(received));
    const result = await source.collect({ source_context: context() });
    assert.equal(result.result_type, 'ARTIFACT_PRODUCED');
    assert.deepEqual(result.acquisition_metadata.gsc_date_coverage.finality_probe.raw_response, raw_response);
    const validation = await new GoogleSearchConsoleValidator('google-search-console-query-page').validate({
      job: f.jobs.get(s.job_id), artifact: f.artifacts.get(s.artifact_id), absolute_path: rawPath, acquisition_metadata: result.acquisition_metadata,
    });
    assert.equal(validation.validation_status, 'VALID');
    bind(f, s, result.acquisition_metadata.gsc_date_coverage); await f.persist([s], reference);
    const evaluated = await f.evaluate(syntheticRequirements(), reference);
    assert.equal(evaluated.field_checks[0].gsc_date_coverage.finality.status, 'INVALID_PROOF');
    assert.ok(evaluated.blockers.some((b) => b.requirement_id === 'gsc_finality'));
  }
});

test('failure of the existing final/date companion retains Query × Page without retrying supporting requests', async () => {
  let calls = 0;
  const source = new GoogleSearchConsoleSource(request.site_url, async (r) => {
    calls += 1;
    if (r.body.dimensions[0] === 'date') throw new Error('unavailable provider');
    return { status: 200, body: { rows: [] } };
  }, () => new Date(received));
  const result = await source.collect({ source_context: context() });
  assert.equal(result.result_type, 'ARTIFACT_PRODUCED');
  assert.equal(calls, 2);
  assert.deepEqual(JSON.parse(Buffer.from(result.bytes)), [{ rows: [] }]);
  assert.equal(result.acquisition_metadata.gsc_date_coverage_unavailable, 'REQUEST_FAILED');
});

test('probe follows Pacific calendar across UTC midnight without inventing a lag or future day', async () => {
  const calls = [];
  const source = new GoogleSearchConsoleSource(request.site_url, async (r) => {
    calls.push(r);
    return { status: 200, body: r.body.dimensions[0] === 'query' ? { rows: [] } : r.body.dataState === 'all' ? support().finality_probe.raw_response : support().raw_response };
  }, () => new Date('2026-10-01T01:00:00.000Z'));
  const result = await source.collect({ source_context: context() });
  assert.equal(calls[1].body.endDate, '2026-09-30');
  assert.equal(result.acquisition_metadata.gsc_date_coverage.finality_probe.response_received_at, '2026-10-01T01:00:00.000Z');
});

test('frozen proof hash and Attempt identities reject later changes without amending the draft', async () => {
  for (const damage of ['hash', 'attempt']) {
    const f = fixture(); const s = f.add('proof-integrity', 'google-search-console-query-page', 'QUERY_PAGE');
    const filename = bind(f, s, support()); const draft = await f.persist([s], reference);
    if (damage === 'hash') fs.appendFileSync(filename, ' ');
    else { const e = JSON.parse(fs.readFileSync(filename)); e.attempt_id = 'other'; fs.writeFileSync(filename, JSON.stringify(e)); }
    const result = await f.evaluate(syntheticRequirements(), reference);
    assert.ok(result.blockers.some((b) => ['ARTIFACT_INTEGRITY_FAILED', 'MEMBERSHIP_CHANGED', 'EVIDENCE_INVALID'].includes(b.code)));
    assert.deepEqual(await f.store.readDraft('draft'), draft);
  }
});
