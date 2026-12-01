const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const [buildRoot, workRoot, url] = process.argv.slice(2);
if (!buildRoot || !workRoot || !url) throw new Error('Expected build, work, and UI server arguments.');

const load = (name) => require(path.join(buildRoot, name));
const { parseKeywordListCsv } = load('shared/keyword-list-csv.js');
const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');
const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
const { StateRepository } = load('main/storage/state-repository.js');

const SOURCE = 'google-keyword-planner';
const keywords = Array.from({ length: 189 }, (_, index) => `roofroom keyword ${String(index + 1).padStart(3, '0')}`);
keywords[0] = 'roofroom, keyword 001';
keywords[1] = 'quoted "keyword" 002';
const csv = `\uFEFFKeyword\r\n${keywords.map((keyword) => `"${keyword.replaceAll('"', '""')}"`).join('\r\n')}\r\n`;

assert.deepEqual(parseKeywordListCsv(new TextEncoder().encode(csv)), keywords);
for (const [label, value, message] of [
  ['empty file', '', /empty/u],
  ['wrong header', 'Query\none', /single "Keyword" header/u],
  ['multiple columns', 'Keyword,Other\none,two', /exactly one column/u],
  ['empty keyword', 'Keyword\n\n', /empty keyword/u],
  ['blank keyword row', 'Keyword\none\n\n', /empty keyword/u],
  ['duplicate keyword', 'Keyword\none\nONE', /duplicate keyword/u],
  ['unclosed quoted value', 'Keyword\n"one', /unclosed quoted value/u],
]) {
  assert.throws(() => parseKeywordListCsv(new TextEncoder().encode(value)), message, label);
}
assert.throws(() => parseKeywordListCsv(new Uint8Array([0xff, 0xfe])), /valid UTF-8/u);

const directories = Object.fromEntries(
  ['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads']
    .map((key) => [key, path.join(workRoot, key)]),
);
directories.app_data_root = workRoot;
directories.runs = path.join(directories.data, 'runs');
for (const directory of Object.values(directories)) fs.mkdirSync(directory, { recursive: true });
assert.equal(initializeDatabase(directories).status, 'READY');

let repository;
let controller;
let lastReview;
const workspace = (() => {
  repository = new StateRepository(getDatabasePath(directories));
  const next = repository.createWorkspace({ workspace_name: 'Keyword list fixture' });
  repository.createSavedCollectionPreset({
    workspace_id: next.workspace_id,
    preset_name: 'Unrelated GSC preset',
    reusable_configuration: {
      sources: {
        'google-search-console-query-page': {
          included: true,
          site_url: 'https://fixture.example/',
        },
      },
    },
  });
  repository.upsertSourceConnection({
    workspace_id: next.workspace_id,
    source_id: SOURCE,
    credential_ref: 'fixture-credential',
    safe_metadata: { customer_id: '123-456-7890' },
  });
  return next;
})();

const reopenRepository = () => {
  repository = new StateRepository(getDatabasePath(directories));
  controller = new DesktopMultiSourceController({
    repository,
    application_version: 'fixture',
    now: () => new Date('2026-09-18T09:30:00.000Z'),
    readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) },
  });
};
reopenRepository();

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) => new URL(route.request().url()).hostname === '127.0.0.1'
      ? route.continue()
      : route.abort());
    await page.exposeBinding('fixturePresets', () => controller.listPresets(workspace.workspace_id));
    await page.exposeBinding('fixtureCreatePreset', (_s, input) => controller.createPreset(input));
    await page.exposeBinding('fixtureUpdatePreset', (_s, input) => controller.updatePreset(input));
    await page.exposeBinding('fixtureDraft', (_s, input) => controller.createDraft(input));
    await page.exposeBinding('fixtureReview', async (_s, draft) => {
      lastReview = await controller.reviewDraft(draft);
      return lastReview;
    });
    await page.exposeBinding('fixtureFile', () => ({
      canceled: false,
      file_path: '/fixture/roofroom-keywords.csv',
      file_name: 'roofroom-keywords.csv',
      file_size_bytes: Buffer.byteLength(csv),
      file_type: 'CSV',
      keywords,
    }));
    await page.addInitScript((selectedWorkspace) => {
      const forbidden = async () => { throw Error('Provider execution is forbidden in this test.'); };
      const connection = {
        workspace_id: selectedWorkspace.workspace_id,
        source_id: 'google-keyword-planner',
        customer_id: '1234567890',
      };
      window.roofroom = {
        getApplicationInfo: async () => ({ version: 'fixture' }),
        getBootstrapStatus: async () => ({
          query_config: { status: 'READY', config: { groups: [] } },
          source_registry: { status: 'READY', sources: [] },
          database: { status: 'READY' },
        }),
        getDesktopWorkspaces: async () => ({
          workspaces: [selectedWorkspace],
          selected_workspace_id: selectedWorkspace.workspace_id,
          connections: [connection],
        }),
        getDesktopWorkspaceConnections: async () => [connection],
        getDesktopPresets: () => window.fixturePresets(),
        createDesktopPreset: (input) => window.fixtureCreatePreset(input),
        updateDesktopPreset: (input) => window.fixtureUpdatePreset(input),
        listDesktopRuns: async () => [],
        getGoogleProviderConfigurationStatus: async () => ({ oauth_application_status: 'CONFIGURED' }),
        createDesktopDraft: (input) => window.fixtureDraft(input),
        reviewDesktopDraft: (draft) => window.fixtureReview(draft),
        startDesktopDraft: forbidden,
        selectDesktopInputFile: () => window.fixtureFile(),
      };
    }, workspace);

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'TASKS', exact: true }).click();
    await page.getByRole('button', { name: /Keyword Planner — Historical Metrics/u }).click();
    await page.getByRole('button', { name: 'Upload Keywords CSV', exact: true }).click();
    await page.getByTestId('keyword-list-import-count').getByText('Imported 189 keywords').waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Keyword group 1 keywords' }).inputValue(), keywords.join('\n'));
    assert.equal(await page.getByRole('textbox', { name: 'Keyword group 1 ID' }).inputValue(), 'roofroom-keywords');
    assert.equal(await page.getByRole('textbox', { name: 'Keyword group 1 name' }).inputValue(), 'roofroom-keywords');

    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await page.getByText('Keyword groups saved: Keyword Planner Historical Metrics', { exact: true }).waitFor();
    let saved = controller.listPresets(workspace.workspace_id);
    assert.equal(saved.length, 2);
    let keywordPreset = saved.find((preset) => preset.preset_name === 'Keyword Planner Historical Metrics');
    assert.ok(keywordPreset);
    assert.deepEqual(keywordPreset.reusable_configuration.sources[SOURCE].groups, [{
      group_id: 'roofroom-keywords',
      group_name: 'roofroom-keywords',
      keywords,
    }]);
    const unrelatedPreset = saved.find((preset) => preset.preset_name === 'Unrelated GSC preset');
    assert.ok(unrelatedPreset);
    assert.deepEqual(unrelatedPreset.reusable_configuration.sources, {
      'google-search-console-query-page': {
        included: true,
        site_url: 'https://fixture.example/',
      },
    });
    assert.equal(repository.listRuns(workspace.workspace_id).length, 0, 'Saving a list must not create a Run.');

    repository.close();
    reopenRepository();
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'TASKS', exact: true }).click();
    await page.getByRole('button', { name: /Keyword Planner — Historical Metrics/u }).click();
    await page.getByRole('textbox', { name: 'Keyword group 1 keywords' }).waitFor();
    await page.waitForFunction((expected) => (
      document.querySelector('textarea[aria-label="Keyword group 1 keywords"]')?.value === expected
    ), keywords.join('\n'));
    assert.equal(await page.getByRole('textbox', { name: 'Keyword group 1 keywords' }).inputValue(), keywords.join('\n'));

    await page.getByRole('button', { name: 'Review Quick Run', exact: true }).click();
    await page.getByRole('heading', { name: 'Review Quick Run', exact: true }).waitFor();
    const reviewedGroups = lastReview.reviewed_draft.resolved_configuration.sources[SOURCE].groups;
    assert.equal(lastReview.can_start, true);
    assert.equal(lastReview.job_count, 1);
    assert.deepEqual(reviewedGroups, [{
      group_id: 'roofroom-keywords',
      group_name: 'roofroom-keywords',
      keywords,
      requested_date_start: '2025-09-01',
      requested_date_end: '2026-08-31',
      country_code: 'TR',
      language_code: 'tr',
      keyword_plan_network: 'GOOGLE_SEARCH',
      customer_id: '1234567890',
      task_id: 'keyword-planner-historical-metrics',
      source_id: SOURCE,
      source_mode: 'OFFICIAL_API',
    }]);
    await page.getByText('roofroom-keywords — roofroom-keywords', { exact: true }).waitFor();
    await page.getByText('Historical dates: 2025-09-01 → 2026-08-31', { exact: true }).waitFor();
    assert.equal(repository.listRuns(workspace.workspace_id).length, 0, 'Review must not execute the provider or create a Run.');

    await page.getByRole('button', { name: 'Back to Task', exact: true }).click();
    await page.getByRole('button', { name: 'Add keyword group', exact: true }).click();
    await page.getByRole('textbox', { name: 'Keyword group 2 ID' }).fill('manual-group');
    await page.getByRole('textbox', { name: 'Keyword group 2 name' }).fill('Manual group');
    await page.getByRole('textbox', { name: 'Keyword group 2 keywords' }).fill('manual one, manual two');
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await page.getByText('Keyword groups saved: Keyword Planner Historical Metrics', { exact: true }).waitFor();
    saved = controller.listPresets(workspace.workspace_id);
    assert.equal(saved.length, 2, 'Subsequent Save Changes must update the existing preset instead of creating duplicates.');
    keywordPreset = saved.find((preset) => preset.preset_name === 'Keyword Planner Historical Metrics');
    assert.ok(keywordPreset);
    assert.deepEqual(keywordPreset.reusable_configuration.sources[SOURCE].groups[1], {
      group_id: 'manual-group',
      group_name: 'Manual group',
      keywords: ['manual one', 'manual two'],
    });
    assert.deepEqual(errors, []);
    console.log('PASS KEYWORD-LIST-CSV: BOM/189-keyword parser; invalid CSV rejection; Workspace preset save/reopen; exact Review scope; manual group editing; no provider execution.');
  } finally {
    await browser.close();
    repository.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
