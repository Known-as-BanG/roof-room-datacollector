const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { zipSync, strToU8 } = require('fflate');
const { chromium } = require('playwright');
const [build, work, url] = process.argv.slice(2);
const load = name => require(path.join(build, name));
const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
const { StateRepository } = load('main/storage/state-repository.js');
const { createProductionCollectionRuntime } = load('main/app/production-collection-runtime.js');
const { DesktopExecutionService } = load('main/app/desktop-execution-service.js');
const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');
const directories = Object.fromEntries(['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads'].map(k => [k, path.join(work, k)]));
directories.app_data_root = work; directories.runs = path.join(directories.data, 'runs');
for (const dir of Object.values(directories)) fs.mkdirSync(dir, { recursive: true });
assert.equal(initializeDatabase(directories).status, 'READY');
const rows = [['Ürün Grup ID', 'Varyant ID', 'İsim', 'Satış Fiyatı', 'İndirimli Fiyatı'], ['p1', 'v1', 'Fixture', '10', '']];
const workbook = zipSync({ 'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Products"/></sheets></workbook>'),
  'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${rows.map((row,i) => `<row r="${i+1}">${row.map((v,j) => `<c r="${String.fromCharCode(65+j)}${i+1}" t="str"><v>${v}</v></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`) });
const filename = path.join(work, 'ikas-urunler.xlsx'); fs.writeFileSync(filename, workbook);
let repository; let runtime; let service; let controller; let lastReview; let picks = 0;
function reopen() {
  repository = new StateRepository(getDatabasePath(directories));
  runtime = createProductionCollectionRuntime({ repository, directories, credentialStore: { readCredential: async () => { throw Error('No credentials'); } },
    googleTrendsSource: { id: 'google-trends' }, bitkimarkFetcher: async () => new Response('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://bitkimark.com/test</loc></url></urlset>', { status: 200, headers: { 'content-type': 'application/xml' } }) });
  service = new DesktopExecutionService(runtime.orchestrator, runtime.ikas_snapshots.observeExecution);
  controller = new DesktopMultiSourceController({ repository, ikas_snapshots: runtime.ikas_snapshots, application_version: 'fixture',
    readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) }, execute_run: async runId => { await service.execute(runId); } });
}
reopen();
const workspace = repository.createWorkspace({ workspace_name: 'Preset Save fixture' });
const preset = repository.createSavedCollectionPreset({ workspace_id: workspace.workspace_id, preset_name: 'Saved Products', reusable_configuration: { sources: {
  'ikas-products': { included: true, task_id: 'ikas-products-import', file_path: null },
  'bitkimark-sitemap': { included: true, task_id: 'bitkimark-sitemap', sitemaps: [{ requested_url: 'https://bitkimark.com/sitemap.xml', expected_host: 'bitkimark.com', parent_sitemap_url: null }] },
} } });
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, timezoneId: 'Europe/Istanbul' }); page.setDefaultTimeout(7000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.exposeBinding('fixturePresets', () => controller.listPresets(workspace.workspace_id));
    await page.exposeBinding('fixtureDraft', (_s, input) => controller.createDraft(input));
    await page.exposeBinding('fixtureSave', (_s, input) => controller.updatePreset(input));
    await page.exposeBinding('fixtureReview', async (_s, draft) => lastReview = await controller.reviewDraft(draft));
    await page.exposeBinding('fixtureFile', () => { picks++; return { canceled: false, file_path: filename, file_name: 'ikas-urunler.xlsx', file_size_bytes: workbook.length, file_type: 'XLSX' }; });
    await page.addInitScript(workspace => {
      const forbidden = async () => { throw Error('Provider, activation and extra import actions forbidden'); };
      window.roofroom = { getApplicationInfo: async () => ({ version: 'fixture' }),
        getBootstrapStatus: async () => ({ query_config: { status: 'READY', config: { groups: [] } }, source_registry: { status: 'READY', sources: [] }, database: { status: 'READY' } }),
        getDesktopWorkspaces: async () => ({ workspaces: [workspace], selected_workspace_id: workspace.workspace_id, connections: [] }), getDesktopWorkspaceConnections: async () => [],
        getDesktopPresets: () => window.fixturePresets(), listDesktopRuns: async () => [],
        getGoogleProviderConfigurationStatus: async () => ({ oauth_application_status: 'CONFIGURED' }),
        createDesktopDraft: x => window.fixtureDraft(x), updateDesktopPreset: x => window.fixtureSave(x), reviewDesktopDraft: x => window.fixtureReview(x),
        selectDesktopInputFile: () => window.fixtureFile(), startDesktopDraft: forbidden };
    }, workspace);
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'PRESETS', exact: true }).click();
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    const input = page.getByTestId('preset-ikas-file-input');
    await input.getByRole('button', { name: 'Select Products XLSX for Preset', exact: true }).click();
    await input.getByText('ikas-urunler.xlsx', { exact: true }).waitFor();
    const save = page.getByRole('button', { name: 'Save Changes', exact: true });
    assert.equal(await save.isEnabled(), true, 'Selecting XLSX must enable Save Changes');
    await save.click();
    await page.getByText('Preset updated: Saved Products', { exact: true }).waitFor();
    const saved = repository.getSavedCollectionPreset(workspace.workspace_id, preset.preset_id);
    const snapshot = saved.reusable_configuration.sources['ikas-products'].saved_snapshot;
    assert.ok(snapshot, 'Save Changes must persist accepted evidence association in the preset');
    assert.equal(repository.listJobs(snapshot.run_id)[0].validation_status, 'VALID');
    assert.equal(snapshot.imported_at, repository.listAttempts(snapshot.job_id)[0].completed_at);
    await page.clock.setFixedTime(new Date(snapshot.imported_at));
    await input.getByText(/READY — 0 gün önce yüklendi/).waitFor();
    assert.equal(picks, 1);
    repository.close(); reopen();
    const later = new Date(snapshot.imported_at); later.setDate(later.getDate() + 7); await page.clock.setFixedTime(later);
    fs.unlinkSync(filename);
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'PRESETS', exact: true }).click();
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await input.getByText(/READY — 7 gün önce yüklendi/).waitFor();
    await page.getByRole('button', { name: 'Review Preset', exact: true }).click();
    await page.getByRole('button', { name: 'Start Preset Run', exact: true }).waitFor();
    assert.equal(lastReview.can_start, true); assert.equal(lastReview.job_count, 1);
    assert.deepEqual(lastReview.reviewed_draft.resolved_configuration.sources['ikas-products'].active_snapshot, snapshot);
    const run = await controller.startDraft(lastReview.reviewed_draft); await service.execute(run.run.run_id);
    assert.deepEqual(repository.getRun(run.run.run_id).selected_sources, ['bitkimark-sitemap']);
    assert.equal(repository.listRuns(workspace.workspace_id).flatMap(r => repository.listJobs(r.run_id)).filter(j => j.source_id === 'ikas-products').length, 1);
    assert.equal(repository.listAttempts(snapshot.job_id).length, 1); assert.equal(picks, 1); assert.deepEqual(errors, []);
    console.log('PASS IKAS-PRESET-SAVE: select XLSX → Save Changes → accepted preset association → database/UI reopen → READY 0/7 days without original file; Review/Run reuse without extra import Attempts');
  } finally { await browser.close(); repository.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
