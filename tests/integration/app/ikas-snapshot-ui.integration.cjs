const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const [build, url] = process.argv.slice(2);
const { DesktopMultiSourceController } = require(path.join(build, 'main/app/desktop-multisource-controller.js'));
const { createDesktopIkasSnapshotHandler } = require(path.join(build, 'main/app/desktop-ikas-snapshot-ipc.js'));
const snapshot = { workspace_id: 'ws', source_id: 'ikas-products', run_id: 'original-import', job_id: 'original-job',
  attempt_id: 'original-attempt', artifact_id: 'original-artifact', validation_id: 'original-validation',
  sha256: 'a'.repeat(64), byte_size: 100, filename: 'products.xlsx', imported_at: '2026-10-18T12:00:00.000Z' };
const workspace = { workspace_id: 'ws', workspace_name: 'Synthetic imports', is_active: true };
const other = { workspace_id: 'other', workspace_name: 'Other Workspace', is_active: false };
const preset = { workspace_id: 'ws', preset_id: 'preset', preset_name: 'Blog import reuse', reusable_configuration: { sources: {
  'ikas-products': { included: true, task_id: 'ikas-products-import', file_path: null },
  'bitkimark-sitemap': { included: true, task_id: 'bitkimark-sitemap', sitemaps: [{ requested_url: 'https://bitkimark.com/sitemap.xml', expected_host: 'bitkimark.com', parent_sitemap_url: null }] },
} } };
let active = false; let invalid = false; let activations = 0; let lastReview;
const store = {
  status: async ws => ws !== 'ws' || !active ? { status: 'NOT_ACTIVATED', snapshot: null }
    : invalid ? { status: 'INVALID', snapshot: null } : { status: 'READY', snapshot },
  active: async ws => ws === 'ws' && active && !invalid ? snapshot : null,
  candidates: async ws => ws === 'ws' ? [snapshot] : [],
  activate: async (ws, selected) => { assert.equal(ws, 'ws'); assert.deepEqual(selected, {
    run_id: snapshot.run_id, job_id: snapshot.job_id, artifact_id: snapshot.artifact_id }); active = true; activations++; },
};
const handler = createDesktopIkasSnapshotHandler({ store, assertTrustedSender: event => assert.equal(event, 'trusted') });
const repository = { getWorkspace: ws => ws === 'ws' ? workspace : other, listSourceConnections: () => [],
  listSavedCollectionPresets: ws => ws === 'ws' ? [preset] : [], getSavedCollectionPreset: () => preset,
  getLastRunSettings: () => null };
const controller = new DesktopMultiSourceController({ repository, ikas_snapshots: store, source_order: ['ikas-products', 'bitkimark-sitemap'],
  application_version: 'synthetic', now: () => new Date('2026-10-25T12:00:00Z'),
  readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) } });
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, timezoneId: 'Europe/Istanbul' });
    page.setDefaultTimeout(8000); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.clock.setFixedTime(new Date('2026-10-25T12:00:00Z'));
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.exposeBinding('qaSnapshot', (_source, intent) => handler('trusted', intent));
    await page.exposeBinding('qaDraft', (_source, intent) => controller.createDraft(intent));
    await page.exposeBinding('qaReview', async (_source, draft) => { lastReview = await controller.reviewDraft(draft); return lastReview; });
    await page.addInitScript(({ workspace, other, preset }) => {
      const forbidden = async () => { throw Error('No Start, file picker, credentials or provider requests allowed'); };
      window.roofroom = { getApplicationInfo: async () => ({ version: 'synthetic' }),
        getBootstrapStatus: async () => ({ query_config: { status: 'READY', config: { groups: [] } }, source_registry: { status: 'READY', sources: [] }, database: { status: 'READY' } }),
        getDesktopWorkspaces: async () => ({ workspaces: [workspace, other], selected_workspace_id: 'ws', connections: [] }),
        getDesktopWorkspaceConnections: async () => [], getDesktopPresets: async ws => ws === 'ws' ? [preset] : [], listDesktopRuns: async () => [],
        getGoogleProviderConfigurationStatus: async () => ({ oauth_application_status: 'CONFIGURED', ads_developer_token_status: 'CONFIGURED' }),
        ikasProductsSnapshot: intent => window.qaSnapshot(intent), createDesktopDraft: intent => window.qaDraft(intent), reviewDesktopDraft: draft => window.qaReview(draft),
        selectDesktopInputFile: forbidden, startDesktopDraft: forbidden };
    }, { workspace, other, preset });
    await page.goto(url, { waitUntil: 'networkidle' });
    const openCollectionReview = async () => {
      await page.getByRole('button', { name: 'COLLECTIONS', exact: true }).click();
      await page.locator('.rr-collection-row').first().click();
      await page.getByRole('button', { name: 'Review Preset', exact: true }).click();
    };
    await page.getByRole('button', { name: 'SOURCES', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Active Products import', exact: true });
    await panel.getByText(/No active accepted import/).waitFor();
    await panel.getByRole('button', { name: 'Choose accepted import' }).click();
    assert.equal(activations, 0);
    assert.equal(await panel.getByRole('button', { name: 'Activate selected accepted import' }).isDisabled(), true);
    await panel.getByLabel('Accepted Products import', { exact: true }).selectOption(snapshot.artifact_id);
    await panel.getByRole('button', { name: 'Activate selected accepted import' }).click();
    await panel.getByTestId('ikas-active-import').getByText(/READY \(! 7 gün önce yüklendi\)/).waitFor();
    assert.equal(activations, 1);
    const localized = await page.evaluate(value => new Date(value).toLocaleString(), snapshot.imported_at);
    assert.ok((await panel.innerText()).includes(localized));
    await page.getByRole('button', { name: 'ADVANCED', exact: true }).click();
    await page.getByRole('button', { name: /İkas — Products Import/ }).click();
    await page.getByRole('button', { name: 'Review Quick Run', exact: true }).click();
    await page.getByText(/No new acquisition or Run is needed/).waitFor();
    const reuse = page.getByTestId('review-reused-imports');
    await reuse.getByText('0 executable Jobs · 1 reused accepted import', { exact: true }).waitFor();
    assert.match(await reuse.innerText(), /products.xlsx/);
    assert.match(await reuse.innerText(), /original-import/);
    assert.match(await reuse.innerText(), /original-artifact/);
    assert.equal(lastReview.job_count, 0); assert.equal(lastReview.can_start, false);
    assert.equal(await page.getByRole('button', { name: 'Start Run', exact: true }).isDisabled(), true);
    await openCollectionReview();
    await page.getByRole('button', { name: 'Start Preset Run', exact: true }).waitFor();
    assert.equal(lastReview.can_start, true); assert.equal(lastReview.job_count, 1);
    await reuse.getByText('1 executable Jobs · 1 reused accepted import', { exact: true }).waitFor();
    assert.match(await reuse.innerText(), /No new Job or Attempt/);
    assert.match(await reuse.innerText(), /General Run exports exclude reused imports/);
    assert.match(await reuse.innerText(), /BLOG V2/);
    assert.match(await reuse.innerText(), /field requirements/);
    assert.equal(lastReview.reviewed_draft.resolved_configuration.sources['ikas-products'].active_snapshot.run_id, snapshot.run_id);
    assert.equal(activations, 1);
    await openCollectionReview();
    await reuse.getByText('1 executable Jobs · 1 reused accepted import', { exact: true }).waitFor();
    assert.match(await reuse.innerText(), /original-artifact/);
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'SOURCES', exact: true }).click();
    await panel.getByTestId('ikas-active-import').waitFor(); assert.equal(activations, 1);
    await page.getByLabel('Active Workspace', { exact: true }).selectOption('other');
    await page.getByRole('button', { name: 'SOURCES', exact: true }).click();
    await panel.getByText(/No active accepted import/).waitFor();
    assert.equal(await panel.getByText('products.xlsx', { exact: false }).count(), 0);
    await page.getByLabel('Active Workspace', { exact: true }).selectOption('ws');
    await page.getByRole('button', { name: 'SOURCES', exact: true }).click();
    await panel.getByTestId('ikas-active-import').waitFor();
    invalid = true; await panel.getByRole('button', { name: 'Choose accepted import' }).click();
    await panel.getByText(/Reuse is blocked/).waitFor(); assert.equal(await panel.getByTestId('ikas-active-import').count(), 0);
    await openCollectionReview();
    assert.equal(await reuse.count(), 0, 'Invalid evidence must not be presented as a reused accepted import');
    invalid = false; await page.clock.setFixedTime(new Date(snapshot.imported_at));
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'SOURCES', exact: true }).click();
    await panel.getByTestId('ikas-active-import').getByText(/READY \(! 0 gün önce yüklendi\)/).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS IKAS-SNAPSHOT-UI: explicit activation, 0/7-day local age, restart, no-file mixed Review, Workspace isolation, invalid evidence; no Start/import/provider calls');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
