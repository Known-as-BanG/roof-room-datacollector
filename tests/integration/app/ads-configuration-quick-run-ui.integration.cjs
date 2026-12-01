const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const [build, url] = process.argv.slice(2);
const { DesktopMultiSourceController } = require(path.join(build, 'main/app/desktop-multisource-controller.js'));
const source = 'google-ads-configuration';
const account = '1357924680';
const missing = [
  'CAMPAIGN_NEGATIVE_KEYWORDS', 'AD_GROUP_NEGATIVE_KEYWORDS', 'SHARED_NEGATIVE_KEYWORDS',
  'CAMPAIGN_NEGATIVE_KEYWORD_LISTS', 'ACCOUNT_NEGATIVE_KEYWORD_LISTS', 'CONVERSION_ACTIONS',
  'CONVERSION_GOAL_CAMPAIGN_CONFIGS', 'CUSTOM_CONVERSION_GOALS', 'CUSTOMER_CONVERSION_TRACKING_SETTINGS',
  'CAMPAIGN_SETTINGS', 'CAMPAIGN_BUDGETS', 'CAMPAIGN_TARGETING_CRITERIA',
];
const goals = ['CUSTOMER_CONVERSION_GOALS', 'CAMPAIGN_CONVERSION_GOALS'];
const workspace = { workspace_id: 'ws_configuration_qa', workspace_name: 'Synthetic Configuration QA' };
const connection = { workspace_id: workspace.workspace_id, source_id: source, credential_ref: 'synthetic-reference', safe_metadata: { customer_id: '717-703-6003' } };
const preset = { preset_id: 'existing', workspace_id: workspace.workspace_id, preset_name: 'Existing goals', reusable_configuration: { sources: { [source]: { included: true, customer_id: account, datasets: goals } } } };
const before = JSON.stringify(preset);
let lastReview;
let blocked = false;
let connections = [connection];
let credentialAvailable = true;
const repository = new Proxy({
  getWorkspace: () => workspace, listSourceConnections: () => connections, listRuns: () => [],
  getLastRunSettings: () => null, listSavedCollectionPresets: () => [preset], getSavedCollectionPreset: () => preset,
}, { get(target, key) { if (key in target) return target[key]; return () => { throw Error(`Unexpected repository operation ${String(key)}`); }; } });
const controller = new DesktopMultiSourceController({ repository, source_order: [source], application_version: 'synthetic-configuration-qa',
  readiness: { getReadiness: async () => ({ readiness_status: blocked ? 'AUTHENTICATION_REQUIRED' : 'READY' }) },
  credential_availability: { hasCredential: async () => credentialAvailable },
});

(async () => {
  const view = (await controller.getWorkspaceConnections(workspace.workspace_id)).find(item => item.source_id === source);
  assert.equal(view.customer_id, account, 'The actual Configuration connection response must expose its own normalized customer_id');
  assert.equal(view.credential_status, 'AVAILABLE');
  assert.ok(!('credential_ref' in view) && !('safe_metadata' in view), 'Only safe view fields may cross into the renderer');
  credentialAvailable = false;
  assert.equal((await controller.getWorkspaceConnections(workspace.workspace_id)).find(item => item.source_id === source).credential_status, 'MISSING');
  credentialAvailable = true;
  connections = [{ ...connection, safe_metadata: {} }, { ...connection, source_id: 'google-ads-search-terms', safe_metadata: { customer_id: '9999999999' } }];
  assert.equal((await controller.getWorkspaceConnections(workspace.workspace_id)).find(item => item.source_id === source).customer_id, null, 'Do not substitute a sibling source account');
  connections = [];
  const absent = (await controller.getWorkspaceConnections(workspace.workspace_id)).find(item => item.source_id === source);
  assert.equal(absent.customer_id, null);
  assert.equal(absent.credential_status, 'NOT_CONFIGURED');
  connections = [connection];
  console.log('PASS CONFIG-CONNECTION: real controller maps only own-source safe account, normalizes dashes, preserves credential states and does not leak privileged fields or substitute sibling accounts');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.exposeBinding('qaDraft', (_sender, input) => controller.createDraft(input));
    await page.exposeBinding('qaReview', async (_sender, draft) => { lastReview = await controller.reviewDraft(draft); return lastReview; });
    await page.exposeBinding('qaConnections', (_sender, workspaceId) => controller.getWorkspaceConnections(workspaceId));
    await page.addInitScript(({ workspace, preset }) => {
      const forbidden = async () => { throw Error('Start, provider and persistence writes forbidden in Configuration UI QA'); };
      window.roofroom = {
        getApplicationInfo: async () => ({ version: 'synthetic-configuration-qa' }),
        getBootstrapStatus: async () => ({ query_config: { status: 'READY', config: { groups: [] } }, source_registry: { status: 'READY', sources: [] }, database: { status: 'READY' } }),
        getDesktopWorkspaces: async () => ({ workspaces: [workspace], selected_workspace_id: workspace.workspace_id, connections: [] }),
        getDesktopWorkspaceConnections: id => window.qaConnections(id), getDesktopPresets: async () => [preset], listDesktopRuns: async () => [],
        getGoogleProviderConfigurationStatus: async () => ({ oauth_application_status: 'CONFIGURED' }),
        createDesktopDraft: input => window.qaDraft(input), reviewDesktopDraft: input => window.qaReview(input),
        startDesktopDraft: forbidden, createDesktopPreset: forbidden, updateDesktopPreset: forbidden, deleteDesktopPreset: forbidden,
      };
    }, { workspace, preset });
    for (let i = 0; ; i++) {
      try { await page.goto(url, { waitUntil: 'networkidle', timeout: 3000 }); break; }
      catch (error) { if (i === 20) throw error; await new Promise(resolve => setTimeout(resolve, 100)); }
    }
    const open = async () => {
      await page.getByRole('button', { name: 'ADVANCED', exact: true }).click();
      await page.getByTestId('task-card').filter({ hasText: 'Google Ads — Configuration Snapshots' }).click();
    };
    await open();
    const choices = page.getByRole('group', { name: 'Google Ads Configuration datasets' });
    assert.equal(await choices.getByRole('checkbox').count(), 14);
    assert.equal(await choices.getByRole('checkbox', { checked: true }).count(), 0);
    const reviewButton = page.getByRole('button', { name: 'Review Quick Run', exact: true });
    assert.ok(await reviewButton.isDisabled());
    for (const dataset of missing) await choices.getByRole('checkbox', { name: dataset, exact: true }).check();
    assert.ok(await reviewButton.isDisabled(), 'An explicit connected account is required');
    await page.getByLabel('Configuration customer account', { exact: true }).selectOption(account);
    await reviewButton.click();
    await page.getByRole('button', { name: 'Start Run', exact: true }).waitFor();
    assert.equal(lastReview.can_start, true);
    assert.equal(lastReview.job_count, 12);
    assert.deepEqual(lastReview.included_sources, [source]);
    const reviewed = lastReview.reviewed_draft;
    assert.deepEqual(reviewed.reusable_configuration.sources[source].datasets, missing);
    const jobs = reviewed.resolved_configuration.sources[source].jobs;
    assert.deepEqual(jobs.map(job => job.dataset_type), missing);
    assert.ok(jobs.every(job => job.customer_id === account));
    for (const goal of goals) assert.ok(!jobs.some(job => job.dataset_type === goal));
    assert.equal(await page.locator('dl div').filter({ has: page.getByText('Jobs', { exact: true }) }).locator('dd').innerText(), '12');
    assert.ok((await page.locator('body').innerText()).includes(`Customer: ${account}`));
    console.log('PASS CONFIG-UI-001: actual renderer/controller Review resolves only the 12 selected Jobs for the connected account; both accepted goals excluded');

    await page.getByRole('button', { name: 'Back to Task', exact: true }).click();
    for (const dataset of missing) await choices.getByRole('checkbox', { name: dataset, exact: true }).uncheck();
    assert.ok(await reviewButton.isDisabled());
    await choices.getByRole('checkbox', { name: goals[0], exact: true }).check();
    await reviewButton.click();
    await page.getByRole('button', { name: 'Start Run', exact: true }).waitFor();
    assert.equal(lastReview.job_count, 1);
    assert.deepEqual(lastReview.reviewed_draft.reusable_configuration.sources[source].datasets, [goals[0]]);
    await page.getByRole('button', { name: 'Back to Task', exact: true }).click();
    for (const box of await choices.getByRole('checkbox').all()) await box.check();
    await reviewButton.click();
    await page.getByRole('button', { name: 'Start Run', exact: true }).waitFor();
    assert.equal(lastReview.job_count, 14);
    console.log('PASS CONFIG-UI-002: empty selection blocks Review; changing the selection requires fresh Review; single goal and all 14 remain selectable');

    const presetReview = await controller.reviewDraft(await controller.createDraft({ workspace_id: workspace.workspace_id, origin: { kind: 'SAVED_PRESET', preset_id: preset.preset_id } }));
    assert.equal(presetReview.job_count, 2);
    assert.deepEqual(presetReview.reviewed_draft.reusable_configuration.sources[source].datasets, goals);
    assert.equal(JSON.stringify(preset), before);
    blocked = true;
    const denied = await controller.reviewDraft({ ...reviewed, origin: { kind: 'BLANK' }, reusable_configuration: reviewed.reusable_configuration });
    assert.equal(denied.can_start, false);
    await page.reload({ waitUntil: 'networkidle' });
    await open();
    await choices.getByRole('checkbox', { name: 'CONVERSION_ACTIONS', exact: true }).check();
    await page.getByLabel('Configuration customer account', { exact: true }).selectOption(account);
    assert.ok(await reviewButton.isDisabled(), 'Source readiness still gates the actual renderer');
    assert.equal(JSON.stringify(preset), before);
    assert.deepEqual(errors, []);
    console.log('PASS CONFIG-UI-003: existing preset still reviews its two saved goals unchanged; failed readiness blocks controller Start eligibility and UI Review; no writes/Start/provider calls');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
