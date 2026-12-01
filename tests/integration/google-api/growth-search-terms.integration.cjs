const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const [build, work] = process.argv.slice(2);
const load = file => require(path.join(build, file));
const planningPath = path.join(build, 'main/sources/google-ads/growth-search-terms-planning.js');
const planning = fs.existsSync(planningPath) ? require(planningPath) : {};
const { createGoogleAdsGrowthRebuildPreset } = load('main/presets/google-ads-growth-rebuild-preset.js');
const { DesktopMultiSourceController } = load('main/app/desktop-multisource-controller.js');
const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
const { StateRepository } = load('main/storage/state-repository.js');
const { StorageManager } = load('main/storage/storage-manager.js');
const { ProductionDataPackageLoader } = load('main/export/production-data-package-loader.js');
const { createProductionCollectionRuntime } = load('main/app/production-collection-runtime.js');
const { createGoogleAdsCustomerMetadataJobPlan } = load('main/sources/google-ads/customer-metadata.js');
const SOURCE = 'google-ads-search-terms'; const CUSTOMER = '1234567890';
const TASKS = [
  { task_id: 'google-ads-search-terms-7-days', date_policy: 'TODAY_MINUS_7_TO_YESTERDAY' },
  { task_id: 'google-ads-search-terms-30-days', date_policy: 'TODAY_MINUS_30_TO_YESTERDAY' },
];
const config = () => ({ included: true, customer_id: CUSTOMER, tasks: structuredClone(TASKS) });
const credentials = { readCredential: async () => JSON.stringify({client_id:'synthetic',refresh_token:'synthetic'}) };
const ADS_PLANNED_SOURCES = ['google-ads-search-reporting','google-ads-configuration','google-ads-change-history'];
const growthDraft = f => {
  const sources=createGoogleAdsGrowthRebuildPreset().sources;
  return {...f.draft(),reusable_configuration:{sources:Object.fromEntries([SOURCE,...ADS_PLANNED_SOURCES]
    .map(id=>[id,{...sources[id],customer_id:CUSTOMER}]))}};
};

const fixture = async t => {
  fs.mkdirSync(work, {recursive:true}); const root=fs.mkdtempSync(path.join(work,'growth-'));
  const directories=Object.fromEntries(['config','data','database','browser_profiles','logs','public_downloads'].map(k=>[k,path.join(root,k)]));
  directories.app_data_root=root; directories.runs=path.join(root,'data/runs');
  Object.values(directories).forEach(dir=>fs.mkdirSync(dir,{recursive:true}));
  assert.equal(initializeDatabase(directories).status,'READY');
  const repository=new StateRepository(getDatabasePath(directories));t.after(()=>repository.close());
  const workspace=repository.createWorkspace({workspace_name:'Synthetic Growth'});
  repository.upsertSourceConnection({workspace_id:workspace.workspace_id,source_id:SOURCE,credential_ref:'synthetic',safe_metadata:{customer_id:CUSTOMER}});
  const storage=new StorageManager(directories); const loader=new ProductionDataPackageLoader(repository,storage);
  const acquire = async (zone='Europe/Istanbul',id=CUSTOMER) => {
    const previous=globalThis.fetch;
    globalThis.fetch=async (url,options)=>{
      if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'synthetic',expires_in:3600});
      assert.equal(url,`https://googleads.googleapis.com/v25/customers/${id}/googleAds:searchStream`);
      assert.deepEqual(JSON.parse(options.body),{query:'SELECT customer.id, customer.time_zone FROM customer'});
      return Response.json([{results:[{customer:{id,timeZone:zone,resourceName:`customers/${id}`}}]}]);
    };
    try {
      repository.upsertSourceConnection({workspace_id:workspace.workspace_id,source_id:SOURCE,credential_ref:'synthetic',safe_metadata:{customer_id:id}});
      const plan=createGoogleAdsCustomerMetadataJobPlan(id);
      const reserved=repository.createRunFromJobPlans({workspace_id:workspace.workspace_id,application_version:'synthetic',configuration_snapshot:{},job_plans:[plan]});
      const runtime=createProductionCollectionRuntime({repository,directories,credentialStore:credentials,googleTrendsSource:{id:'google-trends'}});
      await runtime.orchestrator.runUntilBlocked(reserved.run.run_id);
      const job=repository.listJobs(reserved.run.run_id)[0];assert.equal(job.validation_status,'VALID');
      return {run:reserved.run,job,artifact:repository.getArtifact(job.accepted_artifact_id)};
    } finally { globalThis.fetch=previous; }
  };
  let clock=new Date('2026-10-23T21:30:00.000Z');
  const controller=(overrides={})=>new DesktopMultiSourceController({repository,readiness:{getReadiness:async()=>({readiness_status:'READY'})},
    application_version:'synthetic',source_order:[SOURCE,'google-ads-configuration'],now:()=>clock,
    load_ads_customer_metadata:(workspace_id,customer_id)=>planning.readGrowthSearchTermsMetadata({workspace_id,customer_id},{repository,loader}),...overrides});
  const draft=(multi=false)=>({workspace_id:workspace.workspace_id,origin:{kind:'BLANK'},source_cards:[],reusable_configuration:{sources:{
    [SOURCE]:config(),...(multi?{'google-ads-configuration':{included:true,customer_id:CUSTOMER,datasets:['CAMPAIGN_SETTINGS']}}:{})}}});
  return {root,directories,repository,workspace,storage,loader,acquire,controller,draft,setClock:value=>{clock=new Date(value);}};
};

test('factory requests exactly two approved windows without choosing an advertiser or changing a saved preset',()=>{
  const source=createGoogleAdsGrowthRebuildPreset().sources[SOURCE];
  assert.deepEqual(source,{included:true,customer_id:null,tasks:TASKS});
});

test('Growth Review freezes provider-calendar ranges, complete proof and independent stable Job identities',async t=>{
  const f=await fixture(t);const metadata=await f.acquire(); const draft=f.draft(true);const original=structuredClone(draft);
  const controller=f.controller();const review=await controller.reviewDraft(draft);
  assert.equal(review.can_start,true);assert.equal(review.job_count,3);assert.deepEqual(draft,original);
  const resolved=review.reviewed_draft.resolved_configuration.sources[SOURCE];
  assert.equal(resolved.time_zone,'Europe/Istanbul');assert.equal(resolved.reference_date,'2026-10-24');
  assert.equal(resolved.metadata_evidence[0].artifact_id,metadata.artifact.artifact_id);
  assert.equal(resolved.metadata_evidence[0].artifact_sha256,metadata.artifact.sha256);
  assert.equal(resolved.metadata_evidence[0].validation_id,f.repository.listAttempts(metadata.job.job_id)[0].validation_id);
  assert.deepEqual(resolved.jobs.map(j=>[j.requested_date_start,j.requested_date_end]),[
    ['2026-10-17','2026-10-23'],['2026-09-24','2026-10-23']]);
  for(const job of resolved.jobs){assert.equal(job.customer_id,CUSTOMER);assert.deepEqual(job.metadata_evidence,resolved.metadata_evidence);}
  const preset=f.repository.createSavedCollectionPreset({workspace_id:f.workspace.workspace_id,preset_name:'Existing Growth',reusable_configuration:{sources:{[SOURCE]:{included:true,task_id:'google-ads-search-terms-30-days',date_policy:'TODAY_MINUS_30_TO_YESTERDAY',customer_id:CUSTOMER}}}});
  f.setClock('2026-10-25T18:00:00Z');
  const started=await controller.startDraft(review.reviewed_draft);
  const jobs=started.jobs.filter(j=>j.source_id===SOURCE);
  assert.deepEqual(jobs.map(j=>j.job_key),['google-ads-search-terms-7-days','google-ads-search-terms-30-days']);
  assert.equal(new Set(jobs.map(j=>j.job_id)).size,2);
  assert.deepEqual(jobs.map(j=>j.source_context),resolved.jobs);
  assert.deepEqual(started.run.configuration_snapshot.sources[SOURCE],resolved);
  assert.deepEqual(f.repository.getSavedCollectionPreset(f.workspace.workspace_id,preset.preset_id),preset);
});

test('provider-calendar resolution covers midnight, leap-month and DST boundaries regardless of host timezone',async t=>{
  const f=await fixture(t); await f.acquire('America/Los_Angeles');
  const proof=await planning.readGrowthSearchTermsMetadata({workspace_id:f.workspace.workspace_id,customer_id:CUSTOMER},{repository:f.repository,loader:f.loader});
  for(const [instant,date,start7,start30,end] of [
    ['2026-03-01T07:30:00Z','2026-02-28','2026-02-21','2026-01-29','2026-02-27'],
    ['2024-03-01T08:30:00Z','2024-03-01','2024-02-23','2024-01-31','2024-02-29'],
    ['2026-03-09T06:30:00Z','2026-03-08','2026-03-01','2026-02-06','2026-03-07'],
    ['2026-11-02T07:30:00Z','2026-11-01','2026-10-25','2026-10-02','2026-10-31'],
  ]){
    const result=planning.resolveGrowthSearchTermsConfiguration(config(),new Date(instant),proof);
    assert.equal(result.reference_date,date);assert.deepEqual(result.jobs.map(j=>[j.requested_date_start,j.requested_date_end]),[[start7,end],[start30,end]]);
  }
});

test('Review blocks missing proof, explicit account omissions/mismatch and malformed window requests',async t=>{
  const f=await fixture(t); const controller=f.controller();
  let review=await controller.reviewDraft(f.draft());assert.equal(review.can_start,false);
  assert.match(review.planning_blocking_reasons.join(' '),/metadata|evidence/i);
  await f.acquire();
  for(const change of [{customer_id:null},{customer_id:'999'},{tasks:[TASKS[0]]},{tasks:[TASKS[0],TASKS[0]]},
    {tasks:[TASKS[1],TASKS[0]]},{date_policy:'TODAY_MINUS_30_TO_YESTERDAY'},{jobs:[{customer_id:'999'}]}]){
    const draft=f.draft();Object.assign(draft.reusable_configuration.sources[SOURCE],change);
    review=await controller.reviewDraft(draft);assert.equal(review.can_start,false);assert.equal(review.reviewed_draft,null);
    assert(review.planning_blocking_reasons.length>0);
  }
  assert.equal((await f.controller({load_ads_customer_metadata:undefined}).reviewDraft(f.draft())).can_start,false);
});

test('metadata resolution rejects raw tamper and invalid validation/Attempt/Workspace identity',async t=>{
  const f=await fixture(t);const metadata=await f.acquire();
  const proxy=change=>new Proxy(f.repository,{get(target,key){if(key in change)return change[key];const value=target[key];return typeof value==='function'?value.bind(target):value;}});
  const attempt=f.repository.listAttempts(metadata.job.job_id)[0];const validation=f.repository.getValidationSummary(attempt.validation_id);
  for(const repository of [proxy({getValidationSummary:()=>({...validation,validation_status:'INVALID_SCHEMA'})}),
    proxy({listAttempts:()=>[{...attempt,candidate_artifact_id:'foreign'}]}),
    proxy({getRun:()=>({...metadata.run,workspace_id:'foreign'})})]){
    await assert.rejects(planning.readGrowthSearchTermsMetadata({workspace_id:f.workspace.workspace_id,customer_id:CUSTOMER},{repository,loader:f.loader}));
  }
  fs.appendFileSync(f.storage.resolveRunRelativePath(metadata.run.run_id,metadata.artifact.relative_path),' ');
  const review=await f.controller().reviewDraft(f.draft());assert.equal(review.can_start,false);assert.match(review.planning_blocking_reasons.join(' '),/metadata/i);
});

test('conflicting accepted observations never select the newest record',async t=>{
  const f=await fixture(t);await f.acquire();await f.acquire('UTC');
  const review=await f.controller().reviewDraft(f.draft());assert.equal(review.can_start,false);
  assert.match(review.planning_blocking_reasons.join(' '),/conflict/i);
});

test('metadata membership drift during reading blocks rather than omitting a new conflicting observation',async t=>{
  const f=await fixture(t);await f.acquire();let changed=false;
  const loader={readAcceptedJobArtifact:async(...args)=>{
    if(!changed){changed=true;await f.acquire('UTC');}
    return f.loader.readAcceptedJobArtifact(...args);
  }};
  await assert.rejects(planning.readGrowthSearchTermsMetadata({workspace_id:f.workspace.workspace_id,customer_id:CUSTOMER},
    {repository:f.repository,loader}),/changed|conflict/i);
});

test('Start rejects changed evidence, modified ranges/proof, changed account and removed dual-window scope before reservation',async t=>{
  const f=await fixture(t);await f.acquire(); const controller=f.controller(); const review=await controller.reviewDraft(f.draft());
  assert.equal(review.can_start,true);const count=f.repository.listRuns(f.workspace.workspace_id).length;
  for(const mutate of [
    r=>{r.resolved_configuration.sources[SOURCE].jobs[0].requested_date_start='2026-10-16';},
    r=>{r.resolved_configuration.sources[SOURCE].metadata_evidence[0].artifact_sha256='bad';},
    r=>{r.reusable_configuration.sources[SOURCE].customer_id='999';},
    r=>{delete r.resolved_configuration.sources[SOURCE].tasks;},
    r=>{r.resolved_at='not-a-date';},
  ]){
    const tampered=structuredClone(review.reviewed_draft);mutate(tampered);
    await assert.rejects(controller.startDraft(tampered),/metadata|Growth|account|scope|date/i);
    assert.equal(f.repository.listRuns(f.workspace.workspace_id).length,count);
  }
  f.repository.upsertSourceConnection({workspace_id:f.workspace.workspace_id,source_id:SOURCE,credential_ref:'synthetic',safe_metadata:{customer_id:'999'}});
  await assert.rejects(controller.startDraft(review.reviewed_draft),/account|changed/i);
  f.repository.upsertSourceConnection({workspace_id:f.workspace.workspace_id,source_id:SOURCE,credential_ref:'synthetic',safe_metadata:{customer_id:CUSTOMER}});
  await f.acquire('UTC');await assert.rejects(controller.startDraft(review.reviewed_draft),/conflict|metadata/i);
});

for (const failSecond of [false, true]) test(`both Jobs reuse existing collectors with independent evidence (${failSecond ? 'one provider failure' : 'both accepted'})`,async t=>{
  const f=await fixture(t);await f.acquire();const controller=f.controller();
  const review=await controller.reviewDraft(f.draft());assert.equal(review.can_start,true);
  const started=await controller.startDraft(review.reviewed_draft);
  const previous=globalThis.fetch;let requests=0;
  globalThis.fetch=async(url,options)=>{
    if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'synthetic'});
    assert.equal(url,`https://googleads.googleapis.com/v25/customers/${CUSTOMER}/googleAds:searchStream`);requests++;
    const query=JSON.parse(options.body).query;
    const second=query.includes("'2026-09-24'");
    if(second && failSecond)return Response.json({error:{}},{status:503});
    assert(query.includes(second ? "BETWEEN '2026-09-24' AND '2026-10-23'" : "BETWEEN '2026-10-17' AND '2026-10-23'"));
    return Response.json([{results:[{customer:{id:CUSTOMER,timeZone:'Europe/Istanbul'},searchTermView:{searchTerm:'synthetic',status:'NONE'},
      campaign:{id:'1',name:'Synthetic Campaign',advertisingChannelType:'SEARCH'},adGroup:{id:'2',name:'Synthetic Group'},
      segments:{date:'2026-10-23',searchTermMatchType:'EXACT'},metrics:{clicks:'1'}}]}]);
  };
  try{
    const runtime=createProductionCollectionRuntime({repository:f.repository,directories:f.directories,credentialStore:credentials,googleTrendsSource:{id:'google-trends'}});
    await runtime.orchestrator.runUntilBlocked(started.run.run_id);
  }finally{globalThis.fetch=previous;}
  const jobs=f.repository.listJobs(started.run.run_id);assert.equal(requests,2);
  assert.equal(jobs[0].validation_status,'VALID');assert.equal(jobs[0].execution_status,'COMPLETED');assert(jobs[0].accepted_artifact_id);
  assert.equal(jobs[1].execution_status,failSecond ? 'FAILED' : 'COMPLETED');
  if (failSecond) assert.equal(jobs[1].accepted_artifact_id,null);
  else {
    assert.equal(jobs[1].validation_status,'VALID');assert(jobs[1].accepted_artifact_id);
    assert.notEqual(f.repository.getArtifact(jobs[0].accepted_artifact_id).relative_path,f.repository.getArtifact(jobs[1].accepted_artifact_id).relative_path);
    for(const job of jobs)await f.loader.readAcceptedJobArtifact(started.run.run_id,job.job_id);
  }
  assert.notEqual(f.repository.listAttempts(jobs[0].job_id)[0].attempt_id,f.repository.listAttempts(jobs[1].job_id)[0].attempt_id);
});

test('Growth account binding accepts only exact numeric and 3-3-4 IDs without extracting arbitrary digits',()=>{
  assert.equal(typeof planning.resolveGrowthAdsCustomerId,'function');
  for(const selected of ['1357924680','717-703-6003'])for(const connected of ['1357924680','717-703-6003']){
    assert.equal(planning.resolveGrowthAdsCustomerId(selected,connected),'1357924680');
  }
  for(const invalid of ['',null,undefined,1357924680,'717703600','13579246800','717--703-6003','717-7036003',
    'customers/1357924680','account1357924680','+1357924680','717 703 6003',' 1357924680','1357924680\n','７１７７０３６００３']){
    assert.throws(()=>planning.resolveGrowthAdsCustomerId('1357924680',invalid));
    if(invalid!==null && invalid!==undefined)assert.throws(()=>planning.resolveGrowthAdsCustomerId(invalid,'1357924680'));
  }
  assert.throws(()=>planning.resolveGrowthAdsCustomerId('717-703-6003','9999999999'),/account|match/i);
});

test('Growth hydration canonicalizes all affected planners and preserves saved configuration, metadata and frozen Start',async t=>{
  const f=await fixture(t);const metadata=await f.acquire();
  const originalConfig=createGoogleAdsGrowthRebuildPreset();
  const preset=f.repository.createSavedCollectionPreset({workspace_id:f.workspace.workspace_id,preset_name:'Unchanged saved Growth',reusable_configuration:originalConfig});
  const controller=f.controller({source_order:[SOURCE,...ADS_PLANNED_SOURCES]});let review;
  for(const connected of [CUSTOMER,'123-456-7890'])for(const selected of [CUSTOMER,'123-456-7890',null]){
    f.repository.upsertSourceConnection({workspace_id:f.workspace.workspace_id,source_id:SOURCE,credential_ref:'synthetic',safe_metadata:{customer_id:connected}});
    const draft=growthDraft(f);for(const id of ADS_PLANNED_SOURCES)draft.reusable_configuration.sources[id].customer_id=selected;
    const before=structuredClone(draft);review=await controller.reviewDraft(draft);
    assert.equal(review.can_start,true);assert.equal(review.job_count,23);assert.deepEqual(draft,before);
    for(const id of ADS_PLANNED_SOURCES)assert.equal(review.reviewed_draft.resolved_configuration.sources[id].customer_id,CUSTOMER);
    assert.equal(review.reviewed_draft.resolved_configuration.sources[SOURCE].metadata_evidence[0].artifact_id,metadata.artifact.artifact_id);
  }
  f.setClock('2026-10-24T18:00:00Z');
  f.repository.upsertSourceConnection({workspace_id:f.workspace.workspace_id,source_id:SOURCE,credential_ref:'synthetic',safe_metadata:{customer_id:CUSTOMER}});
  const frozen=structuredClone(review.reviewed_draft);const started=await controller.startDraft(review.reviewed_draft);
  assert.equal(started.jobs.length,23);for(const job of started.jobs)assert.equal(job.source_context.customer_id,CUSTOMER);
  assert.deepEqual(review.reviewed_draft,frozen);assert.deepEqual(started.run.configuration_snapshot.sources,frozen.resolved_configuration.sources);
  assert.deepEqual(f.repository.getSavedCollectionPreset(f.workspace.workspace_id,preset.preset_id),preset);
});

test('Growth hydration blocks malformed or mismatched selected and connected IDs instead of overwriting them',async t=>{
  const f=await fixture(t);await f.acquire();const controller=f.controller({source_order:[SOURCE,...ADS_PLANNED_SOURCES]});
  for(const invalid of ['9999999999','customers/1234567890','123--456-7890','123456789','1234567890 ',1234567890,'']){
    const draft=growthDraft(f);for(const id of ADS_PLANNED_SOURCES)draft.reusable_configuration.sources[id].customer_id=invalid;
    const review=await controller.reviewDraft(draft);assert.equal(review.can_start,false);
    for(const id of ADS_PLANNED_SOURCES)assert(review.planning_blocking_sources.includes(id),id);
    assert.equal(review.reviewed_draft,null);
  }
  for(const invalid of ['123--456-7890','customers/1234567890','1234567890 ',1234567890]){
    f.repository.upsertSourceConnection({workspace_id:f.workspace.workspace_id,source_id:SOURCE,credential_ref:'synthetic',safe_metadata:{customer_id:invalid}});
    const review=await controller.reviewDraft(growthDraft(f));assert.equal(review.can_start,false);
    for(const id of ADS_PLANNED_SOURCES)assert(review.planning_blocking_sources.includes(id),id);
  }
});

test('Start rejects affected source identity tampering and account drift during readiness before reservation',async t=>{
  const f=await fixture(t);await f.acquire();let drift=false;
  const controller=f.controller({source_order:[...ADS_PLANNED_SOURCES],readiness:{getReadiness:async()=>{
    if(drift)f.repository.upsertSourceConnection({workspace_id:f.workspace.workspace_id,source_id:SOURCE,credential_ref:'synthetic',safe_metadata:{customer_id:'9999999999'}});
    return {readiness_status:'READY'};
  }}});
  const draft=growthDraft(f);delete draft.reusable_configuration.sources[SOURCE];
  const review=await controller.reviewDraft(draft);assert.equal(review.can_start,true);
  const count=f.repository.listRuns(f.workspace.workspace_id).length;
  for(const id of ADS_PLANNED_SOURCES)for(const side of ['resolved_configuration','reusable_configuration']){
    const tampered=structuredClone(review.reviewed_draft);tampered[side].sources[id].customer_id='9999999999';
    await assert.rejects(controller.startDraft(tampered),/account|customer|identity|match/i);
    assert.equal(f.repository.listRuns(f.workspace.workspace_id).length,count);
  }
  drift=true;await assert.rejects(controller.startDraft(review.reviewed_draft),/account|customer|identity|match/i);
  assert.equal(f.repository.listRuns(f.workspace.workspace_id).length,count);
});

test('strict Growth account validation runs after asynchronous accepted metadata readback',async t=>{
  const f=await fixture(t);await f.acquire();let drift=false;
  const controller=f.controller({source_order:[SOURCE,...ADS_PLANNED_SOURCES],load_ads_customer_metadata:async(workspace_id,customer_id)=>{
    const proof=await planning.readGrowthSearchTermsMetadata({workspace_id,customer_id},{repository:f.repository,loader:f.loader});
    if(drift)f.repository.upsertSourceConnection({workspace_id,source_id:SOURCE,credential_ref:'synthetic',safe_metadata:{customer_id:'123--456-7890'}});
    return proof;
  }});
  const review=await controller.reviewDraft(growthDraft(f));assert.equal(review.can_start,true);
  const count=f.repository.listRuns(f.workspace.workspace_id).length;drift=true;
  await assert.rejects(controller.startDraft(review.reviewed_draft),/account|customer|format/i);
  assert.equal(f.repository.listRuns(f.workspace.workspace_id).length,count);
});

// Change History uses the same real ACCEPTED metadata fixture; other Ads scopes stay independent.
const HISTORY = 'google-ads-change-history';
const historyDraft = (f, change={}) => ({...f.draft(),reusable_configuration:{sources:{[HISTORY]:{
  included:true,customer_id:CUSTOMER,dataset_type:'CHANGE_HISTORY',date_policy:'TODAY_MINUS_30_TO_YESTERDAY',...change,
}}}});

test('Change History freezes account-calendar dates and verified proof instead of the host date',async t=>{
  const f=await fixture(t);const metadata=await f.acquire();const controller=f.controller({source_order:[HISTORY]});
  const draft=historyDraft(f);const before=structuredClone(draft);const review=await controller.reviewDraft(draft);
  assert.equal(review.can_start,true);assert.deepEqual(draft,before);assert.equal(review.job_count,1);
  const scope=review.reviewed_draft.resolved_configuration.sources[HISTORY];
  assert.equal(scope.time_zone,'Europe/Istanbul');assert.equal(scope.reference_date,'2026-10-24');
  assert.equal(scope.requested_date_start,'2026-09-25');assert.equal(scope.requested_date_end,'2026-10-23');
  assert.equal(scope.date_policy,'EXPLICIT');
  assert.equal(scope.metadata_evidence[0].artifact_id,metadata.artifact.artifact_id);
  f.setClock('2026-10-24T20:59:59Z');const started=await controller.startDraft(review.reviewed_draft);
  assert.equal(started.jobs[0].source_context.time_zone,'Europe/Istanbul');
  assert.deepEqual(started.jobs[0].source_context.metadata_evidence,scope.metadata_evidence);
  assert.equal(started.jobs[0].source_context.requested_date_start,'2026-09-25');
  assert.deepEqual(started.run.configuration_snapshot.sources[HISTORY],scope);
});

test('Change History requires ACCEPTED same-account metadata and blocks conflicting or corrupt proof',async t=>{
  const f=await fixture(t);const controller=f.controller({source_order:[HISTORY]});
  const check=async()=>{const r=await controller.reviewDraft(historyDraft(f));assert.equal(r.can_start,false);assert.equal(r.reviewed_draft,null);assert.match(r.planning_blocking_reasons.join(' '),/metadata|timezone|evidence/i);};
  await check();const metadata=await f.acquire();
  assert.equal((await f.controller({source_order:[HISTORY],load_ads_customer_metadata:undefined}).reviewDraft(historyDraft(f))).can_start,false);
  fs.appendFileSync(f.storage.resolveRunRelativePath(metadata.run.run_id,metadata.artifact.relative_path),' ');await check();
  const g=await fixture(t);await g.acquire();await g.acquire('UTC');
  assert.equal((await g.controller({source_order:[HISTORY]}).reviewDraft(historyDraft(g))).can_start,false);
});

test('Change History rejects invalid, future, overlong and expired periods at Review',async t=>{
  const f=await fixture(t);await f.acquire();const controller=f.controller({source_order:[HISTORY]});
  for(const change of [
    {date_policy:undefined,requested_date_start:'2026-09-23',requested_date_end:'2026-10-23'},
    {date_policy:undefined,requested_date_start:'2026-09-23',requested_date_end:'2026-09-24'},
    {date_policy:undefined,requested_date_start:'2026-09-24',requested_date_end:'2026-10-23'},
    {date_policy:undefined,requested_date_start:'2026-10-24',requested_date_end:'2026-10-25'},
    {date_policy:undefined,requested_date_start:'2026-10-24',requested_date_end:'2026-10-23'},
    {date_policy:undefined,requested_date_start:'2026-02-30',requested_date_end:'2026-10-23'},
    {time_zone:'UTC'},{metadata_evidence:[]},{jobs:[]},
    {requested_date_start:'2026-10-01',requested_date_end:'2026-10-23'},
  ]){const r=await controller.reviewDraft(historyDraft(f,change));assert.equal(r.can_start,false);assert.equal(r.reviewed_draft,null);}
});

test('Change History blocks expired frozen dates at Start without reservation or shifting the window',async t=>{
  const f=await fixture(t);await f.acquire();const controller=f.controller({source_order:[HISTORY]});
  const review=await controller.reviewDraft(historyDraft(f));assert.equal(review.can_start,true);
  const frozen=structuredClone(review.reviewed_draft);const count=f.repository.listRuns(f.workspace.workspace_id).length;
  f.setClock('2026-10-24T21:00:00Z');
  await assert.rejects(controller.startDraft(review.reviewed_draft),/Review again|30.day|expired/i);
  assert.equal(f.repository.listRuns(f.workspace.workspace_id).length,count);assert.deepEqual(review.reviewed_draft,frozen);
});

test('Change History keeps eligible custom dates through next-day Start and rejects tampering',async t=>{
  const f=await fixture(t);await f.acquire();const controller=f.controller({source_order:[HISTORY]});
  const review=await controller.reviewDraft(historyDraft(f,{date_policy:undefined,requested_date_start:'2026-10-01',requested_date_end:'2026-10-23'}));
  assert.equal(review.can_start,true);const count=f.repository.listRuns(f.workspace.workspace_id).length;
  for(const mutate of [
    r=>{r.resolved_configuration.sources[HISTORY].requested_date_end='2026-10-22';},
    r=>{r.resolved_configuration.sources[HISTORY].time_zone='UTC';},
    r=>{r.resolved_configuration.sources[HISTORY].metadata_evidence[0].artifact_sha256='bad';},
    r=>{r.resolved_configuration.sources[HISTORY].jobs[0].requested_date_start='2026-10-02';},
    r=>{r.reusable_configuration.sources[HISTORY].customer_id='9999999999';},
  ]){const tampered=structuredClone(review.reviewed_draft);mutate(tampered);await assert.rejects(controller.startDraft(tampered));assert.equal(f.repository.listRuns(f.workspace.workspace_id).length,count);}
  f.setClock('2026-10-25T12:00:00Z');const started=await controller.startDraft(review.reviewed_draft);
  assert.equal(started.jobs[0].source_context.requested_date_start,'2026-10-01');assert.equal(started.jobs[0].source_context.requested_date_end,'2026-10-23');
});

test('Change History rechecks metadata and the Start clock after asynchronous proof reading',async t=>{
  const f=await fixture(t);await f.acquire();let expire=false;
  const controller=f.controller({source_order:[HISTORY],load_ads_customer_metadata:async(w,c)=>{
    const evidence=await planning.readGrowthSearchTermsMetadata({workspace_id:w,customer_id:c},{repository:f.repository,loader:f.loader});
    if(expire)f.setClock('2026-10-24T21:00:00Z');return evidence;
  }});
  const review=await controller.reviewDraft(historyDraft(f));assert.equal(review.can_start,true);const count=f.repository.listRuns(f.workspace.workspace_id).length;
  expire=true;await assert.rejects(controller.startDraft(review.reviewed_draft));assert.equal(f.repository.listRuns(f.workspace.workspace_id).length,count);
  expire=false;f.setClock('2026-10-24T12:00:00Z');await f.acquire('UTC');
  await assert.rejects(controller.startDraft(review.reviewed_draft));assert.equal(f.repository.listRuns(f.workspace.workspace_id).length,count+1);
});

const REPORTING = 'google-ads-search-reporting';
const W30_TASK = 'google-ads-search-reporting-30-days';
const SIX = ['CAMPAIGN_PERFORMANCE','AD_GROUP_PERFORMANCE','KEYWORD_PERFORMANCE','SEARCH_TERMS','AD_PERFORMANCE','RSA_ASSET_PERFORMANCE'];
const reportingFixture = async t => {
  const f = await fixture(t);
  f.repository.upsertSourceConnection({workspace_id:f.workspace.workspace_id,source_id:REPORTING,
    credential_ref:'synthetic',safe_metadata:{customer_id:'123-456-7890'}});
  const controller = overrides => f.controller({source_order:[REPORTING,'google-ads-configuration'],...overrides});
  const draft = () => ({...f.draft(),reusable_configuration:{sources:{[REPORTING]:{included:true,task_id:W30_TASK}}}});
  return {...f,controller,draft};
};

test('six-report W30 task Review resolves accepted advertiser dates and v2 native queries without persistence writes', async t => {
  const f=await reportingFixture(t);await f.acquire();
  const preset=f.repository.createSavedCollectionPreset({workspace_id:f.workspace.workspace_id,preset_name:'Existing Growth',reusable_configuration:createGoogleAdsGrowthRebuildPreset()});
  const readOnlyRepository=new Proxy(f.repository,{get(target,key){
    if (/^(create|upsert|reserve|update|save|delete|persist|record|set)/u.test(String(key))) return ()=>{throw Error(`Unexpected Review write: ${String(key)}`);};
    const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
  }});
  const draft=f.draft();const original=structuredClone(draft);
  const review=await f.controller({repository:readOnlyRepository}).reviewDraft(draft);
  assert.equal(review.can_start,true);assert.equal(review.job_count,6);
  assert.deepEqual(review.included_sources,[REPORTING]);assert.deepEqual(draft,original);
  const frozen=review.reviewed_draft;const scope=frozen.resolved_configuration.sources[REPORTING];
  assert.equal(frozen.task_id,W30_TASK);assert.equal(frozen.reference_date,'2026-10-24');
  assert.equal(scope.time_zone,'Europe/Istanbul');assert.equal(scope.customer_id,CUSTOMER);assert.equal(scope.dataset_schema_version,2);
  assert.deepEqual(scope.datasets,SIX);assert.equal(scope.metadata_evidence.length,1);
  assert.deepEqual(scope.jobs.map(j=>j.dataset_type),SIX);
  for(const job of scope.jobs){assert.equal(job.customer_id,CUSTOMER);assert.equal(job.requested_date_start,'2026-09-24');assert.equal(job.requested_date_end,'2026-10-23');assert.equal(job.dataset_schema_version,2);assert.equal(Object.keys(job).length,8);}
  const {GOOGLE_ADS_SEARCH_REPORTING_DATASET_DESCRIPTORS:descriptors}=load('main/sources/google-ads/search-reporting-source.js');
  assert.deepEqual(scope.review_queries,descriptors.map((d,i)=>({job_key:d.dataset_type,query:d.buildQuery(scope.jobs[i])})));
  assert.deepEqual(f.repository.getSavedCollectionPreset(f.workspace.workspace_id,preset.preset_id),preset);
  const catalog=load('desktop-task-catalog.js').DESKTOP_TASK_CATALOG;
  assert.equal(catalog.filter(task=>task.task_id===W30_TASK&&task.source_id===REPORTING&&task.task_kind==='COLLECTION').length,1);
});

test('six-report W30 Review fails closed on absent, conflicting or wrong-workspace metadata and supplied scope',async t=>{
  const f=await reportingFixture(t);
  assert.equal((await f.controller().reviewDraft(f.draft())).can_start,false);
  await f.acquire();
  for(const extra of [{customer_id:CUSTOMER},{datasets:SIX},{requested_date_start:'2026-09-24'},{dataset_schema_version:3},{jobs:[]}]){
    const draft=f.draft();Object.assign(draft.reusable_configuration.sources[REPORTING],extra);
    const review=await f.controller().reviewDraft(draft);assert.equal(review.can_start,false);assert.equal(review.job_count,0);
  }
  const multi=f.draft();multi.reusable_configuration.sources['google-ads-configuration']={included:true,customer_id:CUSTOMER,datasets:['CAMPAIGN_SETTINGS']};
  assert.equal((await f.controller().reviewDraft(multi)).can_start,false);
  const foreign=f.controller({load_ads_customer_metadata:async()=>[{workspace_id:'other',customer_id:CUSTOMER,validation_status:'VALID',time_zone:'Europe/Istanbul'}]});
  assert.equal((await foreign.reviewDraft(f.draft())).can_start,false);
  const missingZone=f.controller({load_ads_customer_metadata:async()=>[{workspace_id:f.workspace.workspace_id,customer_id:CUSTOMER,validation_status:'VALID'}]});
  assert.equal((await missingZone.reviewDraft(f.draft())).can_start,false,'Missing timezone must never fall back to the host calendar');
  await f.acquire('America/New_York');assert.equal((await f.controller().reviewDraft(f.draft())).can_start,false);
});

test('six-report W30 uses its own connection and refuses another advertiser metadata',async t=>{
  const f=await reportingFixture(t);await f.acquire();
  f.repository.upsertSourceConnection({workspace_id:f.workspace.workspace_id,source_id:REPORTING,credential_ref:'synthetic',safe_metadata:{customer_id:'9999999999'}});
  const review=await f.controller().reviewDraft(f.draft());assert.equal(review.can_start,false);assert.equal(review.job_count,0);
});

test('six-report W30 frozen intent rejects tampering, expiry and asynchronous account drift before reservation',async t=>{
  const f=await reportingFixture(t);await f.acquire();const controller=f.controller();
  const review=await controller.reviewDraft(f.draft());assert.equal(review.can_start,true);
  const before=f.repository.listRuns(f.workspace.workspace_id).length;
  for(const mutate of [d=>d.resolved_configuration.sources[REPORTING].jobs.pop(),d=>d.resolved_configuration.sources[REPORTING].customer_id='9999999999',d=>d.resolved_configuration.sources[REPORTING].requested_date_end='2026-10-24',d=>d.resolved_configuration.sources[REPORTING].review_queries[0].query='SELECT customer.id FROM customer',d=>d.reference_date='2026-10-23',d=>d.task_id='other']){
    const altered=structuredClone(review.reviewed_draft);mutate(altered);await assert.rejects(controller.startDraft(altered),/Review|reviewed/iu);
  }
  f.setClock('2026-10-24T21:00:00Z');await assert.rejects(controller.startDraft(review.reviewed_draft),/Review again/iu);
  assert.equal(f.repository.listRuns(f.workspace.workspace_id).length,before);
  const renewed=await controller.reviewDraft(f.draft());assert.equal(renewed.reviewed_draft.reference_date,'2026-10-25');
  assert.equal(renewed.reviewed_draft.resolved_configuration.sources[REPORTING].requested_date_start,'2026-09-25');
  const midnight=f.controller({load_ads_customer_metadata:async(w,c)=>{
    const proof=await planning.readGrowthSearchTermsMetadata({workspace_id:w,customer_id:c},{repository:f.repository,loader:f.loader});
    f.setClock('2026-10-25T21:00:00Z');return proof;
  }});
  await assert.rejects(midnight.startDraft(renewed.reviewed_draft),/Review again/iu);
  f.setClock('2026-10-25T18:00:00Z');
  const drift=f.controller({load_ads_customer_metadata:async(w,c)=>{
    const proof=await planning.readGrowthSearchTermsMetadata({workspace_id:w,customer_id:c},{repository:f.repository,loader:f.loader});
    f.repository.upsertSourceConnection({workspace_id:w,source_id:REPORTING,credential_ref:'synthetic',safe_metadata:{customer_id:'9999999999'}});return proof;
  }});
  await assert.rejects(drift.startDraft(renewed.reviewed_draft),/Review again/iu);
  assert.equal(f.repository.listRuns(f.workspace.workspace_id).length,before);
});

test('six-report W30 existing Start intent keeps six exact native Job contexts on the same advertiser day',async t=>{
  const f=await reportingFixture(t);await f.acquire();const controller=f.controller();const review=await controller.reviewDraft(f.draft());
  assert.equal(review.can_start,true);f.setClock('2026-10-24T20:59:59Z');
  const run=await controller.startDraft(review.reviewed_draft);assert.equal(run.jobs.length,6);
  assert.deepEqual(run.jobs.map(j=>j.job_key),SIX);assert.deepEqual(run.jobs.map(j=>j.source_context),review.reviewed_draft.resolved_configuration.sources[REPORTING].jobs);
  assert.deepEqual(run.run.configuration_snapshot.sources[REPORTING],review.reviewed_draft.resolved_configuration.sources[REPORTING]);
});


const SIX_WINDOWS = [
  ['google-ads-search-reporting-7-days', '2026-10-17', '2026-10-23'],
  ['google-ads-search-reporting-previous-30-days', '2026-08-25', '2026-09-23'],
  ['google-ads-search-reporting-90-days', '2026-07-26', '2026-10-23'],
];
for (const [taskId, start, end] of SIX_WINDOWS) {
  test(`six-report ${taskId} Review and Start freeze six schema-v2 Jobs on advertiser-local dates`, async t => {
    const f = await reportingFixture(t); await f.acquire();
    const controller = f.controller();
    const draft = {...f.draft(), reusable_configuration: {sources: {[REPORTING]: {included: true, task_id: taskId}}}};
    const review = await controller.reviewDraft(draft);
    assert.equal(review.can_start, true);
    assert.equal(review.reviewed_draft.task_id, taskId);
    const scope = review.reviewed_draft.resolved_configuration.sources[REPORTING];
    assert.equal(scope.requested_date_start, start); assert.equal(scope.requested_date_end, end);
    assert.equal(scope.jobs.length, 6);
    assert.ok(scope.jobs.every(job => job.requested_date_start === start && job.requested_date_end === end && job.dataset_schema_version === 2));
    f.setClock('2026-10-24T20:59:59Z');
    const tampered = structuredClone(review.reviewed_draft);
    tampered.resolved_configuration.sources[REPORTING].requested_date_end = '2026-10-24';
    const before = f.repository.listRuns(f.workspace.workspace_id).length;
    await assert.rejects(controller.startDraft(tampered), /Review|reviewed/iu);
    assert.equal(f.repository.listRuns(f.workspace.workspace_id).length, before);
    const run = await controller.startDraft(review.reviewed_draft);
    assert.equal(run.jobs.length, 6);
    assert.deepEqual(run.jobs.map(j => j.job_key), SIX);
  });
}

test('six-report W30 Start rejects a pre-correction frozen native query without creating a Run', async t => {
  const f = await reportingFixture(t);
  await f.acquire();
  const controller = f.controller();
  const review = await controller.reviewDraft(f.draft());
  const old = structuredClone(review.reviewed_draft);
  const query = require('../../fixtures/google-ads/search-reporting-v25-queries.json').CAMPAIGN_PERFORMANCE;
  old.resolved_configuration.sources[REPORTING].review_queries[0].query = query.replace(
    ', metrics.cost_per_conversion, ', ', metrics.cost_per_conversion, metrics.conversions_value_per_cost, ',
  );
  const before = f.repository.listRuns(f.workspace.workspace_id);
  await assert.rejects(controller.startDraft(old), /queries|Review again/iu);
  assert.deepEqual(f.repository.listRuns(f.workspace.workspace_id), before);
});
