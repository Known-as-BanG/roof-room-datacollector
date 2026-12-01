// File-dependent source contracts: identity captured at Review is enforced at source execution (no live provider, no network).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const [build, root] = process.argv.slice(2);
const load = (name) => require(path.join(build, name));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

(async () => {
  fs.mkdirSync(root, { recursive: true });
  const { IkasProductsSource } = load('main/sources/ikas/ikas-products-source.js');
  const { createIkasProductsJobContext, IKAS_PRODUCTS_TASK_ID, IKAS_PRODUCTS_SOURCE_MODE } = load('main/sources/ikas/ikas-products-request.js');
  const { KeywordPlannerManualCsvSource } = load('main/sources/google-ads/keyword-planner-csv-source.js');
  const { createKeywordPlannerCsvJobContext, KEYWORD_PLANNER_CSV_TASK_ID, KEYWORD_PLANNER_CSV_SOURCE_MODE } = load('main/sources/google-ads/keyword-planner-csv-request.js');
  const { requireFileImportIdentity } = load('main/sources/file-import/file-import-evidence.js');
  const { createCurrentOrdersContext } = load('main/sources/orders/current-orders-csv-request.js');

  const dir = fs.realpathSync(root);
  const file = path.join(dir, 'planner.csv');
  const original = Buffer.from('Keyword Stats synthetic original\r\n');
  const changed = Buffer.from('Keyword Stats synthetic CHANGED\r\n');
  fs.writeFileSync(file, original);
  const identity = { sha256: sha(original), byte_size: original.byteLength };

  // Request contracts: identity is optional, validated, and carried only when reviewed.
  assert.throws(() => requireFileImportIdentity({ sha256: 'x', byte_size: 1 }), /file evidence is invalid/);
  assert.throws(() => requireFileImportIdentity({ sha256: sha(original), byte_size: -1 }), /file evidence is invalid/);
  assert.equal(requireFileImportIdentity(undefined), undefined);
  assert.equal(createKeywordPlannerCsvJobContext({ task_id: KEYWORD_PLANNER_CSV_TASK_ID, source_id: 'google-keyword-planner-csv', source_mode: KEYWORD_PLANNER_CSV_SOURCE_MODE, file_path: file }).file_evidence, undefined);
  assert.deepEqual(createKeywordPlannerCsvJobContext({ task_id: KEYWORD_PLANNER_CSV_TASK_ID, source_id: 'google-keyword-planner-csv', source_mode: KEYWORD_PLANNER_CSV_SOURCE_MODE, file_path: file, file_evidence: identity }).file_evidence, identity);
  assert.deepEqual(createIkasProductsJobContext({ task_id: IKAS_PRODUCTS_TASK_ID, source_id: 'ikas-products', source_mode: IKAS_PRODUCTS_SOURCE_MODE, file_path: file, file_evidence: identity }).file_evidence, identity);
  assert.equal(createIkasProductsJobContext({ task_id: IKAS_PRODUCTS_TASK_ID, source_id: 'ikas-products', source_mode: IKAS_PRODUCTS_SOURCE_MODE, file_path: file }).file_evidence, undefined);
  assert.equal(createCurrentOrdersContext({ task_id: 'current-orders-csv-import', file_path: file, file_evidence: identity }).file_evidence.sha256, identity.sha256);

  const cases = [
    ['ikas-products', new IkasProductsSource(), (ctx) => ({ source_id: 'ikas-products', source_context: ctx }),
      createIkasProductsJobContext({ task_id: IKAS_PRODUCTS_TASK_ID, source_id: 'ikas-products', source_mode: IKAS_PRODUCTS_SOURCE_MODE, file_path: file, file_evidence: identity })],
    ['google-keyword-planner-csv', new KeywordPlannerManualCsvSource(), (ctx) => ({ source_id: 'google-keyword-planner-csv', source_context: ctx }),
      createKeywordPlannerCsvJobContext({ task_id: KEYWORD_PLANNER_CSV_TASK_ID, source_id: 'google-keyword-planner-csv', source_mode: KEYWORD_PLANNER_CSV_SOURCE_MODE, file_path: file, file_evidence: identity })],
  ];
  for (const [id, source, wrap, context] of cases) {
    // Unchanged bytes: the Artifact is the reviewed file, byte for byte.
    const ok = await source.collect(wrap(context));
    assert.equal(ok.result_type, 'ARTIFACT_PRODUCED', `${id} unchanged file produces an Artifact`);
    assert.deepEqual(Buffer.from(ok.bytes), original, `${id} artifact bytes equal reviewed file`);

    // Changed after Review: the Job fails with a named code; no Artifact is produced from the new bytes.
    fs.writeFileSync(file, changed);
    const refused = await source.collect(wrap(context));
    assert.equal(refused.result_type, 'FAILED', `${id} changed file must not produce an Artifact`);
    assert.equal(refused.error_code, 'FILE_CHANGED_AFTER_REVIEW');
    assert.equal(refused.bytes, undefined);

    // Missing at execution: a named read failure, never a silent empty import.
    fs.rmSync(file);
    const missing = await source.collect(wrap(context));
    assert.equal(missing.result_type, 'FAILED', `${id} missing file fails`);
    assert.equal(missing.error_code, 'FILE_READ_FAILED');

    fs.writeFileSync(file, original);
  }

  // Without a reviewed identity (legacy/unreviewed context) the source keeps its prior behavior.
  const legacy = await new KeywordPlannerManualCsvSource().collect({ source_id: 'google-keyword-planner-csv',
    source_context: createKeywordPlannerCsvJobContext({ task_id: KEYWORD_PLANNER_CSV_TASK_ID, source_id: 'google-keyword-planner-csv', source_mode: KEYWORD_PLANNER_CSV_SOURCE_MODE, file_path: file }) });
  assert.equal(legacy.result_type, 'ARTIFACT_PRODUCED');

  console.log('PASS file-dependent sources: reviewed identity optional and validated; ikas and Keyword Planner CSV produce the reviewed bytes, refuse changed files with FILE_CHANGED_AFTER_REVIEW, and fail missing files with FILE_READ_FAILED; orders identity preserved');
})().catch((error) => { console.error(error); process.exitCode = 1; });
