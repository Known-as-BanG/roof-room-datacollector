const assert=require('node:assert/strict'),{test}=require('node:test'),path=require('node:path');
const [build]=process.argv.slice(2),load=name=>require(path.join(build,name));
const {DesktopMultiSourceController}=load('main/app/desktop-multisource-controller.js');
const PAGE='google-search-console-query-page',QUERY='google-search-console-query',TASK='gsc-finalized-current-28-days',site='https://example.test/';
const fresh=at=>({evidence_version:1,workspace_id:'ws',site_url:site,search_type:'web',country_filter:'TUR',run_id:'support',job_id:'discovery',artifact_id:'accepted-'+at,attempt_id:'attempt',validation_id:'validation',artifact_sha256:'a'.repeat(64),artifact_byte_size:500,validation_status:'VALID',request_start_date:'2026-09-03',request_end_date:at.slice(0,10),first_incomplete_date:'2026-10-26',response_received_at:at});
function fixture(options={}){
 let now=new Date('2026-10-28T12:00:00Z'),evidence=options.evidence??[],property=site,authorizations=0,executions=0,writes=0;
 const calls=[];
 const repository=new Proxy({getWorkspace:()=>({workspace_id:'ws',workspace_name:'Synthetic'}),listSourceConnections:()=>[{source_id:PAGE,safe_metadata:{site_url:property}}],listRuns:()=>[],listJobs:()=>[],getLastRunSettings:()=>null,listSavedCollectionPresets:()=>[]},{get(t,k){if(k in t)return t[k];return()=>{writes++;throw Error('Unexpected report mutation: '+String(k))}}});
 const controller=new DesktopMultiSourceController({repository,application_version:'test',source_order:[QUERY,PAGE,...(options.ikas?['ikas-products']:[])],ikas_snapshots:options.ikas,readiness:{getReadiness:async()=>({readiness_status:options.notReady?'CONFIGURATION_REQUIRED':'READY'})},now:()=>now,load_gsc_finality:async()=>options.readProof?options.readProof(structuredClone(evidence)):structuredClone(evidence),
  authorize_gsc_discovery:async intent=>{authorizations++;calls.push({consent:intent});await options.onConsent?.();return options.authorized!==false},
  execute_gsc_discovery:async input=>{executions++;calls.push({execution:input});if(options.failure)throw Error(options.failure);await options.onExecute?.();if(!options.inconclusive)evidence=[fresh(now.toISOString())];return 'support'},
 });
 const draft={workspace_id:'ws',origin:{kind:'BLANK'},source_cards:[],reusable_configuration:{sources:{[PAGE]:{included:true,task_id:TASK,site_url:site}}}};
 return {controller,draft,calls,proofs:x=>{evidence=x},setProperty:x=>{property=x},setClock:x=>{now=new Date(x)},counts:()=>({authorizations,executions,writes})};
}
test('managed Review discovers once, freezes accepted positive proof and reuses it on every fresh Review',async()=>{
 const f=fixture(),before=structuredClone(f.draft);const review=await f.controller.reviewDraft(f.draft);
 assert.equal(review.can_start,true);assert.equal(review.job_count,2);assert.deepEqual(f.draft,before);assert.deepEqual(f.counts(),{authorizations:1,executions:1,writes:0});
 const input=f.calls.find(x=>x.execution).execution;assert.equal(input.workspace_id,'ws');assert.equal(input.job_plans.length,1);assert.equal(input.job_plans[0].job_key,'gsc-finality-discovery');assert.equal(input.job_plans[0].source_context.site_url,site);assert.equal(input.job_plans[0].source_context.requested_date_end,'2026-10-28');assert.equal(input.job_plans[0].source_context.country_filter,'TUR');
 assert.equal((await f.controller.reviewDraft(f.draft)).can_start,true);assert.equal(f.counts().executions,1);
});
for(const kind of ['expired','wrong-property','wrong-workspace','wrong-search','wrong-country'])test('managed Review refreshes '+kind+' proof instead of using it',async()=>{
 const proof=fresh('2026-10-28T11:00:00Z');if(kind==='expired')Object.assign(proof,{response_received_at:'2026-10-27T12:00:00Z',request_end_date:'2026-10-27'});if(kind==='wrong-property')proof.site_url='sc-domain:example.test';if(kind==='wrong-workspace')proof.workspace_id='foreign';if(kind==='wrong-search')proof.search_type='image';if(kind==='wrong-country')proof.country_filter='USA';
 const f=fixture({evidence:[proof]}),review=await f.controller.reviewDraft(f.draft);assert.equal(review.can_start,true);assert.equal(f.counts().executions,1);
});
test('valid current proof needs neither permission nor acquisition',async()=>{
 const f=fixture({evidence:[fresh('2026-10-28T11:00:00Z')],authorized:false});assert.equal((await f.controller.reviewDraft(f.draft)).can_start,true);assert.deepEqual(f.counts(),{authorizations:0,executions:0,writes:0});
});
for(const options of [{authorized:false},{failure:'RATE_LIMITED'},{inconclusive:true},{notReady:true}])test('managed prerequisite fails closed: '+JSON.stringify(options),async()=>{
 const f=fixture(options),review=await f.controller.reviewDraft(f.draft);assert.equal(review.can_start,false);assert.equal(review.reviewed_draft,null);assert.match(review.planning_blocking_reasons.join(' '),/GSC.*(discovery|ready|authorization|permission)/i);assert.equal(f.counts().writes,0);if(options.authorized===false||options.notReady)assert.equal(f.counts().executions,0);
});
test('simultaneous Reviews share one authorized discovery and both re-plan from accepted proof',async()=>{
 let release;const wait=new Promise(r=>release=r);const f=fixture({onExecute:()=>wait});const a=f.controller.reviewDraft(f.draft),b=f.controller.reviewDraft(structuredClone(f.draft));await new Promise(r=>setImmediate(r));assert.equal(f.counts().executions,1);release();const results=await Promise.all([a,b]);assert(results.every(r=>r.can_start));assert.equal(f.counts().authorizations,1);
});
test('property or Pacific-day drift during consent prevents any support reservation',async()=>{
 for(const change of ['property','day']){let f;f=fixture({onConsent:()=>change==='property'?f.setProperty('sc-domain:example.test'):f.setClock('2026-10-29T08:00:00Z')});const r=await f.controller.reviewDraft(f.draft);assert.equal(r.can_start,false);assert.equal(f.counts().executions,0);assert.equal(f.counts().writes,0)}
});
test('Start refreshes expired prerequisite and returns renewed Review without reserving a report Run',async()=>{
 const f=fixture({evidence:[fresh('2026-10-28T11:00:00Z')]});const review=await f.controller.reviewDraft(f.draft),old=structuredClone(review.reviewed_draft);f.setClock('2026-10-29T12:00:00Z');const result=await f.controller.startDraft(old);assert(result.review_required);assert.equal(result.review_required.can_start,true);assert.equal(result.review_required.job_count,2);assert.equal(result.review_required.reviewed_draft.reference_date,'2026-10-29');assert.deepEqual(old,review.reviewed_draft);assert.equal(f.counts().executions,1);assert.equal(f.counts().writes,0);
});
test('modified Start intent is rejected before authorization or discovery',async()=>{
 const f=fixture({evidence:[fresh('2026-10-28T11:00:00Z')]});const r=await f.controller.reviewDraft(f.draft);r.reviewed_draft.resolved_configuration.sources[QUERY].date_ranges[0].requested_date_end='2026-10-24';f.setClock('2026-10-29T12:00:00Z');await assert.rejects(f.controller.startDraft(r.reviewed_draft),/Review|intent|changed/i);assert.equal(f.counts().executions,0);assert.equal(f.counts().authorizations,0);
});
test('disabled finalized GSC configuration never triggers discovery',async()=>{
 const f=fixture();f.draft.reusable_configuration.sources[PAGE].included=false;const review=await f.controller.reviewDraft(f.draft);assert.equal(f.counts().executions,0);assert.equal(f.counts().authorizations,0);assert(!review.planning_blocking_reasons?.some(s=>s.includes('finality')));
});

test('invalid combined GSC input never prompts or acquires a prerequisite',async()=>{
 const f=fixture();f.draft.reusable_configuration.sources[QUERY]={included:true,task_id:'gsc-query-current-previous-28-days'};const r=await f.controller.reviewDraft(f.draft);assert.equal(r.can_start,false);assert.equal(f.counts().authorizations,0);assert.equal(f.counts().executions,0);
});

for(const outcome of ['positive','inconclusive','invalid-native','http-error'])test('native managed prerequisite lifecycle preserves history/settings: '+outcome,async t=>{
 const fs=require('node:fs'),os=require('node:os');
 const {initializeDatabase,getDatabasePath}=load('main/storage/database.js'),{StateRepository}=load('main/storage/state-repository.js'),{StorageManager}=load('main/storage/storage-manager.js'),{ProductionDataPackageLoader}=load('main/export/production-data-package-loader.js');
 const {SourceRegistry}=load('main/core/source-registry.js'),{CollectionValidatorRegistry}=load('main/core/collection-validator-registry.js'),{CollectionOrchestrator}=load('main/core/collection-orchestrator.js'),{RunManager}=load('main/core/run-manager.js');
 const {GoogleSearchConsoleSource}=load('main/sources/google-search-console/google-search-console-source.js'),{GoogleSearchConsoleValidator}=load('main/sources/google-search-console/google-search-console-validator.js');
 const {readAcceptedGscFinality}=load('main/sources/google-search-console/gsc-finality-evidence.js'),{discoveryConfiguration}=load('main/sources/google-search-console/gsc-finality-discovery.js');
 const {executeGscDiscoveryPrerequisite}=load('main/app/desktop-gsc-discovery-execution.js');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'managed-gsc-native-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const directories=Object.fromEntries(['config','data','database','browser_profiles','logs','public_downloads'].map(key=>[key,path.join(root,key)]));directories.app_data_root=root;directories.runs=path.join(root,'data/runs');Object.values(directories).forEach(p=>fs.mkdirSync(p,{recursive:true}));assert.equal(initializeDatabase(directories).status,'READY');
 const repository=new StateRepository(getDatabasePath(directories));t.after(()=>repository.close());const ws=repository.createWorkspace({workspace_name:'Offline managed GSC'});repository.upsertSourceConnection({workspace_id:ws.workspace_id,source_id:PAGE,credential_ref:'synthetic',safe_metadata:{site_url:site}});
 const storage=new StorageManager(directories),loader=new ProductionDataPackageLoader(repository,storage);let now=new Date('2026-10-27T12:00:00Z'),calls=0;
 const registry=new SourceRegistry(),validators=new CollectionValidatorRegistry();registry.register(new GoogleSearchConsoleSource(site,async request=>{calls++;assert.deepEqual(request.body.dimensions,['date']);assert.equal(request.body.dataState,'all');const current=now.toISOString().startsWith('2026-10-28');if(current&&outcome==='http-error')return {status:403,body:{error:{code:403}}};return {status:200,body:current&&outcome==='inconclusive'?{}:{rows:[],metadata:{first_incomplete_date:current?(outcome==='invalid-native'?'invalid':'2026-10-27'):'2026-10-26'}}}},()=>now));validators.register(PAGE,new GoogleSearchConsoleValidator(PAGE));
 const orchestrator=new CollectionOrchestrator(repository,storage,registry,validators,new RunManager(repository));
 const reusable={sources:{[PAGE]:{included:true,task_id:TASK,site_url:site}}},config=discoveryConfiguration(site,now),plan={source_id:PAGE,job_key:'gsc-finality-discovery',query_group_id:null,source_context:{...config.date_ranges[0],site_url:site,country_filter:'TUR'}};
 const old=repository.reserveRunFromJobPlans({workspace_id:ws.workspace_id,application_version:'test',configuration_snapshot:{sources:{[PAGE]:config}},reusable_configuration:reusable,job_plans:[plan]});await orchestrator.runUntilBlocked(old.run.run_id);const oldJob=repository.listJobs(old.run.run_id)[0],oldArtifact=repository.getArtifact(oldJob.accepted_artifact_id);assert(oldArtifact,JSON.stringify({oldJob,attempts:repository.listAttempts(oldJob.job_id),files:fs.readdirSync(storage.resolveRunRelativePath(old.run.run_id,PAGE+'/validation')).map(n=>fs.readFileSync(storage.resolveRunRelativePath(old.run.run_id,PAGE+'/validation/'+n),'utf8'))}));const oldBytes=fs.readFileSync(storage.resolveRunRelativePath(old.run.run_id,oldArtifact.relative_path));const historical={run:repository.getRun(old.run.run_id),jobs:repository.listJobs(old.run.run_id),attempts:repository.listAttempts(oldJob.job_id),artifact:oldArtifact};
 const preset=repository.createSavedCollectionPreset({workspace_id:ws.workspace_id,preset_name:'Existing mixed preset',reusable_configuration:reusable}),last=repository.getLastRunSettings(ws.workspace_id),saved=repository.listSavedCollectionPresets(ws.workspace_id);assert(last);
 now=new Date('2026-10-28T12:00:00Z');let consents=0;
 const controller=new DesktopMultiSourceController({repository,source_order:[QUERY,PAGE],application_version:'test',now:()=>now,readiness:{getReadiness:async()=>({readiness_status:'READY'})},load_gsc_finality:(workspace_id,site_url)=>readAcceptedGscFinality({workspace_id,site_url},{repository,loader}),authorize_gsc_discovery:async()=>{consents++;return true},execute_gsc_discovery:input=>executeGscDiscoveryPrerequisite(input,{repository,application_version:'test',execute:id=>orchestrator.runUntilBlocked(id)})});
 const draft={workspace_id:ws.workspace_id,origin:{kind:'SAVED_PRESET',preset_id:preset.preset_id},source_cards:[],reusable_configuration:reusable};const review=await controller.reviewDraft(draft);assert.equal(consents,1);assert.equal(calls,2);const runs=repository.listRuns(ws.workspace_id);assert.equal(runs.length,2);const support=runs.find(r=>r.run_id!==old.run.run_id),jobs=repository.listJobs(support.run_id);assert.equal(jobs.length,1);assert.equal(jobs[0].job_key,'gsc-finality-discovery');assert.equal(repository.listAttempts(jobs[0].job_id).length,1);
 assert.deepEqual(repository.getLastRunSettings(ws.workspace_id),last);
 if(outcome==='positive'){
  assert.equal(review.can_start,true);assert.equal(review.job_count,2);assert.equal(jobs[0].validation_status,'VALID');assert.equal((await controller.reviewDraft(draft)).can_start,true);assert.equal(calls,2);const started=await controller.startDraft(review.reviewed_draft);assert(!started.review_required);assert.equal(started.jobs.length,2);assert(started.jobs.every(j=>j.source_context.finality_evidence.run_id===support.run_id));assert(started.jobs.every(j=>repository.listAttempts(j.job_id).length===0));
 }else{
  assert.equal(review.can_start,false);assert.equal(review.reviewed_draft,null);assert.match(review.planning_blocking_reasons.join(' '),/GSC discovery.*(accepted|failed)/i);if(outcome==='inconclusive')assert.equal(jobs[0].validation_status,'LOW_DATA');if(outcome==='invalid-native'){assert.equal(jobs[0].validation_status,'INVALID_SCHEMA');const attempt=repository.listAttempts(jobs[0].job_id)[0];assert(attempt.candidate_artifact_id);assert.equal(repository.getArtifact(attempt.candidate_artifact_id).artifact_state,'REJECTED');}
 }
 assert.deepEqual(repository.listSavedCollectionPresets(ws.workspace_id),saved);if(outcome!=='positive')assert.deepEqual(repository.getLastRunSettings(ws.workspace_id),last);
 assert.deepEqual({run:repository.getRun(old.run.run_id),jobs:repository.listJobs(old.run.run_id),attempts:repository.listAttempts(oldJob.job_id),artifact:repository.getArtifact(oldArtifact.artifact_id)},historical);assert.deepEqual(fs.readFileSync(storage.resolveRunRelativePath(old.run.run_id,oldArtifact.relative_path)),oldBytes);
});

test('stripping every finality marker from issued Start cannot bypass frozen Review',async()=>{
 const f=fixture({evidence:[fresh('2026-10-28T11:00:00Z')]});const r=await f.controller.reviewDraft(f.draft),draft=r.reviewed_draft;
 for(const config of Object.values(draft.reusable_configuration.sources))delete config.task_id;
 for(const config of Object.values(draft.resolved_configuration.sources)){delete config.task_id;delete config.finality_evidence;for(const range of config.date_ranges??[]){delete range.task_id;delete range.finality_evidence;}}
 await assert.rejects(f.controller.startDraft(draft),/Review|intent|changed/i);assert.equal(f.counts().executions,0);assert.equal(f.counts().writes,0);
});

test('raw Start cannot repackage an issued finalized scope with its finality markers stripped',async()=>{
 const f=fixture({evidence:[fresh('2026-10-28T11:00:00Z')]});const r=await f.controller.reviewDraft(f.draft),sources=structuredClone(r.reviewed_draft.resolved_configuration.sources);
 for(const config of Object.values(sources)){delete config.task_id;delete config.finality_evidence;for(const range of config.date_ranges??[]){delete range.task_id;delete range.finality_evidence;}}
 await assert.rejects(f.controller.startDraft({...f.draft,reusable_configuration:{sources}}),/frozen|Review|intent/i);assert.equal(f.counts().writes,0);assert.equal(f.counts().executions,0);
});
test('delayed overlapping proof reads cannot start a second discovery after first acquisition finishes',async()=>{
 let release,reads=0;const blocked=new Promise(r=>release=r);const f=fixture({readProof:async snapshot=>{if(++reads===2)await blocked;return snapshot}});
 const first=f.controller.reviewDraft(f.draft),second=f.controller.reviewDraft(structuredClone(f.draft));await new Promise(r=>setTimeout(r,10));release();assert.equal((await first).can_start,true);assert.equal((await second).can_start,true);assert.equal(f.counts().executions,1);assert.equal(f.counts().authorizations,1);
});
test('Pacific expiry during late Products verification renews Review before report reservation',async()=>{
 let f,starting=false,checks=0;const snapshot={workspace_id:'ws',source_id:'ikas-products',run_id:'products',job_id:'products-job',attempt_id:'products-attempt',artifact_id:'products-artifact',validation_id:'products-validation',sha256:'c'.repeat(64),byte_size:100,filename:'products.xlsx',imported_at:'2026-10-28T10:00:00Z'};
 f=fixture({evidence:[fresh('2026-10-28T11:00:00Z')],ikas:{verify:async()=>{if(starting&&++checks===2)f.setClock('2026-10-29T12:00:00Z');return structuredClone(snapshot)}}});f.draft.reusable_configuration.sources['ikas-products']={included:true,task_id:'ikas-products-import',saved_snapshot:snapshot};
 const r=await f.controller.reviewDraft(f.draft);assert.equal(r.can_start,true);starting=true;const result=await f.controller.startDraft(r.reviewed_draft);assert(result.review_required);assert.equal(result.review_required.can_start,true);assert.equal(f.counts().writes,0);assert.equal(f.counts().executions,1);
});

for(const drift of ['property','day'])test('drift while rechecking proof after consent prevents acquisition: '+drift,async()=>{
 let reads=0,f;f=fixture({readProof:async snapshot=>{if(++reads===2){if(drift==='property')f.setProperty('sc-domain:example.test');else f.setClock('2026-10-29T08:00:00Z')}return snapshot}});const r=await f.controller.reviewDraft(f.draft);assert.equal(r.can_start,false);assert.equal(f.counts().executions,0);assert.equal(f.counts().writes,0);
});
