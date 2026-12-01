const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const [build, output, url] = process.argv.slice(2);
const { DesktopMultiSourceController } = require(path.join(build, 'main/app/desktop-multisource-controller.js'));
const PAGE = 'google-search-console-query-page'; const QUERY = 'google-search-console-query';
const site = 'https://bitkimark.com'; let available = false; let authorized = false; let discoveries = 0; let clock = '2026-10-25T10:00:00.000Z'; let writes = 0; let lastReview; let lastStart;
const workspace = { workspace_id: 'ws', workspace_name: 'Synthetic GSC', is_active: true };
const connection = { source_id: PAGE, site_url: site, credential_status: 'AVAILABLE', readiness_status: 'READY' };
const legacyRun = { run_id: 'legacy-gsc-query-page', workspace_id: 'ws', run_status: 'COMPLETED', created_at: '2026-10-20T09:00:00.000Z', started_at: '2026-10-20T09:00:01.000Z', completed_at: '2026-10-20T09:00:05.000Z', application_version: 'synthetic', selected_sources: [PAGE], requested_configuration: null, configuration_snapshot: { sources: { [PAGE]: { included: true } } } };
const finalizedRun = { run_id: 'finalized-gsc-two-sources', workspace_id: 'ws', run_status: 'COMPLETED', created_at: '2026-10-21T09:00:00.000Z', started_at: '2026-10-21T09:00:01.000Z', completed_at: '2026-10-21T09:00:05.000Z', application_version: 'synthetic', selected_sources: [QUERY, PAGE], requested_configuration: null, configuration_snapshot: { sources: { [QUERY]: { included: true, task_id: 'gsc-finalized-current-28-days' }, [PAGE]: { included: true, task_id: 'gsc-finalized-current-28-days' } } } };
let evidence = { evidence_version: 1, workspace_id: 'ws', site_url: site, search_type: 'web', country_filter: 'TUR', run_id: 'probe-run', job_id: 'probe-job', artifact_id: 'probe-artifact', attempt_id: 'probe-attempt', validation_id: 'probe-validation', artifact_sha256: 'a'.repeat(64), artifact_byte_size: 500, validation_status: 'VALID', request_start_date: '2026-08-31', request_end_date: '2026-10-25', first_incomplete_date: '2026-10-23', response_received_at: '2026-10-25T09:00:00.000Z' };
const preset = { preset_id: 'gsc-preset', workspace_id: 'ws', preset_name: 'Managed GSC preset', reusable_configuration: { sources: { [PAGE]: { included: true, task_id: 'gsc-finalized-current-28-days', site_url: site } } }, created_at: '2026-10-25T09:00:00Z', updated_at: '2026-10-25T09:00:00Z' };
const repository = new Proxy({ getSavedCollectionPreset: () => structuredClone(preset), getWorkspace: () => workspace, listSourceConnections: () => [{ source_id: PAGE, safe_metadata: { site_url: site } }], listRuns: () => [], listJobs: () => [], getLastRunSettings: () => null, listSavedCollectionPresets: () => [structuredClone(preset)] },
  { get(target, key) { if (key in target) return target[key]; return () => { writes++; throw Error('Unexpected write ' + String(key)); }; } });
const controller = new DesktopMultiSourceController({ repository, application_version: 'synthetic', source_order: [QUERY, PAGE], now: () => new Date(clock), authorize_gsc_discovery: async () => authorized, execute_gsc_discovery: async () => { discoveries++; available = true; evidence = { ...evidence, artifact_id: 'managed-' + discoveries, response_received_at: clock, request_end_date: clock.slice(0, 10), first_incomplete_date: clock.startsWith('2026-10-26') ? '2026-10-24' : '2026-10-23' }; return 'managed-discovery'; }, readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) }, load_gsc_finality: async () => available ? [evidence] : [] });
(async () => {
  fs.mkdirSync(output, { recursive: true }); const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } }); page.setDefaultTimeout(7000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.exposeBinding('qaPresets', () => [structuredClone(preset)]);
    await page.exposeBinding('qaDraft', (_s, input) => controller.createDraft(input));
    await page.exposeBinding('qaStart', async (_s, draft) => { lastStart = await controller.startDraft(draft); return lastStart; });
    await page.exposeBinding('qaReview', async (_s, draft) => { lastReview = await controller.reviewDraft(draft); return lastReview; });
    await page.addInitScript(({ workspace, connection, legacyRun, finalizedRun }) => {
      const forbidden = async () => { throw Error('Start, credential and preset changes forbidden'); };
      window.roofroom = { getApplicationInfo: async () => ({ version: 'synthetic' }), getBootstrapStatus: async () => ({ query_config: { status: 'READY', config: { groups: [] } }, source_registry: { status: 'READY', sources: [] }, database: { status: 'READY' } }),
        getDesktopWorkspaces: async () => ({ workspaces: [workspace], selected_workspace_id: workspace.workspace_id, connections: [connection] }), getDesktopWorkspaceConnections: async () => [connection], getDesktopPresets: () => window.qaPresets(), listDesktopRuns: async () => [legacyRun, finalizedRun],
        getDesktopRunState: async runId => ({ run: runId === legacyRun.run_id ? legacyRun : finalizedRun, jobs: [{ job_id: 'legacy-gsc-job', run_id: legacyRun.run_id, source_id: 'google-search-console-query-page', source_context: {}, job_key: 'query_page', execution_status: 'COMPLETED', validation_status: 'VALID', attempt_count: 1, started_at: legacyRun.started_at, completed_at: legacyRun.completed_at }], completed_jobs: 1, failed_jobs: 0, job_attempts: [] }),
        getGoogleProviderConfigurationStatus: async () => ({ oauth_application_status: 'CONFIGURED', ads_developer_token_status: 'CONFIGURED' }), createDesktopDraft: x => window.qaDraft(x), reviewDesktopDraft: x => window.qaReview(x),
        startDesktopDraft: x => window.qaStart(x), createDesktopPreset: forbidden, updateDesktopPreset: forbidden, deleteDesktopPreset: forbidden };
    }, { workspace, connection, legacyRun, finalizedRun });
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'ADVANCED', exact: true }).click();
    await page.getByRole('button', { name: /GSC — Finalized Query \+ Query × Page 28 Days/ }).click();
    assert.equal(await page.getByRole('button', { name: 'Review Quick Run', exact: true }).isDisabled(), true);
    await page.getByLabel('GSC Query × Page property').selectOption(site);
    await page.getByRole('button', { name: 'Review Quick Run', exact: true }).click();
    await page.getByText(/GSC discovery authorization was declined/).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Start Run', exact: true }).isDisabled(), true);
    authorized = true;
    await page.getByRole('button', { name: 'Back to Task', exact: true }).click();
    await page.getByRole('button', { name: 'Review Quick Run', exact: true }).click();
    const scope = page.getByRole('region', { name: 'GSC finalized scope' });
    await scope.getByText('2026-09-25 → 2026-10-22').waitFor();
    const text = await scope.innerText(); for (const value of [site, 'America/Los_Angeles', 'TUR', 'gsc-query-current-28', 'gsc-query-page-current-28-days', '2026-10-23']) assert.ok(text.includes(value));
    assert.ok(!text.includes('gsc-query-previous-28')); assert.equal(writes, 0); assert.deepEqual(errors, []);
    assert.equal(lastReview.job_count, 2); assert.equal(lastReview.can_start, true);
    assert.equal(await page.getByRole('button', { name: 'Start Run', exact: true }).isEnabled(), true);
    await page.screenshot({ path: path.join(output, 'gsc-two-current-review-synthetic.png'), fullPage: true });
    assert.equal(discoveries, 1);
    clock = '2026-10-26T10:00:00.000Z';
    await page.getByRole('button', { name: 'Start Run', exact: true }).click();
    await page.getByText('GSC finality was refreshed. Confirm the updated Review before Start.').waitFor();
    await scope.getByText('2026-09-26 → 2026-10-23').waitFor();
    assert(lastStart.review_required); assert.equal(lastStart.review_required.can_start, true);
    assert.equal(discoveries, 2); assert.equal(writes, 0); assert.deepEqual(errors, []);
    console.log('PASS GSC-MANAGED-UI: denial blocks; authorized Review discovers; stale Start displays renewed scope without reserving a report Run');
    await page.getByRole('button', { name: 'ADVANCED', exact: true }).click();
    await page.getByRole('button', { name: /GSC — Discover Finalized Date Boundary/ }).click();
    await page.getByTestId('task-recent-runs').getByText('No persisted runs for this task yet.').waitFor();
    await page.getByLabel('GSC Query × Page property').selectOption(site);
    await page.getByRole('button', { name: 'Review Quick Run', exact: true }).click();
    await page.getByRole('heading', { name: 'GSC Finality Discovery', exact: true }).waitFor();
    assert.equal(lastReview.job_count, 1); assert.equal(lastReview.can_start, true); assert.equal(writes, 0);
    await page.screenshot({ path: path.join(output, 'gsc-discovery-review-synthetic.png'), fullPage: true });
    console.log('PASS GSC-DISCOVERY-UI: explicit exact-property, one date-only discovery Job, frozen Pacific request; no Start');
    await page.getByRole('button', { name: 'HISTORY', exact: true }).click();
    const legacyHistory = page.locator('article').filter({ hasText: legacyRun.run_id });
    await legacyHistory.getByText(PAGE, { exact: true }).waitFor();
    assert.equal(await legacyHistory.getByText('GSC — Discover Finalized Date Boundary', { exact: true }).count(), 0);
    const finalizedHistory = page.locator('article').filter({ hasText: finalizedRun.run_id });
    assert.equal(await finalizedHistory.getByText('GSC — Finalized Query + Query × Page 28 Days', { exact: true }).count(), 1);
    await legacyHistory.getByRole('button').click();
    await page.locator('h3').getByText(PAGE, { exact: true }).waitFor();
    assert.equal(await page.locator('h3').getByText('GSC — Discover Finalized Date Boundary', { exact: true }).count(), 0);
    console.log('PASS GSC-HISTORY-UI: source-only legacy Run/Job are not labeled as discovery; duplicate finalized task labels collapse to one');
    await page.getByRole('button', { name: 'COLLECTIONS', exact: true }).click();
    await page.locator('.rr-collection-row').first().click();
    const editor = page.getByTestId('preset-editor');
    await editor.getByRole('button', { name: 'Review Preset', exact: true }).click();
    const presetScope = editor.getByTestId('preset-review'); await presetScope.getByText('2 sources · 2 jobs', { exact: true }).waitFor();
    clock = '2026-10-28T10:00:00.000Z';
    await editor.getByRole('button', { name: 'Start Preset Run', exact: true }).click();
    await presetScope.getByText('Reference date: 2026-10-28', { exact: true }).waitFor();
    assert(lastStart.review_required); assert.equal(writes, 0); assert.deepEqual(errors, []);
    console.log('PASS GSC-PRESET-RENEWAL-UI: Home and preset-editor Start both display updated Review; zero report writes');

  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
