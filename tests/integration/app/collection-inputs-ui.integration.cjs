// Real-renderer check of the collection input journey: suggested set, one keyword list and one date range
// applied across datasets, bulk per-dataset entry, saved shape and controller Review. Synthetic only.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const [build, url] = process.argv.slice(2);
const { DesktopMultiSourceController } = require(path.join(build, 'main/app/desktop-multisource-controller.js'));

const workspace = { workspace_id: 'ws', workspace_name: 'Synthetic collection inputs' };
const connectionViews = [{ source_id: 'serpapi', credential_status: 'AVAILABLE', readiness_status: 'READY' }];
let presets = [];
let lastReview;
let sequence = 0;

const repository = {
  getWorkspace: () => workspace,
  listWorkspaces: () => [workspace],
  listSourceConnections: () => [],
  listRuns: () => [],
  getLastRunSettings: () => null,
  getSavedCollectionPreset: (_ws, id) => presets.find((p) => p.preset_id === id),
  listSavedCollectionPresets: () => presets,
  createSavedCollectionPreset: (input) => {
    sequence += 1;
    const preset = { ...structuredClone(input), preset_id: `inputs-${sequence}`, created_at: '2026-11-23T10:00:00Z', updated_at: '2026-11-23T10:00:00Z' };
    presets.push(preset);
    return preset;
  },
  updateSavedCollectionPreset: (input) => {
    const index = presets.findIndex((p) => p.preset_id === input.preset_id);
    presets[index] = { ...presets[index], ...structuredClone(input) };
    return presets[index];
  },
};
const controller = new DesktopMultiSourceController({
  repository,
  application_version: 'synthetic',
  google_trends_query_groups: [],
  readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) },
  now: () => new Date('2026-11-23T12:00:00Z'),
});
const sourcesOf = (name) => presets.find((p) => p.preset_name === name).reusable_configuration.sources;

(async () => {
  const browser = await chromium.launch({ headless: true });
  let page;
  try {
    page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => (route.request().url().startsWith(url) || route.request().url().startsWith('data:')
      ? route.continue() : route.abort()));
    await page.exposeBinding('qaPresets', () => presets);
    await page.exposeBinding('qaCreate', (_s, input) => repository.createSavedCollectionPreset(input));
    await page.exposeBinding('qaUpdate', (_s, input) => controller.updatePreset(input));
    await page.exposeBinding('qaReview', async (_s, draft) => { lastReview = await controller.reviewDraft(draft); return lastReview; });
    await page.exposeBinding('qaDraft', (_s, input) => controller.createDraft(input));
    await page.addInitScript(({ workspace, connectionViews }) => {
      const forbidden = async () => { throw Error('No provider, Run, import or export is permitted'); };
      window.roofroom = {
        getApplicationInfo: async () => ({ version: 'synthetic' }),
        getBootstrapStatus: async () => ({ query_config: { status: 'READY', config: { groups: [] } }, source_registry: { status: 'READY', sources: [] }, database: { status: 'READY' } }),
        getDesktopWorkspaces: async () => ({ workspaces: [workspace], selected_workspace_id: 'ws', connections: [] }),
        getDesktopWorkspaceConnections: async () => connectionViews,
        getGoogleProviderConfigurationStatus: async () => ({ oauth_app: { configured: false } }),
        getDesktopPresets: () => window.qaPresets(),
        createDesktopPreset: (input) => window.qaCreate(input),
        updateDesktopPreset: (input) => window.qaUpdate(input),
        createDesktopDraft: (input) => window.qaDraft(input),
        reviewDesktopDraft: (draft) => window.qaReview(draft),
        listDesktopRuns: async () => [],
        startDesktopDraft: forbidden,
        selectDesktopInputFile: forbidden,
      };
    }, { workspace, connectionViews });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'COLLECTIONS', exact: true }).click();

    // 1. A suggested set selects one dataset per source and names the collection.
    await page.getByRole('button', { name: /^Keyword research/ }).click();
    assert.equal(await page.getByLabel('New preset name').inputValue(), 'Keyword research');
    await page.getByText('4 datasets selected.', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Create Preset', exact: true }).click();
    const editor = page.getByTestId('preset-editor');
    await editor.getByLabel('Edit preset name').waitFor();

    // 2. Collection inputs: one keyword list for SerpApi + Keyword Planner, one date range for Trends.
    const panel = editor.getByTestId('collection-inputs');
    await panel.getByLabel('Collection keywords').fill(' starliçe ,yukka çiçeği\nzamia, zamia ');
    assert.deepEqual(await panel.getByRole('list', { name: 'Parsed keywords' }).getByRole('listitem').allInnerTexts(),
      ['starliçe', 'yukka çiçeği', 'zamia']);
    await panel.getByRole('button', { name: 'Apply keywords to 2 datasets', exact: true }).click();
    await panel.getByLabel('Collection start date').fill('2026-10-01');
    await panel.getByLabel('Collection end date').fill('2026-10-31');
    await panel.getByRole('button', { name: 'Apply dates to 1 dataset', exact: true }).click();
    await panel.getByRole('status').getByText(/Unchanged \(own window or no dates\): GSC/).waitFor();
    await editor.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await page.getByText(/Preset updated/).waitFor();
    let sources = sourcesOf('Keyword research');
    assert.deepEqual(sources.serpapi.queries, [
      { job_key: 'starlice', query: 'starliçe' },
      { job_key: 'yukka-cicegi', query: 'yukka çiçeği' },
      { job_key: 'zamia', query: 'zamia' },
    ]);
    assert.deepEqual(sources['google-keyword-planner'].groups,
      [{ group_id: 'keywords', group_name: 'Keywords', keywords: ['starliçe', 'yukka çiçeği', 'zamia'] }]);
    assert.equal(sources['google-trends'].date_mode, 'EXPLICIT');
    assert.equal(sources['google-trends'].requested_date_start, '2026-10-01');
    assert.equal(sources['google-trends'].requested_date_end, '2026-10-31');

    // 3. Per-dataset bulk entry: typing commas does not grow whitespace; IDs of kept queries survive edits.
    await editor.getByRole('button', { name: 'Configure Keyword Planner — Historical Metrics', exact: true }).click();
    const kwpInput = editor.getByLabel('Preset keyword group 1 keywords');
    assert.equal(await kwpInput.inputValue(), 'starliçe, yukka çiçeği, zamia');
    await kwpInput.fill('');
    await kwpInput.pressSequentially('monstera,  ficus , ');
    assert.equal(await kwpInput.inputValue(), 'monstera,  ficus , ');
    await editor.getByRole('button', { name: 'Configure SerpApi — SERP Snapshot', exact: true }).click();
    const serpInput = editor.getByLabel('Preset SERP queries');
    await serpInput.fill('zamia, starliçe, salon bitkisi');
    await editor.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await page.getByText(/Preset updated/).waitFor();
    sources = sourcesOf('Keyword research');
    assert.deepEqual(sources['google-keyword-planner'].groups[0].keywords, ['monstera', 'ficus']);
    assert.deepEqual(sources.serpapi.queries, [
      { job_key: 'zamia', query: 'zamia' },
      { job_key: 'starlice', query: 'starliçe' },
      { job_key: 'salon-bitkisi', query: 'salon bitkisi' },
    ]);

    // 4. Generated IDs pass the controller: a SerpApi-only collection Reviews to one Job per query.
    await page.getByRole('button', { name: 'New collection', exact: true }).click();
    await page.getByLabel('New preset name').fill('SERP batch');
    await page.getByRole('button', { name: /^[▾▸] SerpApi/ }).evaluate((el) => (el.getAttribute('aria-expanded') === 'true' ? null : el.click()));
    await page.getByLabel('New preset name').locator('xpath=ancestor::section[1]').getByRole('checkbox', { name: 'SerpApi — SERP Snapshot' }).check();
    await page.getByRole('button', { name: 'Create Preset', exact: true }).click();
    const serpEditor = page.getByTestId('preset-editor');
    await serpEditor.getByLabel('Edit preset name').waitFor();
    await serpEditor.getByLabel('Preset SERP queries').fill('starliçe, yukka çiçeği, zamia');
    await serpEditor.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await page.getByText(/Preset updated/).waitFor();
    await serpEditor.getByRole('button', { name: 'Review Preset', exact: true }).click();
    await serpEditor.getByTestId('preset-review').waitFor();
    assert.equal(lastReview.job_count, 3, JSON.stringify(lastReview.planning_blocking_reasons));

    // 5. Keyword Planner with no saved group: typing keeps focus in the same textarea and creates one group.
    await page.getByRole('button', { name: 'New collection', exact: true }).click();
    await page.getByLabel('New preset name').fill('KWP only');
    await page.getByRole('button', { name: /^[▾▸] Keyword Planner/ }).evaluate((el) => (el.getAttribute('aria-expanded') === 'true' ? null : el.click()));
    await page.getByLabel('New preset name').locator('xpath=ancestor::section[1]').getByRole('checkbox', { name: 'Keyword Planner — Historical Metrics' }).check();
    await page.getByRole('button', { name: 'Create Preset', exact: true }).click();
    const kwpEditor = page.getByTestId('preset-editor');
    await kwpEditor.getByLabel('Edit preset name').waitFor();
    const emptyKwp = kwpEditor.getByLabel('Preset keyword group 1 keywords');
    await emptyKwp.click();
    await emptyKwp.pressSequentially('starliçe, zamia');
    assert.equal(await emptyKwp.inputValue(), 'starliçe, zamia');
    await kwpEditor.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await page.getByText(/Preset updated/).waitFor();
    assert.deepEqual(sourcesOf('KWP only')['google-keyword-planner'].groups,
      [{ group_id: 'keywords', group_name: 'Keywords', keywords: ['starliçe', 'zamia'] }]);
    assert.deepEqual(errors, []);
    console.log('PASS real renderer: suggested set, collection keywords + dates applied, bulk per-dataset entry, saved shapes, SerpApi Review 3 Jobs');
  } catch (error) {
    console.error('RENDERER DIAGNOSTIC', await page?.locator('body').innerText());
    throw error;
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
