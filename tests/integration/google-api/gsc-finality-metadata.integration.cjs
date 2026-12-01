const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const [build] = process.argv.slice(2);
const { GoogleSearchConsoleValidator } = require(path.join(build, 'main/sources/google-search-console/google-search-console-validator.js'));
const { parseGscDiscovery } = require(path.join(build, 'main/sources/google-search-console/gsc-finality-discovery.js'));
const { parseGscDateResponse } = require(path.join(build, 'main/sources/google-search-console/gsc-date-coverage.js'));

test('discovery recognizes observed firstIncompleteDate without changing native evidence or validation guards', async () => {
  const source_id = 'google-search-console-query-page';
  const source_context = { task_id: 'gsc-finality-discovery', site_url: 'https://bitkimark.com', country_filter: 'TUR',
    requested_date_start: '2026-08-31', requested_date_end: '2026-10-25' };
  const envelope = { schema_version: 1, request: { site_url: source_context.site_url, country_filter: 'TUR', search_type: 'web',
    data_state: 'all', dimensions: ['date'], start_date: '2026-08-31', end_date: '2026-10-25' },
    raw_response: { metadata: { firstIncompleteDate: '2026-10-24' } },
    response_received_at: '2026-10-25T09:00:00.000Z', response_received_at_origin: 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT' };
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-camel-boundary-'));
  try {
    const filename = path.join(directory, 'native.json');
    const bytes = Buffer.from(JSON.stringify(envelope));
    fs.writeFileSync(filename, bytes);
    const result = await new GoogleSearchConsoleValidator(source_id).validate({
      job: { source_id, source_context }, artifact: { source_id }, absolute_path: filename,
    });
    assert.equal(result.validation_status, 'VALID');
    assert.equal(parseGscDiscovery(envelope, source_context).first_incomplete_date, '2026-10-24');
    assert.deepEqual(fs.readFileSync(filename), bytes);
    for (const value of ['2026-02-30', '2026-10-26', '2026-08-30', null]) {
      assert.throws(() => parseGscDiscovery({ ...envelope, raw_response: { metadata: { firstIncompleteDate: value } } }, source_context));
    }
    assert.throws(() => parseGscDiscovery(envelope, { ...source_context, site_url: 'sc-domain:bitkimark.com' }));
    assert.throws(() => parseGscDiscovery({ ...envelope, response_received_at_origin: undefined }, source_context));
    assert.throws(() => parseGscDateResponse({ ...envelope, request: { ...envelope.request, data_state: 'final' } }, 'final'));
    assert.throws(() => parseGscDiscovery({ ...envelope, raw_response: { metadata: {
      firstIncompleteDate: '2026-10-24', first_incomplete_date: '2026-10-23',
    } } }, source_context));
    assert.equal(parseGscDiscovery({ ...envelope, raw_response: { metadata: { first_incomplete_date: '2026-10-24' } } }, source_context).first_incomplete_date, '2026-10-24');
  } finally { fs.rmSync(directory, { recursive: true }); }
});
