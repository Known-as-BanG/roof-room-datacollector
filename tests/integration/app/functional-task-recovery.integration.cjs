const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const [build, work] = process.argv.slice(2);
const load = file => require(path.join(build, file));
const { DESKTOP_TASK_CATALOG, findDesktopTask } = load('desktop-task-catalog.js');
const { SUPPORTED_DESKTOP_SOURCE_IDS } = load('shared/desktop-multisource.js');
const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');
const { createProductionCollectionRuntime } = load('main/app/production-collection-runtime.js');
const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
const { StateRepository } = load('main/storage/state-repository.js');
const { GROWTH_SEARCH_TERMS_TASKS, resolveGrowthSearchTermsConfiguration } = load('main/sources/google-ads/growth-search-terms-planning.js');

const distinct = [
  'google-trends-interest-over-time', 'gsc-finality-discovery', 'gsc-finalized-current-28-days',
  'gsc-query-current-previous-28-days', 'gsc-query-page-current-7-days', 'gsc-query-page-current-14-days',
  'gsc-query-page-current-30-days', 'gsc-query-page-current-28-days', 'gsc-current-90-days', 'gsc-long-16-months',
  'google-ads-search-terms-30-days', 'google-ads-search-terms-period', 'google-analytics-4', 'google-ads-search-reporting-30-days',
  'google-ads-search-reporting-7-days', 'google-ads-search-reporting-previous-30-days', 'google-ads-search-reporting-90-days',
  'google-ads-action-conversions', 'google-ads-configuration',
  'google-analytics-4-paid-funnel-v2',
  'google-ads-conversion-date-performance', 'keyword-planner-historical-metrics',
  'keyword-planner-manual-csv-import', 'ikas-products-import', 'bitkimark-sitemap', 'serpapi-serp-snapshot',
  'ads-optimization-pack', 'current-orders-csv-import',
];

test('catalog preserves distinct capabilities and consolidates only Search Terms display variants', () => {
  const ids = DESKTOP_TASK_CATALOG.map(task => task.task_id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(DESKTOP_TASK_CATALOG.map(task => task.task_name)).size, ids.length);
  assert.deepEqual([...ids].sort(), [...distinct].sort());
  const native = DESKTOP_TASK_CATALOG.filter(task => task.task_kind === 'COLLECTION');
  for (const task of native) assert.ok(SUPPORTED_DESKTOP_SOURCE_IDS.includes(task.source_id), task.task_id);
  for (const id of ['google-ads-search-terms', 'google-ads-search-terms-7-days', 'google-ads-search-terms-14-days']) {
    assert.equal(findDesktopTask(id).task_id, 'google-ads-search-terms-30-days');
    assert.ok(!ids.includes(id));
  }
  assert.equal(findDesktopTask('not-a-task'), undefined);
  assert.equal(findDesktopTask('google-ads-search-terms-30-days').date_policy, 'TODAY_MINUS_30_TO_YESTERDAY');
});

test('blank workspace readiness calls existing evaluators rather than filling configuration-required placeholders', async () => {
  const seen = [];
  const manual = new Set(['ikas-products', 'google-keyword-planner-csv', 'current-orders-csv']);
  const controller = new DesktopMultiSourceController({
    repository: { getWorkspace: id => ({ workspace_id: id, workspace_name: 'Synthetic' }) },
    application_version: 'synthetic',
    readiness: { getReadiness: async (workspaceId, sourceId) => {
      seen.push(sourceId);
      return { readiness_status: manual.has(sourceId) ? 'FILE_REQUIRED' : sourceId === 'serpapi' ? 'CONNECTION_REQUIRED' : 'READY' };
    } },
  });
  const draft = await controller.createDraft({ workspace_id: 'ws', origin: { kind: 'BLANK' } });
  assert.deepEqual(new Set(seen), new Set(SUPPORTED_DESKTOP_SOURCE_IDS.filter(id => id !== 'current-orders-csv')));
  assert.equal(draft.source_cards.find(card => card.source_id === 'google-trends').readiness_status, 'READY');
  assert.equal(draft.source_cards.filter(card => card.readiness_status === 'FILE_REQUIRED').length, manual.size);
  assert.equal(draft.source_cards.filter(card => card.readiness_status === 'CONFIGURATION_REQUIRED').length, 0);
});

test('native runtime retains source and dataset handlers including opaque orders CSV', (t) => {
  const root = path.join(work, 'runtime');
  const directories = Object.fromEntries(['config','data','database','browser_profiles','logs','public_downloads'].map(key => [key,path.join(root,key)]));
  directories.app_data_root = root; directories.runs = path.join(root,'data/runs');
  Object.values(directories).forEach(dir => fs.mkdirSync(dir,{recursive:true}));
  assert.equal(initializeDatabase(directories).status, 'READY');
  const repository = new StateRepository(getDatabasePath(directories)); t.after(() => repository.close());
  const runtime = createProductionCollectionRuntime({ repository, directories,
    credentialStore: { readCredential: async () => { throw Error('No credentials/providers permitted'); } },
    googleTrendsSource: { id:'google-trends', name:'synthetic', sourceMode:'GOOGLE_TRENDS_UI', datasetTypes:['INTEREST_OVER_TIME'] },
  });
  for (const sourceId of SUPPORTED_DESKTOP_SOURCE_IDS) {
    const source = runtime.source_registry.get(sourceId);
    assert.ok(source.datasetTypes.length, sourceId);
    assert.ok(runtime.validator_registry.get(sourceId), sourceId);
  }
  assert.deepEqual(runtime.source_registry.get('current-orders-csv').datasetTypes, ['ORDERS_CSV']);
  assert.ok(runtime.source_registry.get('google-ads-search-reporting').datasetTypes.includes('CAMPAIGN_PERFORMANCE'));
});

test('consolidation preserves separate saved 7-day and 30-day native Search Terms Jobs', () => {
  const metadata = [{ workspace_id:'ws', run_id:'r', job_id:'j', attempt_id:'a', artifact_id:'raw', validation_id:'v',
    source_id:'google-ads-customer-metadata', dataset_type:'CUSTOMER_METADATA', validation_status:'VALID',
    customer_id:'1234567890', time_zone:'Europe/Istanbul', acquired_at:'2026-10-26T10:00:00.000Z', sha256:'a'.repeat(64) }];
  const config = { included:true, customer_id:'1234567890', tasks:structuredClone(GROWTH_SEARCH_TERMS_TASKS) };
  const before = structuredClone(config);
  const resolved = resolveGrowthSearchTermsConfiguration(config, new Date('2026-10-26T12:00:00.000Z'), metadata);
  assert.deepEqual(config, before);
  assert.equal(resolved.jobs.length, 2);
  assert.deepEqual(resolved.jobs.map(job => job.window_task_id), ['google-ads-search-terms-7-days','google-ads-search-terms-30-days']);
  assert.notEqual(resolved.jobs[0].requested_date_start, resolved.jobs[1].requested_date_start);
  assert.equal(resolved.jobs[0].requested_date_end, resolved.jobs[1].requested_date_end);
});

test('both saved Finalize preset shapes retain native datasets and immutable Review/Start scopes', async () => {
  const fixtures = require('../../fixtures/recovery/finalize-presets.json');
  const site = fixtures[0].configuration.sources['google-search-console-query-page'].site_url;
  for (const fixture of fixtures) {
    const before = structuredClone(fixture.configuration);
    const records = [];
    const workspace = { workspace_id:'ws', workspace_name:'Synthetic Production' };
    const saved = { workspace_id:'ws', preset_id:'preset', preset_name:fixture.name, reusable_configuration:fixture.configuration };
    const metadata = [{ evidence_version:1, workspace_id:'ws', run_id:'metadata-run', job_id:'metadata-job', attempt_id:'metadata-attempt', artifact_id:'metadata-raw', validation_id:'metadata-validation',
      source_id:'google-ads-customer-metadata', dataset_type:'CUSTOMER_METADATA', source_mode:'OFFICIAL_API', validation_status:'VALID',
      customer_id:'1234567890', time_zone:'Europe/Istanbul', acquired_at:'2026-10-25T09:00:00.000Z', artifact_sha256:'a'.repeat(64), artifact_byte_size:100 }];
    const proof = { evidence_version:1, workspace_id:'ws', site_url:site, search_type:'web', country_filter:'TUR',
      run_id:'probe-run', job_id:'probe-job', artifact_id:'probe-artifact', attempt_id:'probe-attempt', validation_id:'probe-validation',
      artifact_sha256:'a'.repeat(64), artifact_byte_size:500, validation_status:'VALID',
      request_start_date:'2026-08-31', request_end_date:'2026-10-25', first_incomplete_date:'2026-10-23', response_received_at:'2026-10-25T09:00:00.000Z' };
    const repository = {
      getWorkspace: () => workspace, listSavedCollectionPresets: () => [saved], getSavedCollectionPreset: () => saved,
      listSourceConnections: () => ['google-ads-search-reporting','google-ads-search-terms','google-ads-configuration','google-ads-change-history','google-search-console-query-page','google-analytics-4','google-keyword-planner'].map(source_id => ({ source_id, workspace_id:'ws', credential_ref:'synthetic', safe_metadata:{ customer_id:'1234567890',site_url:site,property_id:'123456789' } })),
      getRun: () => null, listRuns: () => [], listJobs: () => [], getLastRunSettings: () => null,
      reserveRunFromJobPlans: input => { records.push(structuredClone(input)); return { run:{run_id:'synthetic-run',workspace_id:'ws',run_status:'PENDING'}, jobs:input.job_plans.map((plan,index)=>({...plan,job_id:`j${index}`,run_id:'synthetic-run',execution_status:'PENDING',validation_status:'NOT_RUN'})) }; },
    };
    const controller = new DesktopMultiSourceController({ repository, application_version:'synthetic', now:()=>new Date('2026-10-25T10:00:00.000Z'),
      readiness:{getReadiness:async()=>({readiness_status:'READY'})}, load_ads_customer_metadata:async()=>structuredClone(metadata),
      load_gsc_finality:async()=>[structuredClone(proof)], load_ga4_property_timezone:async()=> 'Europe/Istanbul',
      ikas_snapshots:{ verify:async(_ws,snapshot)=>structuredClone(snapshot), status:async()=>({status:'MISSING'}), listAccepted:async()=>[] },
    });
    const draft = await controller.createDraft({workspace_id:'ws',origin:{kind:'SAVED_PRESET',preset_id:'preset'}});
    const review = await controller.reviewDraft(draft);
    assert.equal(review.can_start,true, `${fixture.name}: ${review.blocking_sources.join(',')} / ${JSON.stringify({sources:review.planning_blocking_sources,reasons:review.planning_blocking_reasons,count:review.job_count})}`);
    assert.ok(review.reviewed_draft, fixture.name);
    await controller.startDraft(review.reviewed_draft);
    assert.equal(records.length,1);
    const plans=records[0].job_plans;
    const needed=Object.entries(before.sources).filter(([,config])=>config.included).map(([source])=>source);
    for (const source of needed) {
      if(source==='ikas-products') continue; // Saved accepted snapshot is reused without a new acquisition Job.
      assert.ok(plans.some(plan=>plan.source_id===source), `${fixture.name}: missing ${source}`);
    }
    if (fixture.name==='Bitkimark-Ads Finalize') {
      const terms=plans.filter(plan=>plan.source_id==='google-ads-search-terms');
      assert.equal(terms.length,2);
      assert.deepEqual(terms.map(plan=>plan.source_context.window_task_id),['google-ads-search-terms-7-days','google-ads-search-terms-30-days']);
      assert.ok(plans.some(plan=>plan.source_id==='google-ads-configuration'));
      assert.ok(plans.some(plan=>plan.source_id==='google-ads-change-history'));
    }
    assert.deepEqual(fixture.configuration,before,'Saved fixture must not be rewritten by Review/Start');
  }
});
