// Real-renderer check: a preset is created, completed, saved, reopened and Reviewed entirely in Presets.
// Synthetic controller and window.roofroom only; no Run, provider, import or export is possible.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const [build, url] = process.argv.slice(2);
const { DesktopMultiSourceController } = require(path.join(build, 'main/app/desktop-multisource-controller.js'));

const workspace = { workspace_id: 'ws', workspace_name: 'Synthetic preset primary' };
const adsTaskName = 'Google Ads — Conversion-Date Performance';
const unsavedTaskName = 'Google Ads — Search Terms (Explicit Period)';
const connectionViews = [{ source_id: 'google-ads-search-reporting', customer_id: '1357924680', credential_status: 'AVAILABLE', readiness_status: 'READY' }];
let presets = [];
let lastReview;
let sequence = 0;

const repository = {
  getWorkspace: () => workspace,
  listWorkspaces: () => [workspace],
  listSourceConnections: () => [{ source_id: 'google-ads-search-reporting', safe_metadata: { customer_id: '1357924680' } }],
  listRuns: () => [],
  getLastRunSettings: () => null,
  getSavedCollectionPreset: (_ws, id) => presets.find((p) => p.preset_id === id),
  listSavedCollectionPresets: () => presets,
  createSavedCollectionPreset: (input) => {
    sequence += 1;
    const preset = { ...structuredClone(input), preset_id: `primary-${sequence}`, created_at: '2026-11-12T10:00:00Z', updated_at: '2026-11-12T10:00:00Z' };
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
  now: () => new Date('2026-11-12T12:00:00Z'),
});

(async () => {
  const browser = await chromium.launch({ headless: true });
  let page;
  try {
    page = await browser.newPage();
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

    // 1. Configure and save from Presets: the new-preset form creates a blocked-but-saved preset with named blockers.
    await page.getByLabel('New preset name').fill('Primary ads period');
    await page.getByRole('button',{name:/^[▾▸] Google Ads/}).evaluate(el=>el.getAttribute('aria-expanded')==='true'?null:el.click());
    const unsaved = page.getByRole('checkbox', { name: unsavedTaskName });
    assert.equal(await unsaved.isDisabled(), false, 'Explicit-period Search Terms is an approved Saved Preset dataset');
    await page.getByRole('checkbox', { name: adsTaskName }).check();
    await page.getByRole('button', { name: 'Create Preset', exact: true }).click();
    const editor = page.getByTestId('preset-editor');
    await editor.getByLabel('Edit preset name').waitFor();
    const blocker = editor.getByTestId(`preset-task-blocker-${'google-ads-conversion-date-performance'}`);
    await blocker.waitFor();
    assert.match(await blocker.innerText(), /Dataset blocked: Enter a valid start and end date/);
    assert.equal(await editor.getByRole('button', { name: 'Review Preset', exact: true }).isDisabled(), true,
      'Review must stay disabled while a blocker is present');
    assert.equal(await editor.getByTestId('preset-blockers').isVisible(), true);

    // 2. Complete the explicit period inside the preset editor (no Tasks navigation), save, Review.
    await editor.getByLabel(`${adsTaskName} start date`).fill('2026-09-01');
    await editor.getByLabel(`${adsTaskName} end date`).fill('2026-09-30');
    await editor.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await page.getByText(/Preset updated/).waitFor();
    await blocker.waitFor({ state: 'detached' });
    await editor.getByRole('button', { name: 'Review Preset', exact: true }).click();
    await editor.getByTestId('preset-review').waitFor();
    assert.equal(lastReview.can_start, true, JSON.stringify(lastReview.planning_blocking_reasons));
    assert.equal(lastReview.job_count, 3);

    // 3. Reopen after reload: persisted inputs are shown intact in the same editor.
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'COLLECTIONS', exact: true }).click();
    await page.locator('.rr-collection-row', { hasText: 'Primary ads period' }).click();
    const reopened = page.getByTestId('preset-editor');
    await reopened.getByLabel(`${adsTaskName} start date`).waitFor();
    assert.equal(await reopened.getByLabel(`${adsTaskName} start date`).inputValue(), '2026-09-01');
    assert.equal(await reopened.getByLabel(`${adsTaskName} end date`).inputValue(), '2026-09-30');
    assert.equal(await reopened.getByTestId('preset-task-blocker-google-ads-conversion-date-performance').count(), 0);

    // 4. Action Conversions is a Saved Preset dataset: completed in the editor, saved, and its Review reports the missing evidence reader truthfully.
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'COLLECTIONS', exact: true }).click();
    const actionName = 'Google Ads — Action-Specific Conversions';
    await page.getByRole('button', { name: 'New collection', exact: true }).click();
    await page.getByLabel('New preset name').fill('Primary action preset');
    await page.getByRole('button',{name:/^[▾▸] Google Ads/}).evaluate(el=>el.getAttribute('aria-expanded')==='true'?null:el.click());
    await page.getByLabel('New preset name').locator('xpath=ancestor::section[1]').getByRole('checkbox', { name: actionName }).check();
    await page.getByRole('button', { name: 'Create Preset', exact: true }).click();
    const actionEditor = page.getByTestId('preset-editor');
    await actionEditor.getByLabel('Edit preset name').waitFor();
    assert.match(await actionEditor.getByTestId('preset-task-blocker-google-ads-action-conversions').innerText(), /accepted Conversion Actions artifact ID/);
    await actionEditor.getByLabel(`${actionName} artifact ID`).fill('artifact_synthetic_actions');
    await actionEditor.getByLabel(`${actionName} resources`).fill('customers/1357924680/conversionActions/1234');
    await actionEditor.getByRole('checkbox', { name: `${actionName} Grain CAMPAIGN` }).check();
    await actionEditor.getByRole('checkbox', { name: `${actionName} Date basis CONVERSION_DATE` }).check();
    await actionEditor.getByRole('checkbox', { name: `${actionName} Reporting window W30` }).check();
    await actionEditor.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await page.getByText(/Preset updated/).waitFor();
    await actionEditor.getByRole('button', { name: 'Review Preset', exact: true }).click();
    await actionEditor.getByTestId('preset-review').getByText(/Accepted action and advertiser metadata readers are required/).waitFor();
    assert.equal(lastReview.can_start, false);
    assert.equal(lastReview.job_count, 0);
    assert.equal(lastReview.reviewed_draft, null);
    assert.deepEqual(errors, []);
    console.log('PASS real renderer: preset created in Presets with named blocker, dates completed in editor, saved, Review ready, reopened intact; no Tasks visit, Run, provider or import');
  } catch (error) {
    console.error('RENDERER DIAGNOSTIC', await page?.locator('body').innerText());
    throw error;
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
