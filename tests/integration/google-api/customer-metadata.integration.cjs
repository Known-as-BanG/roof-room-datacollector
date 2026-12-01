const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { test } = require('node:test');
const [build, work] = process.argv.slice(2);
const load = (file) => require(path.join(build, file));
const optional = (file) => fs.existsSync(path.join(build, file)) ? load(file) : {};
const api = optional('main/sources/google-ads/customer-metadata.js');
const evidence = optional('main/sources/google-ads/customer-metadata-evidence.js');
const SOURCE = 'google-ads-customer-metadata';
const CUSTOMER = '1234567890';
const context = () => ({ source_id: SOURCE, source_mode: 'OFFICIAL_API', dataset_type: 'CUSTOMER_METADATA',
  resource_mode: 'customer', customer_id: CUSTOMER, dataset_schema_version: 1 });
const row = (id = CUSTOMER, timeZone = 'Europe/Istanbul') => ({ customer: { id, timeZone, resourceName: `customers/${id}` } });
const raw = (rows = [row()]) => Buffer.from(JSON.stringify([{ results: rows, fieldMask: 'customer.id,customer.timeZone' }], null, 2));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('metadata context and single-Job plan freeze only the bounded official customer lookup', () => {
  assert.equal(typeof api.createGoogleAdsCustomerMetadataJobPlan, 'function');
  assert.deepEqual(api.createGoogleAdsCustomerMetadataJobPlan(CUSTOMER), {
    source_id: SOURCE, job_key: 'CUSTOMER_METADATA', query_group_id: null, source_context: context(),
  });
  for (const change of [{ customer_id: '' }, { customer_id: '123-456-7890' }, { resource_mode: 'campaign' },
    { source_mode: 'FILE_IMPORT' }, { dataset_type: 'SEARCH_TERMS' }, { dataset_schema_version: 2 },
    { file_path: '/tmp/capture.json' }, { time_zone: 'Europe/Istanbul' }, { query: 'other query' }]) {
    assert.throws(() => api.requireGoogleAdsCustomerMetadataContext({ ...context(), ...change }));
  }
});

test('native parser preserves provider timezone, separates canonical identity and never supplies a fallback', () => {
  assert.equal(typeof api.parseGoogleAdsCustomerMetadata, 'function');
  assert.deepEqual(api.parseGoogleAdsCustomerMetadata(raw(), CUSTOMER), {
    customer_id: CUSTOMER, provider_time_zone: 'Europe/Istanbul', time_zone: 'Europe/Istanbul',
  });
  assert.equal(api.parseGoogleAdsCustomerMetadata(raw([row(CUSTOMER, 'UTC')]), CUSTOMER).time_zone, 'UTC');
  for (const rows of [[], [row('9876543210')], [row(), row(CUSTOMER, 'UTC')], [row(), row()],
    [{ customer: { timeZone: 'Europe/Istanbul' } }], [{ customer: { id: CUSTOMER } }],
    [row(CUSTOMER, '')], [row(CUSTOMER, 'Invalid/Zone')], [row(CUSTOMER, '+03:00')],
    [row(CUSTOMER, 'CST')], [row(CUSTOMER, 3)], [row(CUSTOMER, ' Europe/Istanbul ')],
    [{ customer: { ...row().customer, resourceName: 'customers/9876543210' } }]]) {
    assert.throws(() => api.parseGoogleAdsCustomerMetadata(raw(rows), CUSTOMER));
  }
  for (const bytes of [Buffer.from('not json'), Buffer.from('{}'), Buffer.from('[]'),
    Buffer.from(JSON.stringify([{ customer_id: CUSTOMER, time_zone: 'Europe/Istanbul' }])),
    Buffer.from([0xff])]) assert.throws(() => api.parseGoogleAdsCustomerMetadata(bytes, CUSTOMER));
});

test('collection is one fixed metadata request with exact bytes; bad scopes fail before requesting', async () => {
  assert.equal(typeof api.GoogleAdsCustomerMetadataSource, 'function');
  const requests = []; const bytes = raw();
  const source = new api.GoogleAdsCustomerMetadataSource(CUSTOMER, async (request) => {
    requests.push(request); return { status: 200, body: JSON.parse(bytes), raw_body: bytes };
  });
  const input = { source_id: SOURCE, job_key: 'CUSTOMER_METADATA', source_context: context() };
  for (const changed of [{ ...input, job_key: 'SEARCH_TERMS' }, { ...input, source_id: 'google-ads-search-terms' },
    { ...input, source_context: { ...context(), customer_id: '9876543210' } }]) {
    assert.equal((await source.collect(changed)).result_type, 'FAILED');
  }
  assert.equal(requests.length, 0);
  const result = await source.collect(input);
  assert.equal(result.result_type, 'ARTIFACT_PRODUCED');
  assert.deepEqual(result.bytes, bytes);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].body, { query: 'SELECT customer.id, customer.time_zone FROM customer' });
  assert.equal(requests[0].url, `https://googleads.googleapis.com/v25/customers/${CUSTOMER}/googleAds:searchStream`);
  assert.equal(result.acquisition_metadata.query, requests[0].body.query);
  assert.equal(result.acquisition_metadata.response_status, 200);
  assert.ok(Number.isFinite(Date.parse(result.acquisition_metadata.response_received_at)));
});

test('missing original bytes and provider failures cannot become artifacts or trigger local retries', async () => {
  assert.equal(typeof api.GoogleAdsCustomerMetadataSource, 'function');
  for (const failure of ['missing-bytes', 'http', 'throw']) {
    let count = 0;
    const source = new api.GoogleAdsCustomerMetadataSource(CUSTOMER, async () => {
      count++;
      if (failure === 'throw') throw new Error('private-provider-detail');
      return failure === 'http' ? { status: 400, body: { error: 'private-provider-detail' }, raw_body: raw() }
        : { status: 200, body: JSON.parse(raw()) };
    });
    const result = await source.collect({ source_id: SOURCE, job_key: 'CUSTOMER_METADATA', source_context: context() });
    assert.equal(result.result_type, 'FAILED'); assert.equal(count, 1);
    assert.equal(JSON.stringify(result).includes('private-provider-detail'), false);
  }
});

const fixture = async (t, rows = [row()]) => {
  assert.equal(typeof api.createGoogleAdsCustomerMetadataJobPlan, 'function');
  const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
  const { StateRepository } = load('main/storage/state-repository.js');
  const { StorageManager } = load('main/storage/storage-manager.js');
  const { ProductionDataPackageLoader } = load('main/export/production-data-package-loader.js');
  const { createProductionCollectionRuntime } = load('main/app/production-collection-runtime.js');
  fs.mkdirSync(work, { recursive: true }); const root = fs.mkdtempSync(path.join(work, 'metadata-'));
  const directories = Object.fromEntries(['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads']
    .map((key) => [key, path.join(root, key)]));
  directories.app_data_root = root; directories.runs = path.join(directories.data, 'runs');
  for (const dir of Object.values(directories)) fs.mkdirSync(dir, { recursive: true });
  assert.equal(initializeDatabase(directories).status, 'READY');
  let repository = new StateRepository(getDatabasePath(directories)); t.after(() => repository.close());
  const workspace = repository.createWorkspace({ workspace_name: 'Synthetic metadata' });
  repository.upsertSourceConnection({ workspace_id: workspace.workspace_id, source_id: 'google-ads-search-terms',
    credential_ref: 'synthetic-oauth', safe_metadata: { customer_id: CUSTOMER } });
  const bytes = raw(rows); let requests = 0;
  const previousFetch = globalThis.fetch; t.after(() => { globalThis.fetch = previousFetch; });
  globalThis.fetch = async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'synthetic', expires_in: 3600 });
    assert.equal(url, `https://googleads.googleapis.com/v25/customers/${CUSTOMER}/googleAds:searchStream`);
    assert.deepEqual(JSON.parse(options.body), { query: 'SELECT customer.id, customer.time_zone FROM customer' });
    requests++; return new Response(bytes, { headers: { 'Content-Type': 'application/json' } });
  };
  const runtime = createProductionCollectionRuntime({ repository, directories,
    credentialStore: { readCredential: async () => JSON.stringify({ client_id: 'synthetic', refresh_token: 'synthetic' }) },
    googleTrendsSource: { id: 'google-trends', name: 'Unused synthetic source' } });
  assert.ok(runtime.source_registry.get(SOURCE), 'Production registry must register customer metadata');
  const plan = api.createGoogleAdsCustomerMetadataJobPlan(CUSTOMER);
  const reservation = repository.reserveRunFromJobPlans({ workspace_id: workspace.workspace_id, application_version: 'synthetic-test',
    configuration_snapshot: { sources: { [SOURCE]: context() } }, reusable_configuration: { sources: {} }, job_plans: [plan] });
  await runtime.orchestrator.runUntilBlocked(reservation.run.run_id);
  const run_id = reservation.run.run_id; const job = repository.listJobs(run_id)[0];
  const storage = new StorageManager(directories);
  return { root, bytes, workspace, run_id, job, storage, get repository() { return repository; }, requests: () => requests,
    loader: () => new ProductionDataPackageLoader(repository, storage),
    reopen: () => { repository.close(); repository = new StateRepository(getDatabasePath(directories)); } };
};

test('Core persists native bytes, VALID lineage and a verifiable explicit reference across reopen', async (t) => {
  const f = await fixture(t); assert.equal(f.requests(), 1);
  assert.equal(f.job.execution_status, 'COMPLETED'); assert.equal(f.job.validation_status, 'VALID');
  const artifact = f.repository.getArtifact(f.job.accepted_artifact_id);
  const attempt = f.repository.listAttempts(f.job.job_id)[0];
  const validation = f.repository.getValidationSummary(attempt.validation_id);
  assert.equal(artifact.artifact_state, 'ACCEPTED'); assert.equal(artifact.sha256, sha(f.bytes));
  assert.equal(validation.artifact_id, artifact.artifact_id);
  assert.deepEqual(fs.readFileSync(f.storage.resolveRunRelativePath(f.run_id, artifact.relative_path)), f.bytes);
  const reference = { workspace_id: f.workspace.workspace_id, customer_id: CUSTOMER,
    run_id: f.run_id, job_id: f.job.job_id, artifact_id: artifact.artifact_id };
  const validator = new api.GoogleAdsCustomerMetadataValidator();
  const validationInput = { run: f.repository.getRun(f.run_id), job: f.job, attempt, artifact,
    source_context: f.job.source_context, absolute_path: f.storage.resolveRunRelativePath(f.run_id, artifact.relative_path) };
  assert.equal((await validator.validate(validationInput)).validation_status, 'INVALID_SCHEMA',
    'Semantically valid response bytes without a Core acquisition receipt do not qualify');
  f.reopen();
  const proof = await evidence.readAcceptedGoogleAdsCustomerMetadata(reference, { repository: f.repository, loader: f.loader() });
  assert.equal(proof.customer_id, CUSTOMER); assert.equal(proof.provider_time_zone, 'Europe/Istanbul');
  assert.equal(proof.time_zone, 'Europe/Istanbul'); assert.equal(proof.artifact_sha256, sha(f.bytes));
  assert.equal(proof.attempt_id, attempt.attempt_id); assert.equal(proof.validation_id, validation.validation_id);
  assert.equal(proof.artifact_id, artifact.artifact_id); assert.equal(proof.source_id, SOURCE);
  assert.deepEqual(await evidence.readAcceptedGoogleAdsCustomerMetadata(reference, { repository: f.repository, loader: f.loader() }), proof);
  for (const change of [{ workspace_id: 'foreign' }, { customer_id: '9876543210' }, { artifact_id: 'foreign' }, { job_id: 'foreign' }]) {
    await assert.rejects(evidence.readAcceptedGoogleAdsCustomerMetadata({ ...reference, ...change }, { repository: f.repository, loader: f.loader() }));
  }
  const badRepository = (change) => new Proxy(f.repository, { get(target, key) {
    if (key in change) return change[key]; const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
  } });
  for (const change of [
    { getValidationSummary: () => ({ ...validation, validation_status: 'LOW_DATA' }) },
    { getValidationSummary: () => ({ ...validation, artifact_id: 'foreign' }) },
    { listAttempts: () => [{ ...attempt, candidate_artifact_id: 'foreign' }] },
    { listAttempts: () => [{ ...attempt, execution_status: 'FAILED' }] },
    { listJobs: () => [{ ...f.job, source_id: 'google-ads-search-terms' }] },
  ]) await assert.rejects(evidence.readAcceptedGoogleAdsCustomerMetadata(reference,
    { repository: badRepository(change), loader: f.loader() }));
  await assert.rejects(evidence.readAcceptedGoogleAdsCustomerMetadata(reference, { repository: f.repository,
    loader: { readAcceptedJobArtifact: async (...args) => {
      const loaded = await f.loader().readAcceptedJobArtifact(...args);
      loaded.requested_context.customer_id = '9876543210'; return loaded;
    } } }), /integrity/i);
  let reads = 0;
  const changing = badRepository({ getValidationSummary: () => ++reads === 1 ? validation : { ...validation, checks_total: 99 } });
  await assert.rejects(evidence.readAcceptedGoogleAdsCustomerMetadata(reference,
    { repository: changing, loader: f.loader() }), /changed/i);
  fs.appendFileSync(f.storage.resolveRunRelativePath(f.run_id, artifact.relative_path), ' ');
  await assert.rejects(evidence.readAcceptedGoogleAdsCustomerMetadata(reference, { repository: f.repository, loader: f.loader() }), /integrity|checksum|size/i);
});

for (const [name, rows] of [['missing timezone', [{ customer: { id: CUSTOMER } }]],
  ['wrong account', [row('9876543210')]], ['conflicting timezone', [row(), row(CUSTOMER, 'UTC')]]]) {
  test(`Core preserves rejected ${name} Attempt/raw evidence without acceptance`, async (t) => {
    const f = await fixture(t, rows); assert.equal(f.requests(), 1);
    assert.equal(f.job.accepted_artifact_id, null); assert.notEqual(f.job.validation_status, 'VALID');
    const attempt = f.repository.listAttempts(f.job.job_id)[0];
    const artifact = f.repository.getArtifact(attempt.candidate_artifact_id);
    assert.ok(artifact); assert.notEqual(artifact.artifact_state, 'ACCEPTED');
    assert.deepEqual(fs.readFileSync(f.storage.resolveRunRelativePath(f.run_id, artifact.relative_path)), f.bytes);
    assert.equal(f.repository.listAttempts(f.job.job_id).length, 1);
  });
}
