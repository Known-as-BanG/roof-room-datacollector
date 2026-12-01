const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { fixture, families } = require('../blog-writing-packs/blog-v2-readiness-fixture.cjs');
const { DesktopBlogWritingPackV2Controller } = require(path.join(process.argv[2], 'main/app/desktop-blog-writing-pack-v2-controller.js'));
const { createDesktopBlogWritingPackV2Handler } = require(path.join(process.argv[2], 'main/app/desktop-blog-writing-pack-v2-ipc.js'));
const baseUrl = process.argv[4];
(async () => {
  const f = fixture(); const selected = families.map(([source, type], i) => f.add(`ui_${i}`, source, type));
  f.add('optional', 'google-trends', 'INTEREST_OVER_TIME');
  const excluded = f.add('foreign'); f.runs.get(excluded.run_id).workspace_id = 'workspace_other';
  const inProgress = f.add('in_progress'); f.runs.get(inProgress.run_id).run_status = 'RUNNING';
  const repository = { ...f.repository, getWorkspace: (id) => ['workspace_one', 'workspace_other'].includes(id) ? { workspace_id: id } : null,
    listRuns: (id) => [...f.runs.values()].filter((run) => run.workspace_id === id) };
  let serial = 0;
  const controller = new DesktopBlogWritingPackV2Controller({ repository, loader: f.loader, store: f.store,
    now: () => new Date('2026-10-15T12:00:00.000Z'), create_id: () => `desktop_ui_${++serial}`, application_version: 'ui-test' });
  const handler = createDesktopBlogWritingPackV2Handler({ controller, assertTrustedSender: () => {} });
  const calls = []; let releaseDelayed = null;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = []; page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeBinding('blogV2Command', async (_source, intent) => {
      calls.push(structuredClone(intent));
      const response = await handler('trusted-fixture', intent);
      if (intent.action === 'EVALUATE' && releaseDelayed === 'delay') await new Promise((resolve) => { releaseDelayed = resolve; });
      return response;
    });
    await page.addInitScript(() => {
      window.__acquisitionCalls = 0;
      const forbidden = async () => { window.__acquisitionCalls += 1; throw new Error('Acquisition is forbidden in this fixture'); };
      window.roofroom = {
        getApplicationInfo: async () => ({ version: 'ui-test' }),
        getBootstrapStatus: async () => ({ query_config: { status: 'READY', config: { groups: [] } }, source_registry: { status: 'READY', sources: [] }, database: { status: 'READY' } }),
        getDesktopWorkspaces: async () => ({ workspaces: [
          { workspace_id: 'workspace_one', workspace_name: 'Evidence Workspace' },
          { workspace_id: 'workspace_other', workspace_name: 'Other Workspace' }], selected_workspace_id: 'workspace_one', connections: [] }),
        getDesktopWorkspaceConnections: async () => [], getDesktopPresets: async () => [], listDesktopRuns: async () => [],
        createDesktopDraft: async ({ workspace_id }) => ({ workspace_id, origin: { kind: 'BLANK' }, reusable_configuration: { sources: {} }, source_cards: [] }),
        getGoogleProviderConfigurationStatus: async () => ({ oauth_application_status: 'NOT_CONFIGURED', ads_developer_token_status: 'NOT_CONFIGURED' }),
        blogWritingPackV2: (intent) => window.blogV2Command(intent),
        startDesktopDraft: forbidden, retryDesktopFailed: forbidden, resumeDesktopInterrupted: forbidden,
      };
    });
    for (let i = 0; ; i++) {
      try { await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 3000 }); break; }
      catch (error) { if (i === 20) throw error; await new Promise((resolve) => setTimeout(resolve, 100)); }
    }
    await page.getByRole('heading', { name: 'Collections', exact: true }).waitFor();
    await page.getByRole('button', { name: 'ADVANCED', exact: true }).click({ timeout: 4000 });
    await page.getByRole('tab', { name: 'Blog v2', exact: true }).click({ timeout: 4000 });
    await page.getByRole('heading', { name: 'Blog v2 evidence draft', exact: true }).waitFor();
    await page.getByTestId('blog-v2-catalog').waitFor();
    for (const [, type] of families) assert.equal(await page.getByTestId(`blog-family-${type}`).count(), 1);
    assert.equal(await page.getByLabel('Required Keyword Planner keywords').inputValue(), '');
    assert.equal(await page.getByLabel('Required SERP queries').inputValue(), '');
    for (const checkbox of await page.getByRole('checkbox').all()) assert.equal(await checkbox.isChecked(), false);
    assert.equal(await page.getByLabel('Select evidence job_foreign', { exact: true }).count(), 0);
    assert.equal(await page.getByLabel('Select evidence job_in_progress', { exact: true }).count(), 0);
    assert.ok((await page.getByTestId('blog-family-INTEREST_OVER_TIME').innerText()).includes('Optional'));

    await page.getByLabel('Required Keyword Planner keywords').fill('synthetic\nmissing keyword');
    await page.getByLabel('Required SERP queries').fill('synthetic query');
    const beforeInvalid = calls.filter((item) => item.action === 'REVIEW').length;
    await page.getByLabel('Required Keyword Planner keywords').fill('duplicate\nduplicate');
    for (const i of [2, 5]) await page.getByLabel(`Select evidence job_ui_${i}`).check();
    await page.getByRole('button', { name: 'Review selection', exact: true }).click();
    await page.getByText('Enter unique nonblank terms, one per line, or leave the set unresolved.', { exact: true }).waitFor();
    assert.equal(calls.filter((item) => item.action === 'REVIEW').length, beforeInvalid);
    await page.getByLabel('Required Keyword Planner keywords').fill('synthetic\nmissing keyword');
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.getByRole('button', { name: 'COLLECTIONS', exact: true }).click();
    assert.equal(await page.getByRole('heading', { name: 'Blog v2 evidence draft' }).count(), 1);
    await page.getByLabel('Keyword Planner start date').fill('2025-08-01');
    await page.getByLabel('Keyword Planner end date').fill('2026-07-31');
    await page.getByLabel('Keyword Planner country', { exact: true }).selectOption('TR');
    await page.getByLabel('Keyword Planner language', { exact: true }).selectOption('tr');
    await page.getByLabel('Keyword Planner network', { exact: true }).selectOption('GOOGLE_SEARCH');
    for (const i of [2, 5]) await page.getByLabel(`Select evidence job_ui_${i}`).check();
    await page.getByRole('button', { name: 'Review selection', exact: true }).click();
    await page.getByTestId('blog-v2-review').waitFor();
    const reviewCall = calls.find((item) => item.action === 'REVIEW');
    assert.deepEqual(reviewCall.requirements.keyword_planner_keywords, ['synthetic', 'missing keyword']);
    assert.deepEqual(reviewCall.requirements.serp_queries, ['synthetic query']);
    assert.deepEqual(reviewCall.selections, [selected[2], selected[5]]);
    assert.equal(reviewCall.requirements.gsc_requested_dates, null, 'Dates must not be inferred from selected history');
    assert.deepEqual(reviewCall.requirements.keyword_planner_scope, { requested_date_start: '2025-08-01', requested_date_end: '2026-07-31', country_code: 'TR', language_code: 'tr', keyword_plan_network: 'GOOGLE_SEARCH' });
    if (process.env.BLOG_V2_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.BLOG_V2_SCREENSHOT_DIR, { recursive: true });
      await page.getByRole('heading', { name: 'Blog v2 evidence draft' }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(process.env.BLOG_V2_SCREENSHOT_DIR, 'blog-v2-review.png') });
      await page.getByTestId('blog-family-KEYWORD_HISTORICAL_METRICS').screenshot({ path: path.join(process.env.BLOG_V2_SCREENSHOT_DIR, 'blog-v2-planner-coverage.png') });
    }
    assert.ok((await page.getByTestId('blog-family-KEYWORD_HISTORICAL_METRICS').innerText()).includes('missing keyword'));
    await page.getByTestId('blog-family-KEYWORD_HISTORICAL_METRICS').getByText('currency_context', { exact: true }).waitFor();
    await page.getByText('attempt_ui_2', { exact: true }).first().waitFor();
    await page.getByText('validation_ui_2', { exact: true }).first().waitFor();
    assert.equal(fs.existsSync(path.join(f.root, 'packages')), false);
    await page.getByRole('button', { name: 'Freeze draft', exact: true }).click();
    await page.getByTestId('blog-v2-frozen').waitFor();
    assert.equal(await page.getByLabel('Required Keyword Planner keywords').isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Publish JSON package', exact: true }).isDisabled(), true);
    const frozenId = fs.readdirSync(path.join(f.root, 'packages'))[0];
    const before = fs.readFileSync(path.join(f.root, 'packages', frozenId, 'BLOG_DRAFT.json'));
    await page.getByRole('button', { name: 'Evaluate readiness', exact: true }).click();
    await page.getByText('Readiness evaluated.', { exact: true }).waitFor();
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'packages', frozenId, 'BLOG_DRAFT.json')), before);

    await page.getByRole('button', { name: 'COLLECTIONS', exact: true }).click();
    await page.getByRole('button', { name: 'ADVANCED', exact: true }).click();
    await page.getByRole('tab', { name: 'Blog v2', exact: true }).click();
    await page.getByLabel('Saved Blog v2 drafts').selectOption(frozenId);
    await page.getByRole('button', { name: 'Load draft', exact: true }).click();
    await page.getByTestId('blog-v2-frozen').waitFor();
    assert.equal(await page.getByLabel('Required Keyword Planner keywords').inputValue(), 'synthetic\nmissing keyword');
    fs.appendFileSync(path.join(f.root, 'runs', selected[2].run_id, 'raw.json'), ' ');
    await page.getByRole('button', { name: 'Evaluate readiness', exact: true }).click();
    await page.getByText('ARTIFACT_INTEGRITY_FAILED', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Publish JSON package', exact: true }).isDisabled(), true);

    const changed = JSON.parse(before); changed.requirements.keyword_planner_keywords = ['changed after freeze'];
    fs.writeFileSync(path.join(f.root, 'packages', frozenId, 'BLOG_DRAFT.json'), JSON.stringify(changed));
    await page.getByRole('button', { name: 'Evaluate readiness', exact: true }).click();
    await page.getByText('DRAFT_CHANGED', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Publish JSON package', exact: true }).isDisabled(), true);

    fs.writeFileSync(path.join(f.root, 'packages', frozenId, 'BLOG_DRAFT.json'), before);
    releaseDelayed = 'delay';
    await page.getByRole('button', { name: 'Evaluate readiness', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="blog-v2-frozen"] button') !== null);
    for (let i = 0; typeof releaseDelayed !== 'function'; i++) { if (i > 100) throw new Error('Evaluation did not enter delay'); await new Promise((resolve) => setTimeout(resolve, 10)); }
    await page.getByLabel('Active Workspace').selectOption('workspace_other');
    releaseDelayed(); releaseDelayed = null;
    await page.getByRole('button', { name: 'ADVANCED', exact: true }).click();
    await page.getByRole('tab', { name: 'Blog v2', exact: true }).click();
    await page.getByTestId('blog-v2-catalog').waitFor();
    assert.equal(await page.getByTestId('blog-v2-frozen').count(), 0);
    assert.equal(await page.getByLabel('Required Keyword Planner keywords').inputValue(), '');
    assert.equal(await page.getByText(frozenId, { exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => window.__acquisitionCalls), 0);
    assert.deepEqual(errors, []);
    console.log('PASS DESKTOP-BLOG-V2-UI: real renderer → typed desktop handler → real selection/store/readiness; review, freeze, reload, guards and Workspace race');
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
