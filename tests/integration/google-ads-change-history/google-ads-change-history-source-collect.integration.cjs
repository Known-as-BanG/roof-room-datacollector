const assert = require('node:assert/strict');
const path = require('node:path');

const [buildRoot] = process.argv.slice(2);
if (!buildRoot) throw new Error('Expected compiled build root.');

const {
  GoogleAdsChangeHistorySource,
} = require(
  path.join(
    buildRoot,
    'main/sources/google-ads/google-ads-change-history-source.js',
  ),
);

const calls = [];

const requester = async (request) => {
  calls.push(request);

  return {
    status: 200,
    body: {
      results: [],
    },
    raw_body: new TextEncoder().encode(
      '{"results":[]}',
    ),
  };
};

(async () => {
  const source =
    new GoogleAdsChangeHistorySource(
      '1234567890',
      requester,
      () => new Date('2026-10-24T12:00:00Z'),
    );

  const result =
    await source.collect({
      source_id: 'google-ads-change-history',
      job_key: 'CHANGE_HISTORY',
      source_context: {
        source_id: 'google-ads-change-history',
        dataset_type: 'CHANGE_HISTORY',
        customer_id: '1234567890',
        requested_date_start: '2026-09-25',
        requested_date_end: '2026-10-23',
        time_zone: 'Europe/Istanbul',
        metadata_evidence: [{customer_id:'1234567890',time_zone:'Europe/Istanbul',validation_status:'VALID'}],
        dataset_schema_version: 1,
      },
    });

  assert.equal(
    result.result_type,
    'ARTIFACT_PRODUCED',
  );

  assert.equal(
    calls.length,
    1,
  );

  assert.match(
    calls[0].body.query,
    /change_date_time >= '2026-09-25'/u,
  );

  assert.match(
    calls[0].body.query,
    /change_date_time < '2026-10-24' LIMIT 10000/u,
  );

  const valid = {source_id:'google-ads-change-history',dataset_type:'CHANGE_HISTORY',customer_id:'1234567890',
    requested_date_start:'2026-09-25',requested_date_end:'2026-10-23',time_zone:'Europe/Istanbul',
    metadata_evidence:[{customer_id:'1234567890',time_zone:'Europe/Istanbul',validation_status:'VALID'}],dataset_schema_version:1};
  for (const [now, change] of [
    ['2026-10-24T21:00:00Z',{}], ['2026-10-24T12:00:00Z',{time_zone:undefined}],
    ['2026-10-24T12:00:00Z',{time_zone:'UTC'}], ['2026-10-24T12:00:00Z',{metadata_evidence:[]}],
    ['2026-10-28T06:31:25.336Z',{requested_date_start:'2026-09-28',requested_date_end:'2026-10-27'}],
  ]) {
    const before=calls.length;
    const invalid=await new GoogleAdsChangeHistorySource('1234567890',requester,()=>new Date(now))
      .collect({source_context:{...valid,...change}});
    assert.equal(invalid.result_type,'FAILED');assert.equal(invalid.error_code,'SOURCE_CONFIGURATION_INVALID');
    assert.equal(calls.length,before);
  }

  console.log(
    'PASS GOOGLE-ADS-CHANGE-HISTORY-SOURCE-COLLECT-001: source collection produces raw artifact',
  );
})();
