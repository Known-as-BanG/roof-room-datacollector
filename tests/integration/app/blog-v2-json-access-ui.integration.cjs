const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { publicationFixture } = require('./blog-v2-json-publication-fixture.cjs');
const load = (name) => require(path.join(process.argv[2], name));
const { DesktopBlogWritingPackV2Controller } = load('main/app/desktop-blog-writing-pack-v2-controller.js');
const { createDesktopBlogWritingPackV2Handler } = load('main/app/desktop-blog-writing-pack-v2-ipc.js');
const { createBlogWritingPackV2FileActions } = load('main/app/application-file-access.js');
(async () => {
  const s = await publicationFixture(); const native = []; let failOpen = false; let delay = null;
  const repository = { ...s.f.repository, getWorkspace: (id) => ['workspace_one', 'workspace_other'].includes(id) ? { workspace_id: id } : null,
    listRuns: (id) => [...s.f.runs.values()].filter((run) => run.workspace_id === id) };
  const controller = new DesktopBlogWritingPackV2Controller({ repository, loader: s.f.loader, store: s.f.store,
    now: () => new Date('2026-10-15T12:00:00.000Z'), create_id: () => 'unused', application_version: 'test', file_actions: createBlogWritingPackV2FileActions(s.packages_root, {
      openPath: async (file) => { if (failOpen) return 'private native association error'; native.push(['OPEN', file]); return ''; },
      showItemInFolder: (file) => { native.push(['REVEAL', file]); },
    }) });
  const handler = createDesktopBlogWritingPackV2Handler({ assertTrustedSender: () => {}, controller });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); const errors = []; const calls = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeBinding('blogV2Command', async (_source, intent) => {
      calls.push(intent); const response = await handler('fixture', intent);
      if (intent.action === 'OPEN_JSON' && delay === 'wait') await new Promise((resolve) => { delay = resolve; });
      return response;
    });
    await page.addInitScript(() => {
      window.roofroom = {
        getApplicationInfo: async () => ({ version: 'json-access-ui-test' }),
        getBootstrapStatus: async () => ({ query_config: { status: 'READY', config: { groups: [] } }, source_registry: { status: 'READY', sources: [] }, database: { status: 'READY' } }),
        getDesktopWorkspaces: async () => ({ workspaces: [{ workspace_id: 'workspace_one', workspace_name: 'Fixture Workspace' }, { workspace_id: 'workspace_other', workspace_name: 'Other Workspace' }], selected_workspace_id: 'workspace_one', connections: [] }),
        getDesktopWorkspaceConnections: async () => [], getDesktopPresets: async () => [], listDesktopRuns: async () => [],
        createDesktopDraft: async ({ workspace_id }) => ({ workspace_id, origin: { kind: 'BLANK' }, reusable_configuration: { sources: {} }, source_cards: [] }),
        getGoogleProviderConfigurationStatus: async () => ({ oauth_application_status: 'NOT_CONFIGURED', ads_developer_token_status: 'NOT_CONFIGURED' }),
        blogWritingPackV2: (intent) => window.blogV2Command(intent),
      };
    });
    for (let i = 0; ; i++) { try { await page.goto(process.argv[4], { waitUntil: 'networkidle', timeout: 3000 }); break; } catch (error) { if (i === 20) throw error; await new Promise((resolve) => setTimeout(resolve, 100)); } }
    await page.getByRole('heading', { name: 'Collection Operations' }).waitFor();
    await page.getByRole('button', { name: 'BLOG V2', exact: true }).click();
    await page.getByLabel('Saved Blog v2 drafts').selectOption('draft');
    await page.getByRole('button', { name: 'Load draft', exact: true }).click();
    await page.getByTestId('blog-v2-frozen').waitFor();
    const panel = page.getByTestId('blog-v2-publications');
    await panel.waitFor({ timeout: 4000 });
    const choose = panel.getByLabel('Published Blog v2 JSON');
    const open = panel.getByRole('button', { name: 'Open JSON', exact: true });
    const reveal = panel.getByRole('button', { name: 'Reveal JSON', exact: true });
    assert.equal(await open.isDisabled(), true); assert.equal(await reveal.isDisabled(), true);
    await choose.selectOption(s.intent.package_id);
    await open.click(); await panel.getByText('JSON opened.', { exact: true }).waitFor();
    await reveal.click(); await panel.getByText('JSON revealed in file manager.', { exact: true }).waitFor();
    assert.deepEqual(native, [['OPEN', fs.realpathSync(s.payload_path)], ['REVEAL', fs.realpathSync(s.payload_path)]]);
    assert.equal((await page.locator('body').innerText()).includes(s.f.root), false);
    assert.equal(await page.getByRole('button', { name: 'Publish JSON package' }).isDisabled(), true, 'Stored output access cannot approve current source eligibility');
    assert.ok((await page.getByTestId('blog-v2-frozen').innerText()).includes('Coverage: PARTIAL'));
    failOpen = true; await open.click();
    await panel.getByText('The verified JSON could not be opened. Check its default application or use Reveal JSON.', { exact: true }).waitFor();
    failOpen = false;
    const original = fs.readFileSync(s.payload_path); fs.unlinkSync(s.payload_path);
    await reveal.click(); await panel.getByText('Published JSON is missing or inaccessible.', { exact: true }).waitFor();
    assert.equal(await open.isDisabled(), true); assert.equal(await reveal.isDisabled(), true);
    assert.equal(fs.existsSync(s.payload_path), false, 'UI must not regenerate missing output');
    await panel.getByRole('button', { name: 'Refresh publications' }).click();
    await panel.getByText('No verified JSON publications are available for this draft.', { exact: true }).waitFor();
    fs.writeFileSync(s.payload_path, original);
    await panel.getByRole('button', { name: 'Refresh publications' }).click();
    await choose.selectOption(s.intent.package_id);
    const changed = Buffer.from(original); changed[changed.indexOf(Buffer.from('fixture_index'))] ^= 1; fs.writeFileSync(s.payload_path, changed);
    await open.click(); await panel.getByText('Published JSON failed verification. It may be missing or modified; it was not replaced.', { exact: true }).waitFor();
    assert.equal(await reveal.isDisabled(), true); fs.writeFileSync(s.payload_path, original);
    await panel.getByRole('button', { name: 'Refresh publications' }).click(); await choose.selectOption(s.intent.package_id);
    delay = 'wait'; await open.click();
    for (let i = 0; typeof delay !== 'function'; i++) { if (i > 100) throw new Error('Open not delayed'); await new Promise((resolve) => setTimeout(resolve, 10)); }
    await page.getByLabel('Active Workspace').selectOption('workspace_other'); delay(); delay = null;
    await page.getByRole('button', { name: 'BLOG V2', exact: true }).click();
    await page.getByTestId('blog-v2-catalog').waitFor();
    assert.equal(await page.getByTestId('blog-v2-publications').count(), 0);
    assert.equal(await page.getByText('JSON opened.', { exact: true }).count(), 0);
    assert.equal(calls.some((intent) => intent.action === 'PUBLISH'), false);
    assert.deepEqual(errors, []);
    console.log('PASS BLOG-V2-JSON-ACCESS-UI: existing persisted JSON list, guarded Open/Reveal, native failure, missing/hash drift, unavailable controls and Workspace race; real current readiness remains PARTIAL');
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
