const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [buildRoot, workRoot] = process.argv.slice(2);
if (!buildRoot || !workRoot) throw new Error('Expected compiled build root and work root.');
fs.mkdirSync(workRoot, { recursive: true });

const load = (file) => require(path.join(buildRoot, file));
const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
const { StateRepository } = load('main/storage/state-repository.js');
const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');

// Fresh disposable database: no production data, no saved presets, no provider access. Readiness is injected.
const directories = {
  app_data_root: workRoot, config: path.join(workRoot, 'config'), data: path.join(workRoot, 'data'), runs: path.join(workRoot, 'data/runs'),
  database: path.join(workRoot, 'database'), browser_profiles: path.join(workRoot, 'browser-profiles'), logs: path.join(workRoot, 'logs'),
  public_downloads: path.join(workRoot, 'downloads'),
};
for (const dir of Object.values(directories)) fs.mkdirSync(dir, { recursive: true });
assert.equal(initializeDatabase(directories).status, 'READY');
const repository = new StateRepository(getDatabasePath(directories));

const pad = (n) => String(n).padStart(3, '0');
const blogQueries = Array.from({ length: 27 }, (_, i) => ({ job_key: `B06-SERP-${pad(i + 1)}`, query: `sorgu ${i + 1}`, query_id: `B06-SERP-${pad(i + 1)}` }));
const adsQueries = Array.from({ length: 12 }, (_, i) => ({ job_key: `ADS-SERP-${pad(i + 1)}`, query: `reklam sorgusu ${i + 1}`, query_id: `ADS-SERP-${pad(i + 1)}` }));
// Required Blog evidence the normalizer supports; available-but-optional features are preserved when returned.
const blogRequired = ['ORGANIC_TOP10', 'PAA', 'RELATED_SEARCHES', 'ANSWER_BOX', 'RAW_METADATA'];
const blogOptional = ['AI_OVERVIEW', 'VIDEO', 'IMAGE', 'SHOPPING', 'LOCAL', 'ORGANIC_DATES'];
const location = 'Istanbul, Istanbul, Turkey';

(async () => {
  const workspace = repository.createWorkspace({ workspace_name: 'SerpApi v2 offline review' });
  repository.upsertSourceConnection({ workspace_id: workspace.workspace_id, source_id: 'serpapi', credential_ref: 'serpapi:offline-test', safe_metadata: {} });
  const controller = new DesktopMultiSourceController({
    repository,
    source_order: ['serpapi'],
    readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) },
    application_version: 'offline-test',
  });

  const review = async (serpapi) => {
    const draft = await controller.createDraft({ workspace_id: workspace.workspace_id, origin: { kind: 'BLANK' } });
    return controller.reviewDraft({ ...draft, reusable_configuration: { sources: { serpapi } } });
  };

  // Legacy configuration keeps its accepted behavior: one desktop Job per query, READY.
  const legacy = await review({ included: true, task_id: 'serpapi-serp-snapshot', queries: [{ job_key: 'SERP-LEGACY-001', query: 'ficus' }] });
  assert.equal(legacy.job_count, 1);
  assert.equal(legacy.can_start, true);

  // Blog B06: required evidence is normalized and optional features are preserved when returned; 27 desktop Jobs, READY.
  const blog = await review({ included: true, task_id: 'serpapi-serp-snapshot', contract_version: 2, devices: ['desktop'], queries: blogQueries,
    requested_sections: blogRequired, optional_sections: blogOptional });
  assert.equal(blog.job_count, 27);
  assert.equal(blog.can_start, true);
  const blogContexts = blog.reviewed_draft.resolved_configuration.sources.serpapi.queries;
  assert.equal(blogContexts.length, 27);
  assert.ok(blogContexts.every((context) => context.device === 'desktop' && context.num === 10 && context.contract_version === 2));

  // Blog B06 with a required section that has no verified normalizer is refused by name, not reviewed as READY.
  await assert.rejects(review({ included: true, task_id: 'serpapi-serp-snapshot', contract_version: 2, devices: ['desktop'], queries: blogQueries,
    requested_sections: [...blogRequired, 'SHOPPING'] }),
  /SerpApi Review blocked: .*cannot be normalized by this contract: SHOPPING/u);

  // Ads: 12 queries × desktop and mobile with the explicit location: 24 Jobs, READY.
  const ads = await review({ included: true, task_id: 'serpapi-serp-snapshot', contract_version: 2, devices: ['desktop', 'mobile'], location, queries: adsQueries, requested_sections: ['ORGANIC_TOP10', 'PAA', 'RAW_METADATA'] });
  assert.equal(ads.job_count, 24);
  assert.equal(ads.can_start, true);
  const adsContexts = ads.reviewed_draft.resolved_configuration.sources.serpapi.queries;
  assert.equal(adsContexts.filter((c) => c.device === 'mobile').length, 12);
  assert.ok(adsContexts.every((c) => c.location === location));

  // Ads with sponsored results required, plus optional PAA and shopping: READY on both devices with the explicit location.
  const adsPaid = await review({ included: true, task_id: 'serpapi-serp-snapshot', contract_version: 2, devices: ['desktop', 'mobile'], location, queries: adsQueries,
    requested_sections: ['ORGANIC_TOP10', 'PAID_ADS', 'RAW_METADATA'], optional_sections: ['PAA', 'SHOPPING', 'OTHER_SERP_FEATURES'] });
  assert.equal(adsPaid.job_count, 24);
  assert.equal(adsPaid.can_start, true);
  // A required section without a verified normalizer blocks the Ads request by name.
  await assert.rejects(review({ included: true, task_id: 'serpapi-serp-snapshot', contract_version: 2, devices: ['desktop', 'mobile'], location, queries: adsQueries,
    requested_sections: ['ORGANIC_TOP10', 'PAID_ADS', 'LOCAL'] }), /LOCAL/u);

  // Mobile without an explicit device list is never defaulted to desktop.
  await assert.rejects(review({ included: true, task_id: 'serpapi-serp-snapshot', contract_version: 2, devices: [], queries: adsQueries, location,
    requested_sections: ['ORGANIC_TOP10'] }), /devices/u);

  repository.close();
  fs.writeFileSync(path.join(workRoot, 'serpapi-v2-review-summary.json'), JSON.stringify({
    legacy_jobs: legacy.job_count, blog_jobs: blog.job_count, blog_can_start: blog.can_start, ads_jobs: ads.job_count, ads_can_start: ads.can_start,
    refused: ['Blog ANSWER_BOX/AI_OVERVIEW/SHOPPING', 'Ads PAID_ADS', 'Ads without device list'],
  }, null, 2));
  console.log('PASS SERPAPI-V2-REVIEW-001: real controller Review plans Blog 27 desktop Jobs and Ads 24 desktop/mobile Jobs with explicit location; unsupported sections and missing devices are refused by name; legacy Review unchanged');
})().catch((error) => {
  repository.close();
  console.error(error);
  process.exitCode = 1;
});
