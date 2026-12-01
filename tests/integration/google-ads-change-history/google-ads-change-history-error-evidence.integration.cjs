const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const [buildRoot] = process.argv.slice(2);
const load = name => require(path.join(buildRoot, name));
const { GoogleAdsChangeHistorySource } = load('main/sources/google-ads/google-ads-change-history-source.js');
const { GoogleAdsChangeHistoryValidator } = load('main/sources/google-ads/google-ads-change-history-validator.js');
const { createFetchApiRequester } = load('main/sources/google-api/api-helpers.js');
const now = () => new Date('2026-10-24T12:00:00Z');
const sourceId = 'google-ads-change-history';
const context = { source_id: sourceId, job_key: 'CHANGE_HISTORY', source_context: {
  source_id: sourceId, dataset_type: 'CHANGE_HISTORY', customer_id: '1234567890',
  requested_date_start: '2026-09-25', requested_date_end: '2026-10-23', time_zone: 'Europe/Istanbul',
  metadata_evidence: [{ customer_id: '1234567890', time_zone: 'Europe/Istanbul', validation_status: 'VALID' }], dataset_schema_version: 1,
} };
const nativeError = Buffer.from(' { "error": { "code": 400, "status": "INVALID_ARGUMENT", "message": "private provider message", "details": [{ "@type": "type.googleapis.com/google.ads.googleads.v25.errors.GoogleAdsFailure", "requestId": "body-request-123", "errors": [{ "errorCode": { "queryError": "EXPECTED_REFERENCED_FIELD_IN_SELECT_CLAUSE" }, "message": "private diagnostic" }] }] } }\r\n');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function createSource(status, bytes, calls = []) {
  return new GoogleAdsChangeHistorySource('1234567890', createFetchApiRequester(async (url, options) => {
    calls.push({ url, options });
    assert.equal(url, 'https://googleads.googleapis.com/v25/customers/1234567890/googleAds:searchStream');
    return new Response(bytes, { status, headers: { 'content-type': 'application/json', 'request-id': 'header-request-123' } });
  }), now);
}
function temporary(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'roofroom-change-error-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('HTTP 400 preserves native bytes and safe request diagnostics without leaking provider text into metadata', async () => {
  const calls = [];
  const result = await createSource(400, nativeError, calls).collect(context);
  assert.equal(result.result_type, 'ARTIFACT_PRODUCED');
  assert.deepEqual(Buffer.from(result.bytes), nativeError);
  assert.equal(result.acquisition_metadata.http_status, 400);
  assert.equal(result.acquisition_metadata.request_id, 'header-request-123');
  assert.match(result.acquisition_metadata.provider_error_code, /HTTP_400/);
  assert.equal(result.acquisition_metadata.query, JSON.parse(calls[0].options.body).query);
  assert.equal(result.acquisition_metadata.api_version, 'v25');
  assert.equal(JSON.stringify(result.acquisition_metadata).includes('private'), false);
  assert.equal(calls.length, 1);
  assert.match(JSON.parse(calls[0].options.body).query, /LIMIT 10000$/);
});

test('HTTP failures never become NO_DATA, including empty-looking or non-JSON native bodies', async t => {
  const root = temporary(t);
  for (const [status, body] of [[400, '[]'], [400, '<html>bad request</html>'], [401, '{}'], [403, '{}'], [429, '{}'], [500, '{}']]) {
    const bytes = Buffer.from(body);
    const result = await createSource(status, bytes).collect(context);
    assert.equal(result.result_type, 'ARTIFACT_PRODUCED');
    assert.deepEqual(Buffer.from(result.bytes), bytes);
    const filename = path.join(root, `${status}-${body.length}.json`);
    fs.writeFileSync(filename, result.bytes);
    const decision = await new GoogleAdsChangeHistoryValidator().validate({
      run: { run_id: 'test' }, job: { source_id: sourceId, run_id: 'test' }, artifact: { source_id: sourceId, run_id: 'test' },
      absolute_path: filename, acquisition_metadata: result.acquisition_metadata,
    });
    assert.equal(decision.validation_status, 'ERROR_NOT_DATA');
    assert.equal(decision.checks_failed, 1);
  }
});

test('real Core preserves rejected native error Artifact, Attempt, Validation and metadata across database reopen', async t => {
  const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
  const { StateRepository } = load('main/storage/state-repository.js');
  const { StorageManager } = load('main/storage/storage-manager.js');
  const { SourceRegistry } = load('main/core/source-registry.js');
  const { CollectionValidatorRegistry } = load('main/core/collection-validator-registry.js');
  const { CollectionOrchestrator } = load('main/core/collection-orchestrator.js');
  const { RunManager } = load('main/core/run-manager.js');
  const root = temporary(t);
  const directories = Object.fromEntries(['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads'].map(key => [key, path.join(root, key)]));
  directories.app_data_root = root; directories.runs = path.join(root, 'data/runs');
  Object.values(directories).forEach(p => fs.mkdirSync(p, { recursive: true }));
  assert.equal(initializeDatabase(directories).status, 'READY');
  let repository = new StateRepository(getDatabasePath(directories));
  t.after(() => repository.close());
  const workspace = repository.createWorkspace({ workspace_name: 'Synthetic Change History errors' });
  const created = repository.createRunFromJobPlans({ workspace_id: workspace.workspace_id, application_version: 'test',
    configuration_snapshot: {}, job_plans: [{ source_id: sourceId, job_key: 'CHANGE_HISTORY', query_group_id: null, source_context: context.source_context }] });
  const registry = new SourceRegistry(), validators = new CollectionValidatorRegistry(), calls = [];
  registry.register(createSource(400, nativeError, calls));
  validators.register(sourceId, new GoogleAdsChangeHistoryValidator());
  const storage = new StorageManager(directories);
  await new CollectionOrchestrator(repository, storage, registry, validators, new RunManager(repository)).runUntilBlocked(created.run.run_id);
  const job = repository.listJobs(created.run.run_id)[0];
  const attempt = repository.listAttempts(job.job_id)[0];
  assert.equal(job.execution_status, 'FAILED');
  assert.equal(job.accepted_artifact_id, null);
  assert.ok(attempt.candidate_artifact_id, 'Native HTTP error needs a persisted candidate');
  assert.ok(attempt.validation_id);
  assert.equal(attempt.error_code, 'VALIDATION_REJECTED');
  const artifact = repository.getArtifact(attempt.candidate_artifact_id);
  const validation = repository.getValidationSummary(attempt.validation_id);
  assert.equal(artifact.artifact_state, 'REJECTED');
  assert.equal(artifact.sha256, sha(nativeError));
  assert.equal(validation.validation_status, 'ERROR_NOT_DATA');
  assert.equal(validation.artifact_id, artifact.artifact_id);
  assert.equal(validation.job_id, job.job_id);
  assert.equal(validation.run_id, created.run.run_id);
  assert.deepEqual(fs.readFileSync(storage.resolveRunRelativePath(job.run_id, artifact.relative_path)), nativeError);
  const metadata = JSON.parse(fs.readFileSync(storage.resolveRunRelativePath(job.run_id, `${sourceId}/metadata/CHANGE_HISTORY.metadata.json`)));
  assert.equal(metadata.attempt_id, attempt.attempt_id);
  assert.equal(metadata.raw_artifact_id, artifact.artifact_id);
  assert.equal(metadata.acquisition_metadata.http_status, 400);
  assert.equal(metadata.acquisition_metadata.request_id, 'header-request-123');
  assert.equal(calls.length, 1, 'No hidden retry');
  repository.close(); repository = new StateRepository(getDatabasePath(directories));
  assert.deepEqual(repository.listAttempts(job.job_id)[0], attempt);
  assert.deepEqual(repository.getArtifact(artifact.artifact_id), artifact);
  assert.deepEqual(repository.getValidationSummary(validation.validation_id), validation);
});

test('successful native and empty responses retain VALID and NO_DATA semantics', async t => {
  const root = temporary(t);
  for (const [body, expected] of [
    [[{ results: [{ changeEvent: { changeDateTime: '2026-10-23 12:00:00', userEmail: 'synthetic@example.test', clientType: 'GOOGLE_ADS_WEB_CLIENT', changeResourceType: 'CAMPAIGN', changeResourceName: 'customers/1234567890/campaigns/1', resourceChangeOperation: 'UPDATE' } }] }], 'VALID'],
    [[{ results: [] }], 'NO_DATA'],
  ]) {
    const bytes = Buffer.from(JSON.stringify(body));
    const result = await createSource(200, bytes).collect(context);
    assert.equal(result.result_type, 'ARTIFACT_PRODUCED');
    assert.deepEqual(Buffer.from(result.bytes), bytes);
    const filename = path.join(root, `${expected}.json`); fs.writeFileSync(filename, result.bytes);
    const decision = await new GoogleAdsChangeHistoryValidator().validate({ run: { run_id: 'test' }, job: { source_id: sourceId, run_id: 'test' }, artifact: { source_id: sourceId, run_id: 'test' }, absolute_path: filename, acquisition_metadata: result.acquisition_metadata });
    assert.equal(decision.validation_status, expected);
  }
});

test('transport failure or unavailable native error bytes never invents an Artifact', async () => {
  const requesters = [createFetchApiRequester(async () => { throw new Error('offline'); }), async () => ({ status: 400, body: { error: { status: 'INVALID_ARGUMENT' } } })];
  for (const requester of requesters) {
    const result = await new GoogleAdsChangeHistorySource('1234567890', requester, now).collect(context);
    assert.equal(result.result_type, 'FAILED');
    assert.equal(result.bytes, undefined);
  }
});
