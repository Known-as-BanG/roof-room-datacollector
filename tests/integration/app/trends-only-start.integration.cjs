const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const build=process.argv[2],load=file=>require(path.join(build,file));
const {DesktopMultiSourceController}=load('main/app/desktop-multisource-controller.js');
const {initializeDatabase,getDatabasePath}=load('main/storage/database.js');
const {StateRepository}=load('main/storage/state-repository.js');
const groups=require('../../fixtures/recovery/finalize-presets.json')[1].configuration.sources['google-trends'].query_groups;
const ADS='google-ads-search-terms',GT='google-trends',CUSTOMER='1234567890';
const tasks=[{task_id:'google-ads-search-terms-7-days',date_policy:'TODAY_MINUS_7_TO_YESTERDAY'},{task_id:'google-ads-search-terms-30-days',date_policy:'TODAY_MINUS_30_TO_YESTERDAY'}];
function fixture(t,{active=false,connection=true,retainedMetadata=false}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'roofroom-start-only-'));
 const directories={database:path.join(root,'database')};fs.mkdirSync(directories.database);assert.equal(initializeDatabase(directories).status,'READY');
 const repository=new StateRepository(getDatabasePath(directories));t.after(()=>{repository.close();fs.rmSync(root,{recursive:true,force:true})});
 const workspace=repository.createWorkspace({workspace_name:'Synthetic scope authorization'});
 if(connection)repository.upsertSourceConnection({workspace_id:workspace.workspace_id,source_id:ADS,credential_ref:'synthetic-never-read',safe_metadata:{customer_id:CUSTOMER}});
 const evidence=[{evidence_version:1,workspace_id:workspace.workspace_id,run_id:'synthetic-proof',job_id:'synthetic-proof-job',attempt_id:'synthetic-proof-attempt',artifact_id:'synthetic-proof-raw',validation_id:'synthetic-validation',source_id:'google-ads-customer-metadata',dataset_type:'CUSTOMER_METADATA',source_mode:'OFFICIAL_API',validation_status:'VALID',customer_id:CUSTOMER,time_zone:'Europe/Istanbul',acquired_at:'2026-10-27T09:00:00Z',artifact_sha256:'a'.repeat(64),artifact_byte_size:100}];
 const config={sources:{[ADS]:{included:active,customer_id:CUSTOMER,tasks:structuredClone(tasks),...(retainedMetadata?{metadata_evidence:[{retained:'inactive data is not a dependency'}]}:{})},[GT]:{included:!active,task_id:'google-trends-interest-over-time',date_policy:'TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY',query_group_ids:groups.map(g=>g.query_group_id),query_group_binding:{id:'BITKIMARK_ADS_B_V1',preset_id:'legacy-parent'}}}};
 const preset=repository.createSavedCollectionPreset({workspace_id:workspace.workspace_id,preset_name:'Bitkimark-Ads Trends B Only',reusable_configuration:config});
 let metadataReads=0;const controller=new DesktopMultiSourceController({repository,application_version:'synthetic',google_trends_query_groups:groups,readiness:{getReadiness:async()=>({readiness_status:'READY'})},now:()=>new Date('2026-10-27T12:00:00Z'),load_ads_customer_metadata:async()=>{metadataReads++;return structuredClone(evidence)}});
 const draft={workspace_id:workspace.workspace_id,origin:{kind:'SAVED_PRESET',preset_id:preset.preset_id},source_cards:[],reusable_configuration:structuredClone(config)};
 return {repository,workspace,preset,controller,draft,evidence,metadataReads:()=>metadataReads};
}
test('Trends-only Review starts five ordered Jobs with retained disabled Growth settings and no Ads dependency',async t=>{
 for(const options of [{connection:true},{connection:false},{connection:false,retainedMetadata:true}]){
  const f=fixture(t,options),before=structuredClone(f.preset);const review=await f.controller.reviewDraft(f.draft);
  assert.equal(review.can_start,true);assert.deepEqual(review.included_sources,[GT]);assert.equal(review.job_count,5);assert.equal(f.metadataReads(),0);
  // The run snapshot carries the Trends dataset even when the saved preset does not store it (multi-source Jobs validate it).
  assert.equal(f.preset.reusable_configuration.sources[GT].dataset_type,undefined);assert.equal(review.reviewed_draft.resolved_configuration.sources[GT].dataset_type,'INTEREST_OVER_TIME');
  const started=await f.controller.startDraft(review.reviewed_draft);assert.deepEqual(started.run.selected_sources,[GT]);assert.equal(started.jobs.length,5);
  assert.deepEqual(started.jobs.map(j=>j.query_group_id),['GT01','GT02','GT03','GT04','GT05']);
  assert.deepEqual(started.jobs.map(j=>j.source_context.query_group.queries),groups.map(g=>g.queries));
  assert.ok(started.jobs.every(j=>j.source_id===GT&&j.execution_status==='PENDING'));assert.equal(f.metadataReads(),0);
  assert.deepEqual(f.repository.getSavedCollectionPreset(f.workspace.workspace_id,f.preset.preset_id),before);
 }
});
test('included Growth still authorizes real Start with the frozen accepted metadata and two exact windows',async t=>{
 const f=fixture(t,{active:true});const review=await f.controller.reviewDraft(f.draft);assert.equal(review.can_start,true);assert.equal(f.metadataReads(),1);
 const result=await f.controller.startDraft(review.reviewed_draft);assert.deepEqual(result.run.selected_sources,[ADS]);assert.equal(result.jobs.length,2);assert.equal(f.metadataReads(),2);
 assert.ok(result.jobs.every(j=>j.source_id===ADS));
 assert.deepEqual(result.jobs.map(j=>[j.source_context.requested_date_start,j.source_context.requested_date_end]),[['2026-10-20','2026-10-26'],['2026-09-27','2026-10-26']]);
});
test('included Growth retains metadata/account/scope and source-set stale-review rejection before reservation',async t=>{
 for(const change of ['metadata','account','range','source-set','reusable-inclusion']){
  const f=fixture(t,{active:true}),review=await f.controller.reviewDraft(f.draft);
  if(change==='metadata')f.evidence[0].artifact_sha256='b'.repeat(64);
  if(change==='account')f.repository.upsertSourceConnection({workspace_id:f.workspace.workspace_id,source_id:ADS,credential_ref:'synthetic-never-read',safe_metadata:{customer_id:'9999999999'}});
  if(change==='range')review.reviewed_draft.resolved_configuration.sources[ADS].jobs[0].requested_date_start='2026-10-19';
  if(change==='source-set')review.reviewed_draft.included_sources=[];
  if(change==='reusable-inclusion'){review.reviewed_draft.included_sources=[];review.reviewed_draft.resolved_configuration.sources[ADS].included=false;}
  await assert.rejects(f.controller.startDraft(review.reviewed_draft),/metadata|account|scope|source set|configuration|Review again/i);
  assert.deepEqual(f.repository.listRuns(f.workspace.workspace_id),[]);
 }
});
test('Trends-only Start still rejects altered approved terms before any reservation or Ads read',async t=>{
 const f=fixture(t,{connection:false}),review=await f.controller.reviewDraft(f.draft);
 review.reviewed_draft.resolved_configuration.sources[GT].query_groups[0].queries.reverse();
 await assert.rejects(f.controller.startDraft(review.reviewed_draft),/Trends scope changed/);assert.deepEqual(f.repository.listRuns(f.workspace.workspace_id),[]);assert.equal(f.metadataReads(),0);
});
