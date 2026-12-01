// The current and previous windows of one Run must not share a raw filename (raw storage refuses overwrite).
const assert = require('node:assert/strict');
const path = require('node:path');
const { GoogleSearchConsoleQuerySource } = require(path.join(process.argv[2], 'main/sources/google-search-console/google-search-console-source.js'));
(async () => {
  const source = new GoogleSearchConsoleQuerySource('https://example.test', async () => ({ status: 200, body: { rows: [] } }));
  const collect = (job_key) => source.collect({ job_key, source_context: { site_url: 'https://example.test', requested_date_start: '2026-01-01', requested_date_end: '2026-01-28', country_filter: 'TUR', task_id: 'gsc-query-current-previous-28-days' } });
  const [a, b] = [await collect('gsc-query-current-28'), await collect('gsc-query-previous-28')];
  assert.equal(a.result_type, 'ARTIFACT_PRODUCED', JSON.stringify(a));
  assert.equal(a.preferred_filename, 'gsc-query.json');
  assert.equal(b.preferred_filename, 'gsc-query-previous-28.json');
  console.log('PASS GSC query windows use distinct raw filenames');
})().catch((e) => { console.error(e); process.exitCode = 1; });
