const assert = require('node:assert/strict'), path = require('node:path');
const { chromium } = require('playwright');
const [build, url] = process.argv.slice(2);
const { DesktopMultiSourceController } = require(path.join(build, 'main/app/desktop-multisource-controller.js'));
const source = 'google-ads-search-reporting', customer = '1357924680';
const workspace = { workspace_id: 'ws', workspace_name: 'Synthetic search terms UI' };

let lastReview;
const preset = { preset_id: 'saved', workspace_id: 'ws', preset_name: 'Untouched', reusable_configuration: { sources: {} } };
const before = JSON.stringify(preset);
const repo = new Proxy({
  getWorkspace: () => workspace,
  listSourceConnections: () => [{ workspace_id: 'ws', source_id: source, credential_ref: 'synthetic', safe_metadata: { customer_id: '717-703-6003' } }],
  listRuns: () => [], getLastRunSettings: () => null, listSavedCollectionPresets: () => [preset],
}, { get(target, key) { if (key in target) return target[key]; return () => { throw Error('Forbidden repository write ' + String(key)); }; } });
const controller = new DesktopMultiSourceController({
  repository: repo, source_order: [source], application_version: 'synthetic',
  now: () => new Date('2026-10-27T09:00:00Z'),
  readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) },
  credential_availability: { hasCredential: async () => true },
  load_ads_customer_metadata: async () => [{ workspace_id: 'ws', customer_id: customer, time_zone: 'Europe/Istanbul', validation_status: 'VALID' }],
});

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await page.exposeBinding('qaDraft', (_s, x) => controller.createDraft(x));
    await page.exposeBinding('qaReview', async (_s, x) => { lastReview = await controller.reviewDraft(x); return lastReview; });
    await page.exposeBinding('qaConnections', (_s, id) => controller.getWorkspaceConnections(id));
    await page.addInitScript(({ workspace, preset }) => {
      const forbidden = async () => { throw Error('Start/providers/writes forbidden in UI QA'); };
      window.roofroom = {
        getApplicationInfo: async () => ({ version: 'synthetic' }),
        getBootstrapStatus: async () => ({ query_config: { status: 'READY', config: { groups: [] } }, source_registry: { status: 'READY', sources: [] }, database: { status: 'READY' } }),
        getDesktopWorkspaces: async () => ({ workspaces: [workspace], selected_workspace_id: 'ws', connections: [] }),
        getDesktopWorkspaceConnections: (id) => window.qaConnections(id),
        getDesktopPresets: async () => [preset], listDesktopRuns: async () => [],
        getGoogleProviderConfigurationStatus: async () => ({ oauth_application_status: 'AVAILABLE' }),
        createDesktopDraft: (x) => window.qaDraft(x), reviewDesktopDraft: (x) => window.qaReview(x),
        startDesktopDraft: forbidden, createDesktopPreset: forbidden, updateDesktopPreset: forbidden, deleteDesktopPreset: forbidden,
      };
    }, { workspace, preset });
    for (let i = 0; ; i++) { try { await page.goto(url, { waitUntil: 'networkidle', timeout: 3000 }); break; } catch (e) { if (i === 20) throw e; await new Promise((r) => setTimeout(r, 100)); } }

    await page.getByRole('button', { name: 'ADVANCED', exact: true }).click();
    await page.getByTestId('task-card').filter({ hasText: 'Google Ads — Search Terms (Explicit Period)' }).click();
    const review = page.getByRole('button', { name: 'Review Quick Run', exact: true });
    const start = page.getByLabel('Search Terms period start', { exact: true });
    const end = page.getByLabel('Search Terms period end', { exact: true });
    assert.ok(await review.isDisabled(), 'Review is blocked before an explicit period is entered');

    await start.fill('2026-10-20');
    await end.fill('2026-10-19');
    assert.ok(await review.isDisabled(), 'A reversed inclusive period is not reviewable');

    await end.fill('2026-10-27');
    assert.ok(await review.isEnabled(), 'A valid inclusive period enables Review');
    await review.click();
    await page.getByRole('button', { name: 'Start Run', exact: true }).waitFor();
    assert.equal(lastReview.included_sources.length, 1);
    assert.equal(lastReview.job_count, 1, 'One explicit SEARCH_TERMS Job');
    assert.equal(lastReview.can_start, true, 'Reviewed explicit period is startable');
    assert.ok(JSON.stringify(lastReview).includes('PENDING_FINAL_DAY'), 'End day equal to today is labelled pending, not final');
    assert.equal(JSON.stringify(preset), before, 'Review must not mutate saved presets');
    assert.deepEqual(errors, []);
    console.log('PASS actual UI -> explicit Search Terms period: reversed range blocked, valid inclusive range reviewed, no Start or provider calls');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
