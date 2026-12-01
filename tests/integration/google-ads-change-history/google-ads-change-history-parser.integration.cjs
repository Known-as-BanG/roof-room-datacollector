const assert = require('node:assert/strict');
const path = require('node:path');

const [buildRoot] = process.argv.slice(2);
if (!buildRoot) throw new Error('Expected compiled build root.');

const parserModule = require(
  path.join(
    buildRoot,
    'main/sources/google-ads/google-ads-change-history-adapter.js',
  ),
);

const {
  normalizeGoogleAdsChangeHistoryRows,
} = parserModule;

const rows = normalizeGoogleAdsChangeHistoryRows([
  {
    change_event: {
      change_date_time: '2026-01-01T10:00:00Z',
      user_email: 'user@example.com',
      client_type: 'GOOGLE_ADS_WEB_CLIENT',
      change_resource_type: 'CAMPAIGN',
      change_resource_name: 'customers/123/campaigns/456',
      resource_change_operation: 'UPDATE',
    },
  },
]);

assert.deepEqual(
  rows,
  [
    {
      change_date_time: '2026-01-01T10:00:00Z',
      user_email: 'user@example.com',
      client_type: 'GOOGLE_ADS_WEB_CLIENT',
      change_resource_type: 'CAMPAIGN',
      change_resource_name: 'customers/123/campaigns/456',
      resource_change_operation: 'UPDATE',
    },
  ],
);

const nativeEvent = {
  changeDateTime: '2026-10-06 07:40:42.303643',
  userEmail: 'synthetic@example.com',
  clientType: 'GOOGLE_ADS_WEB_CLIENT',
  changeResourceType: 'CAMPAIGN',
  changeResourceName: 'customers/1234567890/campaigns/456',
  resourceChangeOperation: 'UPDATE',
};
assert.deepEqual(normalizeGoogleAdsChangeHistoryRows([{ changeEvent: nativeEvent }]), [{
  change_date_time: nativeEvent.changeDateTime,
  user_email: nativeEvent.userEmail,
  client_type: nativeEvent.clientType,
  change_resource_type: nativeEvent.changeResourceType,
  change_resource_name: nativeEvent.changeResourceName,
  resource_change_operation: nativeEvent.resourceChangeOperation,
}]);
assert.deepEqual(normalizeGoogleAdsChangeHistoryRows([]), []);
for (const field of Object.keys(nativeEvent)) {
  const missing = { ...nativeEvent }; delete missing[field];
  assert.throws(() => normalizeGoogleAdsChangeHistoryRows([{ changeEvent: missing }]), /must be a string/);
  for (const value of [null, 42, {}]) {
    assert.throws(() => normalizeGoogleAdsChangeHistoryRows([{ changeEvent: { ...nativeEvent, [field]: value } }]), /must be a string/);
  }
}
for (const invalid of [{}, { changeEvent: null }, { changeEvent: [] }]) {
  assert.throws(() => normalizeGoogleAdsChangeHistoryRows([invalid]), /change_event is required/);
}

console.log(
  'PASS GOOGLE-ADS-CHANGE-HISTORY-PARSER-001: provider rows normalize without changing semantics',
);
