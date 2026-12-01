const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [buildRoot, workRoot] = process.argv.slice(2);
if (!buildRoot || !workRoot) throw new Error('Expected compiled build root and work root.');
fs.mkdirSync(workRoot, { recursive: true });

const load = (file) => require(path.join(buildRoot, file));
const shared = load('shared/google-analytics-4.js');
const { createGoogleAnalytics4JobPlans } = load('main/sources/google-analytics-4/google-analytics-4-job-plans.js');
const { collectGoogleAnalytics4Raw } = load('main/sources/google-analytics-4/google-analytics-4-request.js');
const { normalizeGoogleAnalytics4Rows } = load('main/sources/google-analytics-4/google-analytics-4-parser.js');
const { GoogleAnalytics4Validator, requireJobContext } = load('main/sources/google-analytics-4/google-analytics-4-validator.js');

const FUNNEL = 'GA4_PAID_FUNNEL_V2';
const CAMPAIGN = 'GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT';
const LEGACY_DIMENSIONS = ['date', 'sessionSource', 'sessionMedium', 'sessionCampaignId', 'sessionCampaignName', 'landingPage', 'deviceCategory'];
const LEGACY_METRICS = ['sessions', 'engagedSessions', 'itemViewEvents', 'addToCarts', 'checkouts', 'ecommercePurchases', 'transactions', 'totalPurchasers', 'purchaseRevenue'];
const ADS_DIMENSIONS = ['sessionGoogleAdsCustomerId', 'sessionGoogleAdsCampaignId', 'sessionGoogleAdsCampaignType'];
const FUNNEL_DIMENSIONS = ['date', 'sessionSource', 'sessionMedium', 'sessionCampaignId', 'landingPage', 'deviceCategory', ...ADS_DIMENSIONS];
const CAMPAIGN_DIMENSIONS = ['date', 'sessionSource', 'sessionMedium', 'sessionCampaignId', 'sessionCampaignName', ...ADS_DIMENSIONS];
const CAMPAIGN_METRICS = ['sessions', 'engagedSessions', 'totalUsers', 'engagementRate'];
const METRIC_TYPES = { purchaseRevenue: 'TYPE_CURRENCY', engagementRate: 'TYPE_FLOAT' };
const metricType = (name) => METRIC_TYPES[name] ?? 'TYPE_INTEGER';
const LOCKED_FILTER = { session_source: 'google', session_medium: 'cpc' };

// Contract: accepted default selection unchanged; both v2 datasets are opt-in and registered.
assert.deepEqual([...shared.GA4_DATASET_TYPES], ['GA4_CONTENT_PERFORMANCE', 'GA4_PAID_FUNNEL'], 'default GA4 dataset set must not change');
assert.ok(shared.GA4_SOURCE_DATASET_TYPES.includes(FUNNEL));
assert.ok(shared.GA4_SOURCE_DATASET_TYPES.includes(CAMPAIGN));
assert.ok(shared.isGoogleAnalytics4PaidFunnelDataset(CAMPAIGN));
assert.deepEqual(createGoogleAnalytics4JobPlans({ start_date: '2026-10-20', end_date: '2026-10-26' }).map((p) => p.job_key),
  ['GA4_CONTENT_PERFORMANCE', 'GA4_PAID_FUNNEL'], 'default plans must remain the accepted two datasets');

// Job planning: each explicit v2 window yields one Job per separate native dataset, each with the locked session filter.
for (const [start, end] of [['2026-10-20', '2026-10-26'], ['2026-09-27', '2026-10-26'], ['2026-08-28', '2026-09-26']]) {
  const plans = createGoogleAnalytics4JobPlans({ start_date: start, end_date: end, datasets: [FUNNEL, CAMPAIGN] });
  assert.deepEqual(plans.map((p) => p.job_key), [FUNNEL, CAMPAIGN]);
  for (const plan of plans) {
    assert.deepEqual(plan.source_context, { dataset_type: plan.job_key, start_date: start, end_date: end, session_filter: LOCKED_FILTER });
  }
}
assert.throws(() => createGoogleAnalytics4JobPlans({ start_date: '2026-10-20', end_date: '2026-10-26', datasets: [FUNNEL, FUNNEL] }));
assert.throws(() => createGoogleAnalytics4JobPlans({ start_date: '2026-10-20', end_date: '2026-10-26', datasets: ['GA4_UNKNOWN'] }));

// Context lock: both v2 datasets keep the locked google / cpc filter and reject any other filter.
for (const datasetType of [FUNNEL, CAMPAIGN]) {
  const locked = { dataset_type: datasetType, start_date: '2026-10-20', end_date: '2026-10-26', session_filter: LOCKED_FILTER };
  assert.equal(requireJobContext(locked).dataset_type, datasetType);
  assert.throws(() => requireJobContext({ ...locked, session_filter: { session_source: 'google', session_medium: 'organic' } }));
}

const requests = [];
const requester = async (request) => {
  requests.push(request);
  return { status: 200, raw_body: new TextEncoder().encode('{"rowCount":0,"rows":[]}'), body: { rowCount: 0, rows: [] } };
};

(async () => {
  // Request shapes: each dataset stays within the documented 9-dimension / 10-metric per-request limits.
  await collectGoogleAnalytics4Raw({ property_id: '123456789', dataset_type: FUNNEL, start_date: '2026-10-20', end_date: '2026-10-26' }, requester);
  await collectGoogleAnalytics4Raw({ property_id: '123456789', dataset_type: CAMPAIGN, start_date: '2026-10-20', end_date: '2026-10-26' }, requester);
  const funnelBody = requests[0].body;
  const campaignBody = requests[1].body;
  assert.deepEqual(funnelBody.dimensions.map((d) => d.name), FUNNEL_DIMENSIONS);
  assert.deepEqual(funnelBody.metrics.map((m) => m.name), LEGACY_METRICS);
  assert.deepEqual(campaignBody.dimensions.map((d) => d.name), CAMPAIGN_DIMENSIONS);
  assert.deepEqual(campaignBody.metrics.map((m) => m.name), CAMPAIGN_METRICS);
  for (const body of [funnelBody, campaignBody]) {
    assert.ok(body.dimensions.length <= 9, `dimensions ${body.dimensions.length} exceed the documented maximum of 9`);
    assert.ok(body.metrics.length <= 10, `metrics ${body.metrics.length} exceed the documented maximum of 10`);
    assert.deepEqual(body.dimensionFilter.andGroup.expressions.map((e) => e.filter.stringFilter.value), ['google', 'cpc']);
    assert.deepEqual(body.dateRanges, [{ startDate: '2026-10-20', endDate: '2026-10-26' }]);
  }
  // Boundary: the funnel grain is exactly at the 9-dimension limit; the campaign grain is one below it.
  assert.equal(funnelBody.dimensions.length, 9);
  assert.equal(campaignBody.dimensions.length, 8);

  // Required-field coverage across the two native requests, without any join.
  const collected = new Set([...funnelBody.dimensions, ...campaignBody.dimensions, ...funnelBody.metrics, ...campaignBody.metrics].map((f) => f.name));
  for (const required of [...LEGACY_DIMENSIONS, ...ADS_DIMENSIONS, ...LEGACY_METRICS, 'totalUsers', 'engagementRate']) {
    assert.ok(collected.has(required), `required field ${required} must remain collectable`);
  }

  // Accepted legacy request is unchanged.
  await collectGoogleAnalytics4Raw({ property_id: '123456789', dataset_type: 'GA4_PAID_FUNNEL', start_date: '2026-10-20', end_date: '2026-10-26', session_filter: LOCKED_FILTER }, requester);
  assert.deepEqual(requests[2].body.dimensions.map((d) => d.name), LEGACY_DIMENSIONS, 'accepted paid funnel dimensions must not change');
  assert.deepEqual(requests[2].body.metrics.map((m) => m.name), LEGACY_METRICS, 'accepted paid funnel metrics must not change');

  // Non-2xx provider errors: meaningful sanitized detail is kept; credentials and long secret-like tokens are removed; non-JSON stays status-only.
  const failingRequester = (body) => async () => ({
    status: 400, raw_body: new TextEncoder().encode('{}'), body,
  });
  const detailed = await collectGoogleAnalytics4Raw({ property_id: '123456789', dataset_type: FUNNEL, start_date: '2026-09-27', end_date: '2026-10-26' },
    failingRequester({ error: { code: 400, status: 'INVALID_ARGUMENT', message: `Dimension sessionGoogleAdsCampaignType is not supported. Bearer fixture-SECRETTOKEN ${'A'.repeat(60)} ${'x'.repeat(400)}` } }))
    .then(() => { throw new Error('expected failure'); }, (error) => error);
  assert.match(detailed.message, /^GA4 runReport provider error HTTP 400 \(INVALID_ARGUMENT: Dimension sessionGoogleAdsCampaignType is not supported/u);
  assert.ok(!detailed.message.includes('SECRETTOKEN'), 'bearer/access token must never reach the error');
  assert.ok(!detailed.message.includes('A'.repeat(60)), 'long secret-like tokens must be redacted');
  assert.ok(detailed.message.length < 400, 'provider detail must be bounded');
  const plain = await collectGoogleAnalytics4Raw({ property_id: '123456789', dataset_type: FUNNEL, start_date: '2026-09-27', end_date: '2026-10-26' },
    failingRequester('<html>denied</html>'))
    .then(() => { throw new Error('expected failure'); }, (error) => error);
  assert.equal(plain.message, 'GA4 runReport provider error HTTP 400.');

  // Normalization: native values, placeholders and absent values stay exact; each dataset keeps its own grain.
  const funnelRow = (overrides = {}) => ({
    dimensionValues: [
      { value: '20261020' }, { value: 'google' }, { value: 'cpc' }, { value: '24178236892' },
      { value: '/bakimi-kolay-bitkiler' }, { value: 'mobile' },
      { value: '1357924680' }, { value: '24178236892' }, { value: 'SEARCH' },
    ],
    metricValues: LEGACY_METRICS.map((_, i) => ({ value: i === 8 ? '1.5' : '1' })),
    ...overrides,
  });
  const campaignRow = (overrides = {}) => ({
    dimensionValues: [
      { value: '20261020' }, { value: 'google' }, { value: 'cpc' }, { value: '24178236892' },
      { value: 'BM_TR_SEARCH_C1' }, { value: '1357924680' }, { value: '24178236892' }, { value: 'SEARCH' },
    ],
    metricValues: [{ value: '3' }, { value: '2' }, { value: '1' }, { value: '0.25' }],
    ...overrides,
  });
  const placeholderCampaign = campaignRow({ dimensionValues: [
    { value: '20261021' }, { value: 'google' }, { value: 'cpc' }, { value: '(not set)' }, { value: '(not set)' },
    { value: '(not set)' }, { value: '(not set)' }, { value: '(not set)' },
  ] });
  const bundleFor = (dataset, dimensions, metrics, rows, rowCount = rows.length) => ({
    bundle_schema_version: 1, dataset_type: dataset,
    request: { property_id: '123456789', start_date: '2026-10-20', end_date: '2026-10-26', limit: 250000 },
    pages: [{ offset: 0, raw_body_text: JSON.stringify({
      dimensionHeaders: dimensions.map((name) => ({ name })),
      metricHeaders: metrics.map((name) => ({ name, type: metricType(name) })),
      rows, rowCount, metadata: { currencyCode: 'TRY', timeZone: 'Europe/Istanbul' },
    }) }],
  });
  const funnelNormalized = normalizeGoogleAnalytics4Rows(FUNNEL,
    bundleFor(FUNNEL, FUNNEL_DIMENSIONS, LEGACY_METRICS, [funnelRow()]));
  const funnelFields = Object.keys(funnelNormalized.rows[0]).sort();
  assert.deepEqual(funnelFields, ['performance_date', 'session_source', 'session_medium', 'session_campaign_id', 'landing_page', 'device_category',
    'session_google_ads_customer_id', 'session_google_ads_campaign_id', 'session_google_ads_campaign_type',
    'sessions', 'engaged_sessions', 'item_view_events', 'add_to_carts', 'checkouts', 'ecommerce_purchases', 'transactions', 'total_purchasers', 'purchase_revenue'].sort());
  assert.equal(funnelNormalized.rows[0].session_google_ads_customer_id, '1357924680');
  assert.equal(funnelNormalized.rows[0].purchase_revenue, 1.5);
  assert.equal('total_users' in funnelNormalized.rows[0], false, 'funnel grain must not carry user metrics');

  const campaignNormalized = normalizeGoogleAnalytics4Rows(CAMPAIGN,
    bundleFor(CAMPAIGN, CAMPAIGN_DIMENSIONS, CAMPAIGN_METRICS, [campaignRow(), placeholderCampaign]));
  assert.equal(campaignNormalized.rows.length, 2);
  assert.equal(campaignNormalized.rows[0].session_campaign_name, 'BM_TR_SEARCH_C1');
  assert.equal(campaignNormalized.rows[0].total_users, 1);
  assert.equal(campaignNormalized.rows[0].engagement_rate, 0.25);
  assert.equal(campaignNormalized.rows[1].session_google_ads_customer_id, '(not set)', 'provider placeholder must stay exact');
  assert.equal(campaignNormalized.rows[1].session_campaign_name, '(not set)');

  // Validation: exact headers accept; drift, invalid identities, empty responses and out-of-window rows fail closed.
  const validator = new GoogleAnalytics4Validator();
  const validate = async (dataset, body, sourceContext) => {
    const file = path.join(workRoot, `${dataset}-${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(file, JSON.stringify(body));
    const context = {
      run: { run_id: 'run-v2', workspace_id: 'ws', run_status: 'RUNNING', created_at: '2026-10-27T00:00:00.000Z', started_at: null, completed_at: null, application_version: 't', selected_sources: ['google-analytics-4'], requested_configuration: null, configuration_snapshot: {} },
      job: { job_id: 'job-v2', run_id: 'run-v2', source_id: 'google-analytics-4', job_key: dataset, query_group_id: null, source_context: sourceContext, job_order: 1, execution_status: 'VALIDATING', validation_status: 'NOT_RUN', attempt_count: 1, accepted_artifact_id: null, created_at: '', started_at: null, completed_at: null },
      attempt: { attempt_id: 'att-v2', job_id: 'job-v2', attempt_number: 1, execution_status: 'VALIDATING', candidate_artifact_id: 'art-v2', validation_id: null, error_code: null, started_at: null, completed_at: null },
      artifact: { artifact_id: 'art-v2', run_id: 'run-v2', job_id: 'job-v2', attempt_number: 1, source_id: 'google-analytics-4', artifact_kind: 'RAW_SOURCE_FILE', artifact_state: 'CANDIDATE', filename: path.basename(file), relative_path: path.basename(file), media_type: 'application/json', byte_size: fs.statSync(file).size, sha256: 'x', created_at: '' },
      source_context: sourceContext, absolute_path: file,
    };
    return validator.validate(context);
  };
  const funnelContext = { dataset_type: FUNNEL, start_date: '2026-10-20', end_date: '2026-10-26', session_filter: LOCKED_FILTER };
  const campaignContext = { dataset_type: CAMPAIGN, start_date: '2026-10-20', end_date: '2026-10-26', session_filter: LOCKED_FILTER };
  const goodFunnel = funnelRow();
  assert.equal((await validate(FUNNEL, bundleFor(FUNNEL, FUNNEL_DIMENSIONS, LEGACY_METRICS, [goodFunnel]), funnelContext)).validation_status, 'VALID');
  assert.equal((await validate(CAMPAIGN, bundleFor(CAMPAIGN, CAMPAIGN_DIMENSIONS, CAMPAIGN_METRICS, [campaignRow()]), campaignContext)).validation_status, 'VALID');
  assert.equal((await validate(FUNNEL, bundleFor(FUNNEL, FUNNEL_DIMENSIONS, LEGACY_METRICS, []), funnelContext)).validation_status, 'NO_DATA');
  assert.equal((await validate(CAMPAIGN, bundleFor(CAMPAIGN, CAMPAIGN_DIMENSIONS, CAMPAIGN_METRICS, []), campaignContext)).validation_status, 'NO_DATA');
  assert.equal((await validate(FUNNEL, bundleFor(FUNNEL, LEGACY_DIMENSIONS, LEGACY_METRICS, [goodFunnel]), funnelContext)).validation_status, 'INVALID_SCHEMA', 'missing Ads dimensions must fail closed');
  assert.equal((await validate(CAMPAIGN, bundleFor(CAMPAIGN, CAMPAIGN_DIMENSIONS, LEGACY_METRICS, [campaignRow()]), campaignContext)).validation_status, 'INVALID_SCHEMA', 'missing campaign-grain metrics must fail closed');
  const badCustomer = funnelRow({ dimensionValues: funnelRow().dimensionValues.map((d, i) => (i === 6 ? { value: 'customer-x' } : d)) });
  assert.equal((await validate(FUNNEL, bundleFor(FUNNEL, FUNNEL_DIMENSIONS, LEGACY_METRICS, [badCustomer]), funnelContext)).validation_status, 'INVALID_SCHEMA', 'non-numeric Ads customer must be rejected');
  const outside = campaignRow({ dimensionValues: campaignRow().dimensionValues.map((d, i) => (i === 0 ? { value: '20261101' } : d)) });
  assert.equal((await validate(CAMPAIGN, bundleFor(CAMPAIGN, CAMPAIGN_DIMENSIONS, CAMPAIGN_METRICS, [outside]), campaignContext)).validation_status, 'QUERY_MISMATCH', 'row outside the frozen Job window must be rejected');

  // The accepted paid funnel still validates with its original headers.
  const legacyFile = path.join(workRoot, 'legacy-paid-funnel.json');
  const legacyPage = {
    dimensionHeaders: LEGACY_DIMENSIONS.map((name) => ({ name })),
    metricHeaders: LEGACY_METRICS.map((name) => ({ name, type: metricType(name) })),
    rows: [{ dimensionValues: [{ value: '20261020' }, { value: 'google' }, { value: 'cpc' }, { value: '1' }, { value: 'n' }, { value: '/x' }, { value: 'mobile' }], metricValues: LEGACY_METRICS.map((_, i) => ({ value: i === 8 ? '1.5' : '0' })) }],
    rowCount: 1, metadata: { currencyCode: 'TRY', timeZone: 'Europe/Istanbul' },
  };
  fs.writeFileSync(legacyFile, JSON.stringify({
    bundle_schema_version: 1,
    dataset_type: 'GA4_PAID_FUNNEL',
    request: { property_id: '123456789', start_date: '2026-10-20', end_date: '2026-10-26', limit: 250000 },
    pages: [{ offset: 0, raw_body_text: JSON.stringify(legacyPage) }],
  }));
  const legacy = await validator.validate({
    run: { run_id: 'run-l', workspace_id: 'ws', run_status: 'RUNNING', created_at: '', started_at: null, completed_at: null, application_version: 't', selected_sources: [], requested_configuration: null, configuration_snapshot: {} },
    job: { job_id: 'job-l', run_id: 'run-l', source_id: 'google-analytics-4', job_key: 'GA4_PAID_FUNNEL', query_group_id: null, source_context: { dataset_type: 'GA4_PAID_FUNNEL', start_date: '2026-10-20', end_date: '2026-10-26', session_filter: LOCKED_FILTER }, job_order: 1, execution_status: 'VALIDATING', validation_status: 'NOT_RUN', attempt_count: 1, accepted_artifact_id: null, created_at: '', started_at: null, completed_at: null },
    attempt: { attempt_id: 'att-l', job_id: 'job-l', attempt_number: 1, execution_status: 'VALIDATING', candidate_artifact_id: 'art-l', validation_id: null, error_code: null, started_at: null, completed_at: null },
    artifact: { artifact_id: 'art-l', run_id: 'run-l', job_id: 'job-l', attempt_number: 1, source_id: 'google-analytics-4', artifact_kind: 'RAW_SOURCE_FILE', artifact_state: 'CANDIDATE', filename: 'legacy-paid-funnel.json', relative_path: 'legacy-paid-funnel.json', media_type: 'application/json', byte_size: fs.statSync(legacyFile).size, sha256: 'x', created_at: '' },
    source_context: { dataset_type: 'GA4_PAID_FUNNEL', start_date: '2026-10-20', end_date: '2026-10-26', session_filter: LOCKED_FILTER },
    absolute_path: legacyFile,
  });
  assert.equal(legacy.validation_status, 'VALID', `accepted GA4_PAID_FUNNEL validation must be unchanged: ${JSON.stringify(legacy.findings)}`);

  console.log('PASS GA4-PAID-FUNNEL-V2-001: v2 split into two native requests within the 9-dimension and 10-metric limits; all required fields collectable; sanitized provider detail; accepted paid funnel unchanged');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
