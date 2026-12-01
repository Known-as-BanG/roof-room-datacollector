const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const [buildRoot] = process.argv.slice(2);
const evaluatorFile = path.join(buildRoot, 'main/blog-writing-packs/blog-writing-pack-v2-readiness.js');
const { evaluateBlogWritingPackV2Readiness } = fs.existsSync(evaluatorFile) ? require(evaluatorFile) : {};
const contractFile = path.join(buildRoot, 'shared/blog-writing-pack-v2-readiness.js');
const { BLOG_WRITING_PACK_V2_CURRENT_REQUIREMENTS } = fs.existsSync(contractFile) ? require(contractFile) : {};
const { fixture, families, syntheticRequirements } = require('./blog-v2-readiness-fixture.cjs');

test('one mandatory family present and six missing is PARTIAL', async () => {
  assert.equal(typeof evaluateBlogWritingPackV2Readiness, 'function', 'Slice 3B.1 needs a working evaluator');
  const f = fixture(); await f.persist([f.add('ads')]);
  const result = await f.evaluate();
  assert.equal(result.coverage_status, 'PARTIAL');
  assert.equal(result.delivery_readiness, 'NOT_EVALUATED');
  assert.equal(result.blockers.filter((blocker) => blocker.code === 'DATASET_MISSING').length, 6);
  assert.equal(result.datasets.find((item) => item.dataset_type === 'SEARCH_TERMS').coverage_status, 'SATISFIED');
});

test('optional Trends alone is NOT_READY and its absence never creates a mandatory blocker', async () => {
  const f = fixture(); await f.persist([f.add('trends', 'google-trends', 'INTEREST_OVER_TIME')]);
  assert.equal((await f.evaluate()).coverage_status, 'NOT_READY');
  const g = fixture(); await g.persist([g.add('ads')]);
  assert.equal((await g.evaluate()).blockers.some((item) => item.dataset_type === 'INTEREST_OVER_TIME'), false);
});

test('explicit GSC 28-day endpoints reject a 30-day aggregate without date reconstruction', async () => {
  const f = fixture(); const gsc = f.add('gsc', ...families[1]);
  f.jobs.get(gsc.job_id).source_context.requested_date_end = '2026-09-30';
  await f.persist([gsc]);
  const blocker = (await f.evaluate()).blockers.find((item) => item.code === 'WINDOW_MISMATCH');
  assert.equal(blocker.dataset_type, 'QUERY_PAGE');
  assert.equal(blocker.selections[0].artifact_id, 'artifact_gsc');
  assert.match(blocker.actual, /2026-09-30/);
  const profile = syntheticRequirements(); profile.gsc_requested_dates = null;
  assert.ok((await f.evaluate(profile)).blockers.some((item) => item.code === 'DECISION_REQUIRED' && item.requirement_id === 'gsc_requested_dates'));
});

test('current real requirements keep legacy GA4 metric gaps and missing Sitemap capability explicit', async () => {
  const f = fixture(); await f.persist(families.map(([source, type], i) => f.add(`family_${i}`, source, type)));
  const result = await f.evaluate(BLOG_WRITING_PACK_V2_CURRENT_REQUIREMENTS);
  assert.equal(result.coverage_status, 'PARTIAL');
  assert.ok(result.blockers.some((b) => b.dataset_type === 'GA4_CONTENT_PERFORMANCE' && b.requirement_id === 'users' && b.code === 'SOURCE_CHANGE_REQUIRED'));
  assert.ok(result.blockers.some((b) => b.dataset_type === 'SITEMAP_URLS' && b.requirement_id === 'title' && b.code === 'SOURCE_CHANGE_REQUIRED'));
  assert.equal(result.blockers.some((b) => b.dataset_type === 'SEARCH_TERMS' && b.requirement_id === 'reporting_window'), false);
  assert.ok(result.blockers.some((b) => b.requirement_id === 'ads_requested_dates'));
});

test('current downstream missing approvals stay explicit despite accepted selected source evidence', async () => {
  const f = fixture(); await f.persist(families.map(([source, type], i) => f.add(`approval_${i}`, source, type)));
  const result = await f.evaluate(BLOG_WRITING_PACK_V2_CURRENT_REQUIREMENTS);
  for (const [dataset, decisions] of [
    ['SEARCH_TERMS', ['approved_account', 'campaign_ad_group_scope', 'search_terms_filter_scope']],
    ['QUERY_PAGE', ['approved_property', 'country_search_type_scope', 'query_page_filter_scope']],
    ['KEYWORD_HISTORICAL_METRICS', ['approved_account', 'approved_targeting']],
    ['GA4_CONTENT_PERFORMANCE', ['approved_property', 'landing_page_scope', 'filter_scope']],
  ]) for (const decision of decisions) {
    assert.ok(result.blockers.some((b) => b.dataset_type === dataset && b.code === 'DECISION_REQUIRED'
      && b.requirement_id === decision), `${dataset}:${decision}`);
  }
  assert.equal(result.coverage_status, 'PARTIAL');
  assert.equal(result.delivery_readiness, 'NOT_EVALUATED');
});

test('approved Ads/Planner durations and SERP semantics do not hide actual publication evidence gaps', async () => {
  const f = fixture();
  const draft = await f.persist(families.map(([source, type], i) => f.add(`approved_${i}`, source, type)));
  const filename = path.join(f.root, 'packages', 'draft', 'BLOG_DRAFT.json');
  const before = fs.readFileSync(filename);
  const requirements = structuredClone(BLOG_WRITING_PACK_V2_CURRENT_REQUIREMENTS);
  Object.assign(requirements, {
    ads_requested_dates: syntheticRequirements().ads_requested_dates,
    gsc_requested_dates: syntheticRequirements().gsc_requested_dates,
    ga4_requested_dates: syntheticRequirements().ga4_requested_dates,
    keyword_planner_scope: syntheticRequirements().keyword_planner_scope,
  });
  const result = await f.evaluate(requirements, draft.created_at, 'PUBLICATION');
  for (const [dataset, requirement] of [
    ['SEARCH_TERMS', 'reporting_window'], ['KEYWORD_HISTORICAL_METRICS', 'historical_scope'],
    ['GOOGLE_SERP', 'position_semantics'], ['GOOGLE_SERP', 'search_context'],
  ]) assert.equal(result.blockers.some((b) => b.dataset_type === dataset && b.requirement_id === requirement), false, requirement);
  for (const [dataset, code, requirement] of [
    ['SEARCH_TERMS', 'EVIDENCE_INVALID', 'ads_account_scope'],
    ['SEARCH_TERMS', 'FIELD_OBSERVATION_REQUIRED', 'ads_account_timezone'],
    ['KEYWORD_HISTORICAL_METRICS', 'DECISION_REQUIRED', 'keyword_planner_calendar_context'],
    ['KEYWORD_HISTORICAL_METRICS', 'FIELD_OBSERVATION_REQUIRED', 'keyword_planner_monthly_observations'],
    ['KEYWORD_HISTORICAL_METRICS', 'SOURCE_CHANGE_REQUIRED', 'currency_context'],
    ['KEYWORD_HISTORICAL_METRICS', 'DECISION_REQUIRED', 'keyword_coverage'],
    ['QUERY_PAGE', 'SOURCE_CHANGE_REQUIRED', 'gsc_finality'],
    ['GOOGLE_SERP', 'FIELD_OBSERVATION_REQUIRED', 'serp_acquisition'],
    ['GOOGLE_SERP', 'DECISION_REQUIRED', 'query_coverage'],
  ]) assert.ok(result.blockers.some((b) => b.mandatory && b.dataset_type === dataset && b.code === code && b.requirement_id === requirement), requirement);
  assert.equal(result.coverage_status, 'PARTIAL');
  assert.equal(result.delivery_readiness, 'NOT_EVALUATED');
  assert.deepEqual(result.selected_evidence, draft.selected_evidence);
  assert.deepEqual(fs.readFileSync(filename), before);
});

test('GSC accepted NO_DATA still reports an incorrect requested window independently of empty-result policy', async () => {
  const f = fixture(); const selection = f.add('gsc', ...families[1]);
  f.jobs.get(selection.job_id).source_context.requested_date_end = '2026-09-30';
  f.jobs.get(selection.job_id).validation_status = 'NO_DATA';
  f.validations.get('validation_gsc').validation_status = 'NO_DATA';
  f.artifacts.get(selection.artifact_id).artifact_state = 'ACCEPTED_WITH_WARNING';
  await f.persist([selection]);
  const result = await f.evaluate();
  assert.ok(result.blockers.some((b) => b.code === 'DECISION_REQUIRED' && b.requirement_id === 'validation_outcome_coverage'));
  assert.ok(result.blockers.some((b) => b.code === 'WINDOW_MISMATCH'));
});

test('a changed raw file or accepted identity is rejected without replacing draft membership', async () => {
  const f = fixture(); const selection = f.add('ads'); const draft = await f.persist([selection]);
  const rawPath = path.join(f.root, 'runs', selection.run_id, 'raw.json');
  const originalBytes = fs.readFileSync(rawPath);
  const changedBytes = Buffer.from(originalBytes); changedBytes[1] ^= 1;
  fs.writeFileSync(rawPath, changedBytes);
  let result = await f.evaluate();
  assert.equal(result.coverage_status, 'NOT_READY');
  assert.ok(result.blockers.some((b) => b.code === 'ARTIFACT_INTEGRITY_FAILED'));
  assert.deepEqual(result.selected_evidence, draft.selected_evidence);
  fs.writeFileSync(rawPath, originalBytes);
  f.jobs.get(selection.job_id).accepted_artifact_id = 'replacement';
  result = await f.evaluate();
  assert.ok(result.blockers.some((b) => b.code === 'EVIDENCE_INVALID'));
});

test('newer Runs do not change membership or draft bytes; provenance changes block evaluation', async () => {
  const f = fixture(); const selection = f.add('ads'); const draft = await f.persist([selection]);
  const filename = path.join(f.root, 'packages', 'draft', 'BLOG_DRAFT.json');
  const before = fs.readFileSync(filename);
  f.add('newest');
  let result = await f.evaluate();
  assert.deepEqual(result.selected_evidence, draft.selected_evidence);
  assert.deepEqual(fs.readFileSync(filename), before);
  f.jobs.get(selection.job_id).source_context.requested_date_end = '2026-09-29';
  result = await f.evaluate();
  assert.ok(result.blockers.some((b) => b.code === 'MEMBERSHIP_CHANGED'));
  assert.deepEqual(fs.readFileSync(filename), before);
});

test('a synthetic profile cannot approve the seven implemented families remaining source and scope gaps', async () => {
  const f = fixture(); const draft = await f.persist(families.map(([source, type], i) => f.add(`family_${i}`, source, type)));
  const requirements = syntheticRequirements();
  const result = await f.evaluate(requirements);
  assert.equal(result.coverage_status, 'PARTIAL');
  assert.equal(result.coverage_scope, 'EXPLICIT_REQUIREMENTS_ONLY');
  assert.equal(result.delivery_readiness, 'NOT_EVALUATED');
  // Includes the existing independent GSC finality blocker and both newly
  // required native GA4 inputs; clearing profile decisions cannot remove them.
  assert.equal(result.blockers.length, 23);
  assert.ok(result.blockers.some((b) => b.mandatory && b.requirement_id === 'gsc_date_coverage'));
  assert.ok(result.blockers.some((b) => b.mandatory && b.requirement_id === 'gsc_finality'));
  for (const field of ['total_users', 'user_engagement_duration']) {
    assert.ok(result.blockers.some((b) => b.dataset_type === 'GA4_CONTENT_PERFORMANCE'
      && b.code === 'SOURCE_CHANGE_REQUIRED' && b.requirement_id === field));
  }
  assert.ok(result.blockers.some((b) => b.dataset_type === 'GA4_CONTENT_PERFORMANCE' && b.requirement_id === 'ga4_completed_days' && b.code === 'WINDOW_MISMATCH'));
  assert.equal(result.blockers.filter((b) => b.code === 'DECISION_REQUIRED' && b.requirement_id === 'field_compliance').length, 0);
  assert.ok(result.blockers.some((b) => b.dataset_type === 'GA4_CONTENT_PERFORMANCE' && b.requirement_id === 'users' && b.code === 'SOURCE_CHANGE_REQUIRED'));
  assert.ok(result.blockers.some((b) => b.dataset_type === 'GA4_CONTENT_PERFORMANCE' && b.requirement_id === 'average_engagement_time' && b.code === 'SOURCE_CHANGE_REQUIRED'));
  assert.ok(result.blockers.some((b) => b.dataset_type === 'GOOGLE_SERP' && b.code === 'FIELD_OBSERVATION_REQUIRED' && b.requirement_id === 'serp_acquisition'));
  assert.ok(result.blockers.some((b) => b.dataset_type === 'GOOGLE_SERP' && b.requirement_id === 'query_coverage'));
  assert.ok(result.blockers.some((b) => b.code === 'SOURCE_CHANGE_REQUIRED' && b.requirement_id === 'currency_context'));
  assert.ok(result.blockers.some((b) => b.requirement_id === 'keyword_coverage'));
  assert.deepEqual(result.requirements, requirements);
  assert.deepEqual(result.selected_evidence, draft.selected_evidence);
  assert.equal((await f.store.readDraft('draft')).readiness_status, 'NOT_EVALUATED');
});

test('omitted family policy, LOW_DATA/NO_DATA, and multi-Job scope never silently pass', async () => {
  const f = fixture(); await f.persist([f.add('first'), f.add('second')]);
  assert.ok((await f.evaluate()).blockers.some((b) => b.requirement_id === 'multi_job_coverage' && b.code === 'DECISION_REQUIRED'));
  const profile = syntheticRequirements(); delete profile.datasets.SEARCH_TERMS;
  assert.ok((await f.evaluate(profile)).blockers.some((b) => b.requirement_id === 'dataset_requirements' && b.code === 'DECISION_REQUIRED'));
  for (const status of ['LOW_DATA', 'NO_DATA']) {
    const g = fixture(); const selection = g.add('ads');
    g.jobs.get(selection.job_id).validation_status = status;
    g.artifacts.get(selection.artifact_id).artifact_state = 'ACCEPTED_WITH_WARNING';
    g.validations.get('validation_ads').validation_status = status;
    await g.persist([selection]);
    assert.ok((await g.evaluate()).blockers.some((b) => b.requirement_id === 'validation_outcome_coverage' && b.code === 'DECISION_REQUIRED'));
  }
});

test('cross-Workspace evaluation and unsupported profile semantics fail closed', async () => {
  const f = fixture(); await f.persist([f.add('ads')]);
  await assert.rejects(evaluateBlogWritingPackV2Readiness({ package_id: 'draft', workspace_id: 'workspace_other',
    requirements: syntheticRequirements() }, { store: f.store }), /Workspace/i);
  const profile = syntheticRequirements(); profile.datasets.SEARCH_TERMS.fields = ['unimplemented'];
  await assert.rejects(f.evaluate(profile), /requirements/i);
  const badDates = syntheticRequirements(); badDates.gsc_requested_dates.end_date = '2026-09-30';
  await assert.rejects(f.evaluate(badDates), /28|requirements/i);
});

const selectedSets = () => ({ ...syntheticRequirements(), keyword_planner_keywords: ['synthetic'], serp_queries: ['synthetic query'] });
const coverage = (result, dataset) => result.datasets.find((item) => item.dataset_type === dataset).required_set_coverage;
const replaceRaw = (f, selected, body) => {
  const bytes = Buffer.from(JSON.stringify(body));
  fs.writeFileSync(path.join(f.root, 'runs', selected.run_id, 'raw.json'), bytes);
  Object.assign(f.artifacts.get(selected.artifact_id), {
    byte_size: bytes.length, sha256: require('node:crypto').createHash('sha256').update(bytes).digest('hex'),
  });
};

test('draft freezes explicit package requirements with evidence, independently of caller mutation', async () => {
  const f = fixture(); const profile = selectedSets();
  const pending = f.persist([f.add('kwp', ...families[2])], undefined, profile);
  profile.keyword_planner_keywords.push('caller mutation');
  profile.keyword_planner_scope.country_code = 'US';
  const draft = await pending;
  assert.deepEqual(draft.requirements.keyword_planner_keywords, ['synthetic']);
  assert.equal(draft.requirements.keyword_planner_scope.country_code, 'TR');
  draft.requirements.serp_queries.push('returned object mutation');
  assert.deepEqual((await f.store.readDraft('draft')).requirements.serp_queries, ['synthetic query']);
});

test('frozen sets assess observed keywords and queries without clearing independent blockers', async () => {
  const f = fixture(); const profile = selectedSets();
  await f.persist([f.add('kwp', ...families[2]), f.add('serp', ...families[5])], undefined, profile);
  const result = await f.evaluate(profile);
  assert.deepEqual(coverage(result, 'KEYWORD_HISTORICAL_METRICS'), {
    status: 'SATISFIED', required: ['synthetic'], observed: ['synthetic'], missing: [],
  });
  assert.deepEqual(coverage(result, 'GOOGLE_SERP'), {
    status: 'SATISFIED', required: ['synthetic query'], observed: ['synthetic query'], missing: [],
  });
  assert.equal(result.blockers.some((b) => ['keyword_coverage', 'query_coverage'].includes(b.requirement_id)), false);
  assert.ok(result.blockers.some((b) => b.requirement_id === 'currency_context'));
  assert.ok(result.blockers.some((b) => b.requirement_id === 'serp_acquisition'));
  assert.equal(result.coverage_status, 'PARTIAL');
});

test('coverage lists missing terms instead of counting request-only keywords or unrelated queries', async () => {
  const f = fixture(); const profile = selectedSets();
  profile.keyword_planner_keywords.push('requested but absent'); profile.serp_queries = ['other query'];
  const kwp = f.add('kwp', ...families[2]);
  f.jobs.get(kwp.job_id).source_context.keywords.push('requested but absent');
  await f.persist([kwp, f.add('serp', ...families[5])], undefined, profile);
  const result = await f.evaluate(profile);
  assert.deepEqual(coverage(result, 'KEYWORD_HISTORICAL_METRICS').missing, ['requested but absent']);
  assert.deepEqual(coverage(result, 'GOOGLE_SERP').missing, ['other query']);
  for (const id of ['keyword_coverage', 'query_coverage']) assert.ok(result.blockers.some((b) => b.requirement_id === id && b.code === 'FIELD_OBSERVATION_REQUIRED'));
});

test('Planner coverage uses explicit provider close variants and never guesses from differing strings', async () => {
  for (const variants of [undefined, ['chosen variant']]) {
    const f = fixture(); const selected = f.add('kwp', ...families[2]); const profile = selectedSets();
    profile.keyword_planner_keywords = ['chosen variant'];
    f.jobs.get(selected.job_id).source_context.keywords = ['chosen variant'];
    replaceRaw(f, selected, { results: [{ text: 'provider canonical', ...(variants ? { closeVariants: variants } : {}), keywordMetrics: { avgMonthlySearches: 0 } }] });
    await f.persist([selected], undefined, profile);
    const result = await f.evaluate(profile);
    assert.deepEqual(coverage(result, 'KEYWORD_HISTORICAL_METRICS').missing, variants ? [] : ['chosen variant']);
  }
});

test('unselected sets and legacy drafts remain unresolved without rewriting historical bytes', async () => {
  for (const frozen of [false, true]) {
    const f = fixture(); const profile = syntheticRequirements();
    await f.persist([f.add('kwp', ...families[2]), f.add('serp', ...families[5])], undefined, frozen ? profile : undefined);
    const filename = path.join(f.root, 'packages', 'draft', 'BLOG_DRAFT.json'); const before = fs.readFileSync(filename);
    const result = await f.evaluate(frozen ? profile : selectedSets());
    for (const dataset of ['KEYWORD_HISTORICAL_METRICS', 'GOOGLE_SERP']) {
      assert.equal(coverage(result, dataset).status, 'UNRESOLVED');
      assert.equal(coverage(result, dataset).required, null);
    }
    assert.deepEqual(fs.readFileSync(filename), before);
    assert.equal(result.coverage_status, 'PARTIAL');
  }
});

test('frozen profiles reject evaluation and publication retargeting', async () => {
  const f = fixture(); const profile = selectedSets();
  await f.persist([f.add('kwp', ...families[2])], undefined, profile);
  for (const change of [
    (p) => { p.keyword_planner_keywords = ['replacement']; },
    (p) => { delete p.serp_queries; },
    (p) => { p.keyword_planner_scope.country_code = 'US'; },
  ]) {
    const changed = structuredClone(profile); change(changed);
    await assert.rejects(f.evaluate(changed), /frozen.*requirements|requirements.*frozen/i);
    await assert.rejects(f.evaluate(changed, '2026-10-15T12:00:00.000Z', 'PUBLICATION'), /frozen.*requirements|requirements.*frozen/i);
  }
});

test('malformed or empty required sets are rejected while null keeps coverage unresolved', async () => {
  for (const key of ['keyword_planner_keywords', 'serp_queries']) {
    for (const value of [[], [''], ['  '], ['term', 'term'], ['term', 1], 'term']) {
      const f = fixture(); const profile = { ...selectedSets(), [key]: value };
      await assert.rejects(f.persist([f.add('kwp', ...families[2])], undefined, profile), /requirements|required set/i);
    }
    const f = fixture(); const profile = { ...selectedSets(), [key]: null };
    await f.persist([f.add('kwp', ...families[2]), f.add('serp', ...families[5])], undefined, profile);
    assert.equal(coverage(await f.evaluate(profile), key === 'serp_queries' ? 'GOOGLE_SERP' : 'KEYWORD_HISTORICAL_METRICS').status, 'UNRESOLVED');
  }
});

test('coverage across selected Jobs preserves each identity and independent overlap blockers', async () => {
  const f = fixture(); const profile = selectedSets(); profile.serp_queries.push('second query');
  const first = f.add('serp1', ...families[5]); const second = f.add('serp2', ...families[5]);
  f.jobs.get(second.job_id).source_context.query = 'second query';
  replaceRaw(f, second, require('./blog-v2-serp-fixture.cjs').response('second query'));
  const draft = await f.persist([first, second], undefined, profile); const result = await f.evaluate(profile);
  assert.deepEqual(coverage(result, 'GOOGLE_SERP'), { status: 'SATISFIED', required: ['synthetic query', 'second query'], observed: ['synthetic query', 'second query'], missing: [] });
  assert.deepEqual(result.selected_evidence, draft.selected_evidence);
  assert.equal(result.field_checks.length, 2);
  assert.ok(result.blockers.some((b) => b.requirement_id === 'multi_job_coverage'));
});

test('failed integrity, incompatible context and accepted NO_DATA never supply observed set coverage', async () => {
  for (const defect of ['integrity', 'context', 'NO_DATA']) {
    const f = fixture(); const profile = selectedSets(); const selected = f.add('kwp', ...families[2]);
    if (defect === 'NO_DATA') {
      f.jobs.get(selected.job_id).validation_status = 'NO_DATA';
      f.validations.get('validation_kwp').validation_status = 'NO_DATA';
      f.artifacts.get(selected.artifact_id).artifact_state = 'ACCEPTED_WITH_WARNING';
    }
    if (defect === 'context') f.jobs.get(selected.job_id).source_context.task_id = 'wrong-task';
    await f.persist([selected], undefined, profile);
    if (defect === 'integrity') fs.appendFileSync(path.join(f.root, 'runs', selected.run_id, 'raw.json'), ' ');
    const result = await f.evaluate(profile);
    assert.deepEqual(coverage(result, 'KEYWORD_HISTORICAL_METRICS').observed, []);
    assert.deepEqual(coverage(result, 'KEYWORD_HISTORICAL_METRICS').missing, ['synthetic']);
  }
});

test('empty SERP results or a mismatched provider query never satisfy a frozen query set', async () => {
  for (const defect of ['empty', 'query']) {
    const f = fixture(); const selected = f.add('serp', ...families[5]); const profile = selectedSets();
    const body = require('./blog-v2-serp-fixture.cjs').response(defect === 'query' ? 'unrelated' : 'synthetic query');
    if (defect === 'empty') body.organic_results = [];
    replaceRaw(f, selected, body);
    await f.persist([selected], undefined, profile);
    const result = await f.evaluate(profile);
    assert.deepEqual(coverage(result, 'GOOGLE_SERP'), { status: 'MISSING', required: ['synthetic query'], observed: [], missing: ['synthetic query'] });
    assert.equal(result.coverage_status, 'PARTIAL');
  }
});
