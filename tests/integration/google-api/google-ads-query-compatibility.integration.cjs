const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const [buildRoot] = process.argv.slice(2);
const load = name => require(path.join(buildRoot, 'main/sources', name));
const { GOOGLE_ADS_SEARCH_REPORTING_DATASET_DESCRIPTORS: descriptors, GoogleAdsSearchReportingSource } = load('google-ads/search-reporting-source.js');
const { createGoogleAdsReportingJobContext } = load('google-ads/search-reporting-request.js');
const { createFetchApiRequester } = load('google-api/api-helpers.js');
const expected = require('../../fixtures/google-ads/search-reporting-v25-queries.json');
const context = dataset_type => createGoogleAdsReportingJobContext({ dataset_type, customer_id: '1234567890', requested_date_start: '2026-09-24', requested_date_end: '2026-10-23' });
const conversionDateFields = ['metrics.conversions_by_conversion_date', 'metrics.conversions_value_by_conversion_date', 'metrics.all_conversions_by_conversion_date', 'metrics.all_conversions_value_by_conversion_date'];

for (const descriptor of descriptors) {
  test(`${descriptor.dataset_type}: exact v25 request preserves supported fields and reviewed dates`, async () => {
    const jobContext = context(descriptor.dataset_type);
    const query = descriptor.buildQuery(jobContext);
    assert.equal(query, expected[descriptor.dataset_type]);
    // The three accepted builders must retain these same complete native queries.
    const bytes = Buffer.from('[ { "results": [] } ]');
    const source = new GoogleAdsSearchReportingSource('1234567890', async request => {
      assert.equal(request.url, 'https://googleads.googleapis.com/v25/customers/1234567890/googleAds:searchStream');
      assert.equal(request.method, 'POST');
      assert.deepEqual(request.body, { query: expected[descriptor.dataset_type] });
      return { status: 200, body: [{ results: [] }], raw_body: bytes };
    });
    const result = await source.collect({ source_id: source.id, job_key: descriptor.dataset_type, source_context: jobContext });
    assert.equal(result.result_type, 'ARTIFACT_PRODUCED');
    assert.deepEqual(result.bytes, bytes);
    if (['CAMPAIGN_PERFORMANCE', 'AD_GROUP_PERFORMANCE', 'KEYWORD_PERFORMANCE'].includes(descriptor.dataset_type)) {
      const [select, from] = expected[descriptor.dataset_type].split(' FROM ');
      assert.equal(descriptor.buildQuery({ ...jobContext, dataset_schema_version: 3 }), `${select}, ${conversionDateFields.join(', ')} FROM ${from}`);
    }
  });
}

const failureBody = (status, code, locations) => ({ error: {
  status,
  message: 'PRIVATE_PROVIDER_MESSAGE Bearer PRIVATE_ACCESS_TOKEN',
  details: [{
    '@type': 'type.googleapis.com/google.ads.googleads.v25.errors.GoogleAdsFailure',
    requestId: 'body-request-42',
    errors: [{ errorCode: code, message: 'PRIVATE_DETAIL_MESSAGE', trigger: { stringValue: 'PRIVATE_TRIGGER' }, location: { fieldPathElements: locations } }],
  }],
} });
const collectFailure = async (httpStatus, body, headerId = 'header-request-42') => {
  const requester = createFetchApiRequester(async () => ({
    status: httpStatus,
    headers: { get: name => name === 'content-type' ? 'application/json' : name === 'request-id' ? headerId : null },
    arrayBuffer: async () => Buffer.from(JSON.stringify(body)),
  }));
  const source = new GoogleAdsSearchReportingSource('1234567890', requester);
  return source.collect({ source_id: source.id, job_key: 'CAMPAIGN_PERFORMANCE', source_context: context('CAMPAIGN_PERFORMANCE') });
};

test('reporting HTTP 400 preserves safe provider diagnostics and bounded request location JSON', async () => {
  const result = await collectFailure(400, failureBody('INVALID_ARGUMENT', { queryError: 'PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE' }, [{ fieldName: 'query' }]));
  assert.equal(result.result_type, 'FAILED');
  assert.equal(result.error_code, 'GOOGLE_ADS_API_FAILED_HTTP_400_INVALID_REQUEST');
  assert.match(result.message, /GoogleAdsFailure\.QueryError\.PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE/u);
  assert.match(result.message, /provider status INVALID_ARGUMENT/u);
  assert.match(result.message, /request ID header-request-42/u);
  assert.match(result.message, /field locations \["query"\]/u);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|Bearer|authorization|refresh_token/iu);
});

for (const [status, providerStatus, code, category] of [
  [401, 'UNAUTHENTICATED', { authenticationError: 'OAUTH_TOKEN_EXPIRED' }, 'AUTHENTICATION_ERROR'],
  [403, 'PERMISSION_DENIED', { authorizationError: 'USER_PERMISSION_DENIED' }, 'AUTHORIZATION_ERROR'],
  [429, 'RESOURCE_EXHAUSTED', { quotaError: 'RESOURCE_EXHAUSTED' }, 'RATE_LIMIT'],
  [503, 'UNAVAILABLE', {}, null],
]) {
  test(`reporting HTTP ${status} retains provider response identity instead of becoming a network failure`, async () => {
    const result = await collectFailure(status, failureBody(providerStatus, code, []));
    assert.equal(result.error_code, `GOOGLE_ADS_API_FAILED_HTTP_${status}${category ? `_${category}` : ''}`);
    assert.match(result.message, /request ID header-request-42/u);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|NETWORK_FAILURE/u);
  });
}

test('malformed locations, IDs and provider text never escape reporting error mapping', async () => {
  const body = failureBody('INVALID_ARGUMENT', { queryError: 'UNRECOGNIZED_FIELD' }, [{ fieldName: 'PRIVATE_ACCESS_TOKEN' }]);
  const failure = body.error.details[0];
  failure.requestId = 'PRIVATE_ID with spaces';
  const result = await collectFailure(400, body, 'PRIVATE_HEADER\nAuthorization: Bearer PRIVATE_ACCESS_TOKEN');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|Bearer|field locations|request ID/iu);
  assert.match(result.message, /UNRECOGNIZED_FIELD/u);
});

test('location limits reject malformed paths and cap unique safe paths at three', async () => {
  const body = failureBody('INVALID_ARGUMENT', { queryError: 'BAD_FIELD_NAME' }, [{ fieldName: 'query', index: 0 }]);
  body.error.details[0].errors = [
    { location: { fieldPathElements: [{ fieldName: 'query', index: -1 }] } },
    { location: { fieldPathElements: [{ fieldName: 'query', index: 1.5 }] } },
    { location: { fieldPathElements: [{ fieldName: 'query', index: 2147483648 }] } },
    { location: { fieldPathElements: Array.from({ length: 9 }, () => ({ fieldName: 'query' })) } },
    ...Array.from({ length: 5 }, (_, index) => ({ location: { fieldPathElements: [{ fieldName: 'query', index }] } })),
  ];
  const result = await collectFailure(400, body);
  assert.match(result.message, /field locations \["query\[0\]","query\[1\]","query\[2\]"\]/u);
  assert.doesNotMatch(result.message, /query\[3\]|2147483648|query\[-1\]/u);
});

test('safe body request ID is used when no safe header ID exists; unknown error text stays private', async () => {
  const result = await collectFailure(400, failureBody('INVALID_ARGUMENT', { queryError: 'BAD_FIELD_NAME' }, [{ fieldName: 'customer_id' }]), null);
  assert.match(result.message, /request ID body-request-42/u);
  assert.match(result.message, /field locations \["customer_id"\]/u);
  const source = new GoogleAdsSearchReportingSource('1234567890', async () => { throw new Error('PRIVATE_TOKEN'); });
  const unexpected = await source.collect({ source_id: source.id, job_key: 'CAMPAIGN_PERFORMANCE', source_context: context('CAMPAIGN_PERFORMANCE') });
  assert.doesNotMatch(JSON.stringify(unexpected), /PRIVATE_/u);
});
