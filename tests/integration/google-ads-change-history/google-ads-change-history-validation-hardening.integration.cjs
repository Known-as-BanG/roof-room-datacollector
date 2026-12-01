const assert = require('node:assert/strict');
const path = require('node:path');

const [buildRoot] = process.argv.slice(2);
if (!buildRoot) throw new Error('Expected compiled build root.');

const validatorModule = require(
  path.join(
    buildRoot,
    'main/sources/google-ads/google-ads-change-history-validator.js',
  ),
);

const {
  validateGoogleAdsChangeHistoryEvidence,
} = validatorModule;

const base = {
  source_id: 'google-ads-change-history',
  dataset_type: 'CHANGE_HISTORY',
  request_context: {
    customer_id: '1234567890',
    requested_date_start: '2026-01-01',
    requested_date_end: '2026-01-31',
  },
  raw_artifact: {
    kind: 'GOOGLE_ADS_SEARCH_STREAM',
  },
};

const noData =
  validateGoogleAdsChangeHistoryEvidence({
    ...base,
    rows: [],
  });

assert.equal(
  noData.status,
  'NO_DATA',
);

const row = {change_date_time:'2026-10-23 12:00:00',user_email:'synthetic@example.com',
  client_type:'GOOGLE_ADS_WEB_CLIENT',change_resource_type:'CAMPAIGN',
  change_resource_name:'customers/123/campaigns/456',resource_change_operation:'UPDATE'};
assert.equal(validateGoogleAdsChangeHistoryEvidence({...base,rows:Array(9999).fill(row)}).status,'ACCEPTED');
for (const count of [10000,10001]) {
  assert.throws(() => validateGoogleAdsChangeHistoryEvidence({...base,rows:Array(count).fill(row)}), /coverage.*(uncertain|incomplete)|limit/i);
}

assert.throws(
  () =>
    validateGoogleAdsChangeHistoryEvidence({
      ...base,
      rows: [
        {
          change_date_time: '2026-01-01T10:00:00Z',
          user_email: 'user@example.com',
          client_type: 'GOOGLE_ADS_WEB_CLIENT',
          change_resource_type: 'CAMPAIGN',
          resource_change_operation: 'UPDATE',
        },
      ],
    }),
);

console.log(
  'PASS GOOGLE-ADS-CHANGE-HISTORY-VALIDATION-002: truthful NO_DATA and row semantics fail closed',
);

(async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'change-history-cap-'));
  const file = path.join(root,'raw.json');
  const body = JSON.stringify([{results:Array(6000).fill({change_event:row})},
    {results:Array(4000).fill({change_event:row})}]);
  try {
    fs.writeFileSync(file,body);
    const result = await new validatorModule.GoogleAdsChangeHistoryValidator().validate({
      run:{run_id:'synthetic'},job:{run_id:'synthetic',source_id:base.source_id},
      artifact:{run_id:'synthetic',source_id:base.source_id},absolute_path:file,
    });
    assert.equal(result.validation_status,'INVALID_SCHEMA');assert.equal(result.checks_failed,1);
    assert.match(result.findings[0].message,/coverage is uncertain.*10000/);
    assert.equal(fs.readFileSync(file,'utf8'),body,'capped raw evidence stays intact');
    console.log('PASS CHANGE-HISTORY-CAP: stream-wide cap rejects uncertain coverage and preserves raw bytes');
    const nativeRow = { changeEvent: { changeDateTime:'2026-10-06 07:40:42.303643',
      userEmail:'synthetic@example.com',clientType:row.client_type,changeResourceType:row.change_resource_type,
      changeResourceName:row.change_resource_name,resourceChangeOperation:row.resource_change_operation } };
    const malformedRow = structuredClone(nativeRow); delete malformedRow.changeEvent.changeResourceName;
    const cases = [
      [[{results:Array(4).fill(nativeRow),fieldMask:'changeEvent.changeDateTime',requestId:'synthetic'}], 'VALID'],
      [[], 'NO_DATA'], [[{results:[]}], 'NO_DATA'],
      [{error:{code:400,message:'Synthetic provider error'}}, 'INVALID_SCHEMA'],
      [[{results:{}}], 'INVALID_SCHEMA'], [[{results:[{}]}], 'INVALID_SCHEMA'],
      [[{results:[malformedRow]}], 'INVALID_SCHEMA'],
    ];
    for (const [response, expected] of cases) {
      const raw = JSON.stringify(response); fs.writeFileSync(file,raw);
      const decision = await new validatorModule.GoogleAdsChangeHistoryValidator().validate({
        run:{run_id:'synthetic'},job:{run_id:'synthetic',source_id:base.source_id},
        artifact:{run_id:'synthetic',source_id:base.source_id},absolute_path:file,
      });
      assert.equal(decision.validation_status,expected);
      assert.equal(fs.readFileSync(file,'utf8'),raw,'validation must preserve raw bytes');
    }
    console.log('PASS CHANGE-HISTORY-REST: native rows, genuine empty results and malformed/error responses remain distinct');
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
})().catch(error => {console.error(error);process.exitCode=1;});
