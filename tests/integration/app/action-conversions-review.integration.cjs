const assert=require('node:assert/strict'),path=require('node:path');
const build=process.argv[2];
const {resolveActionConversionsReview}=require(path.join(build,'main/app/desktop-action-conversions-review.js'));
const customer='1357924680',resources=['7700323192','7792284185','7792284188'].map(id=>`customers/${customer}/conversionActions/${id}`);
const evidence=[{workspace_id:'ws',customer_id:customer,time_zone:'Europe/Istanbul',validation_status:'VALID',artifact_id:'meta'}];
const actionProof={workspace_id:'ws',customer_id:customer,artifact_id:'accepted-actions',artifact_sha256:'a'.repeat(64),rows:resources.map((resource,i)=>({conversion_action_resource_name:resource,conversion_action_id:resource.split('/').at(-1),conversion_action_name:i===2?'Sepete Ekleme İşlemi 24-09-2026':'Purchase',conversion_action_category:'PURCHASE',owner_customer:'customers/'+customer}))};
const config={included:true,task_id:'google-ads-action-conversions',customer_id:customer,action_artifact_id:'accepted-actions',action_resources:resources,grains:['CAMPAIGN','AD_GROUP','KEYWORD'],windows:['W7','W30','WP30'],date_bases:['INTERACTION_DATE','CONVERSION_DATE']};
const at=new Date('2026-10-26T22:00:00Z'); // October 27 in advertiser timezone.
const result=resolveActionConversionsReview('ws',config,customer,at,evidence,actionProof);
assert.equal(result.reference_date,'2026-10-27');assert.equal(result.jobs.length,18);
assert.equal(new Set(result.jobs.map(j=>`${j.dataset_type}__${j.window_id}__${j.date_basis}`)).size,18);
for(const job of result.jobs){assert.deepEqual(job.action_resources,resources);assert.equal(job.customer_id,customer);assert.equal(job.time_zone,'Europe/Istanbul');const range={W7:['2026-10-20','2026-10-26'],W30:['2026-09-27','2026-10-26'],WP30:['2026-08-28','2026-09-26']}[job.window_id];assert.deepEqual([job.requested_date_start,job.requested_date_end],range)}
assert.equal(result.action_metadata_evidence.rows[2].conversion_action_name,'Sepete Ekleme İşlemi 24-09-2026');assert.ok(!('confirmed_purchase' in result.action_metadata_evidence.rows[2]));
for(const change of [{customer_id:'9999999999'},{action_resources:[]},{action_resources:[resources[0],resources[0]]},{action_resources:['customers/1357924680/conversionActions/123']},{grains:['ASSET']},{windows:['W90']},{date_bases:['MIXED']},{jobs:[]},{requested_date_start:'2020-01-01'}])assert.throws(()=>resolveActionConversionsReview('ws',{...config,...change},customer,at,evidence,actionProof));
assert.throws(()=>resolveActionConversionsReview('ws',config,customer,at,[],actionProof));assert.throws(()=>resolveActionConversionsReview('ws',config,customer,at,evidence,{...actionProof,workspace_id:'foreign'}));
const leap=resolveActionConversionsReview('ws',{...config,windows:['W30','WP30']},customer,new Date('2024-03-01T09:00:00Z'),evidence,actionProof);assert.deepEqual([leap.jobs[0].requested_date_start,leap.jobs[0].requested_date_end],['2024-01-31','2024-02-29']);
console.log('PASS action Review planner: 18 distinct native scopes, exact actions, advertiser-local W7/W30/WP30 including leap boundary, no commercial reclassification; invalid selection/proof/date injection fails');
(async()=>{
 const fs=require('node:fs'),os=require('node:os'),crypto=require('node:crypto');
 const {readAcceptedActionEvidence}=require(path.join(build,'main/app/desktop-action-conversions-review.js'));
 const native=resources.map((resource,i)=>({conversionAction:{resourceName:resource,id:resource.split('/').at(-1),name:i===2?'Sepete Ekleme İşlemi 24-09-2026':'Purchase '+i,status:'ENABLED',type:i===0?'GOOGLE_ANALYTICS_4_PURCHASE':'WEBPAGE',category:'PURCHASE',origin:'WEBSITE',ownerCustomer:'customers/'+customer,primaryForGoal:true}}));
 const bytes=Buffer.from(JSON.stringify([{results:native}]));const hash=crypto.createHash('sha256').update(bytes).digest('hex');
 const rawArtifact={artifact_id:'accepted-actions',run_id:'configuration-run',job_id:'configuration-job',source_id:'google-ads-configuration',artifact_kind:'RAW_SOURCE_FILE',artifact_state:'ACCEPTED',attempt_number:1,byte_size:bytes.length,sha256:hash};
 const rawContext={source_id:'google-ads-configuration',dataset_type:'CONVERSION_ACTIONS',resource_mode:'CONVERSION_ACTION',customer_id:customer,dataset_schema_version:1};
 const acceptedJob={job_id:'configuration-job',run_id:'configuration-run',source_id:'google-ads-configuration',job_key:'CONVERSION_ACTIONS',execution_status:'COMPLETED',validation_status:'VALID',accepted_artifact_id:'accepted-actions',source_context:rawContext};
 const acceptedAttempt={attempt_id:'configuration-attempt',job_id:'configuration-job',attempt_number:1,execution_status:'COMPLETED',candidate_artifact_id:'accepted-actions',validation_id:'configuration-validation'};
 const acceptedValidation={validation_id:'configuration-validation',run_id:'configuration-run',job_id:'configuration-job',artifact_id:'accepted-actions',validation_status:'VALID',checks_failed:0};
 const repo={getArtifact:()=>rawArtifact,getRun:()=>({run_id:'configuration-run',workspace_id:'ws'}),listJobs:()=>[acceptedJob],listAttempts:()=>[acceptedAttempt],getValidationSummary:()=>acceptedValidation};
 const loader={readAcceptedJobArtifact:async()=>({artifact:structuredClone(rawArtifact),requested_context:rawContext,bytes})};
 const proof=await readAcceptedActionEvidence('ws',customer,'accepted-actions',repo,loader);assert.equal(proof.rows.length,3);assert.equal(proof.artifact_sha256,hash);
 await assert.rejects(()=>readAcceptedActionEvidence('foreign',customer,'accepted-actions',repo,loader));
 await assert.rejects(()=>readAcceptedActionEvidence('ws','9999999999','accepted-actions',repo,loader));
 await assert.rejects(()=>readAcceptedActionEvidence('ws',customer,'accepted-actions',repo,{readAcceptedJobArtifact:async()=>({artifact:rawArtifact,requested_context:rawContext,bytes:Buffer.from('[]')})}));
 rawArtifact.artifact_state='REJECTED';await assert.rejects(()=>readAcceptedActionEvidence('ws',customer,'accepted-actions',repo,loader));rawArtifact.artifact_state='ACCEPTED';
 acceptedAttempt.candidate_artifact_id='other';await assert.rejects(()=>readAcceptedActionEvidence('ws',customer,'accepted-actions',repo,loader));acceptedAttempt.candidate_artifact_id='accepted-actions';
 console.log('PASS accepted action reference: native identity/settings reused via actual loader contract; foreign account/workspace, rejected artifact, corrupt raw and invalid Attempt lineage fail closed');
 const {initializeDatabase,getDatabasePath}=require(path.join(build,'main/storage/database.js'));
 const {StateRepository}=require(path.join(build,'main/storage/state-repository.js'));
 const {DesktopMultiSourceController}=require(path.join(build,'main/app/desktop-multisource-controller.js'));
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'action-review-'));const directories={app_data_root:dir,database:path.join(dir,'database'),runs:path.join(dir,'runs'),data:path.join(dir,'data'),config:path.join(dir,'config'),browser_profiles:path.join(dir,'browser'),logs:path.join(dir,'logs'),public_downloads:path.join(dir,'downloads')};
 Object.values(directories).forEach(p=>fs.mkdirSync(p,{recursive:true}));initializeDatabase(directories);const state=new StateRepository(getDatabasePath(directories));
 try{
  const ws=state.createWorkspace({workspace_name:'Synthetic action Review'});let now=new Date('2026-10-27T09:00:00Z'),currentProof={...proof,workspace_id:ws.workspace_id};
  const connection=()=>state.upsertSourceConnection({workspace_id:ws.workspace_id,source_id:'google-ads-search-reporting',credential_ref:'synthetic',safe_metadata:{customer_id:customer}});connection();
  const saved=state.createSavedCollectionPreset({workspace_id:ws.workspace_id,preset_name:'Existing six reporting',reusable_configuration:{sources:{'google-ads-search-reporting':{included:false,datasets:['CAMPAIGN_PERFORMANCE']}}}});const presetsBefore=state.listSavedCollectionPresets(ws.workspace_id);
  const controller=new DesktopMultiSourceController({repository:state,source_order:['google-ads-search-reporting'],application_version:'synthetic',now:()=>now,readiness:{getReadiness:async()=>({readiness_status:'READY'})},load_ads_customer_metadata:async()=>[{...evidence[0],workspace_id:ws.workspace_id}],load_ads_actions:async()=>structuredClone(currentProof)});
  const draft=await controller.createDraft({workspace_id:ws.workspace_id,origin:{kind:'BLANK'}});draft.reusable_configuration={sources:{'google-ads-search-reporting':config}};
  const reviewed=await controller.reviewDraft(draft);assert.equal(reviewed.can_start,true);assert.equal(reviewed.job_count,18);const frozen=reviewed.reviewed_draft;
  for(const mutate of [r=>{r.resolved_configuration.sources['google-ads-search-reporting'].jobs[0].action_resources=[resources[0]]},r=>{r.resolved_configuration.sources['google-ads-search-reporting'].jobs[0].date_basis='CONVERSION_DATE'},r=>{r.included_sources=[]},r=>{r.reusable_configuration.sources['google-ads-search-reporting'].customer_id='9999999999'},r=>{r.resolved_configuration.sources['google-ads-search-reporting'].action_metadata_evidence.artifact_sha256='b'.repeat(64)}]){
   const changed=structuredClone(frozen);mutate(changed);await assert.rejects(()=>controller.startDraft(changed));assert.equal(state.listRuns(ws.workspace_id).length,0);
  }
  now=new Date('2026-10-28T09:00:00Z');await assert.rejects(()=>controller.startDraft(frozen),/Review again/);now=new Date('2026-10-27T09:00:00Z');
  currentProof={...currentProof,artifact_sha256:'b'.repeat(64)};await assert.rejects(()=>controller.startDraft(frozen),/Review again/);currentProof={...proof,workspace_id:ws.workspace_id};
  state.upsertSourceConnection({workspace_id:ws.workspace_id,source_id:'google-ads-search-reporting',credential_ref:'synthetic',safe_metadata:{customer_id:'9999999999'}});await assert.rejects(()=>controller.startDraft(frozen));connection();
  // Approved 2026-11-12: a Saved Preset may hold the same action selection (single source). Review only; no reservation.
  const presetDraft={...draft,origin:{kind:'SAVED_PRESET',preset_id:saved.preset_id}};const presetReview=await controller.reviewDraft(presetDraft);assert.equal(presetReview.can_start,true);assert.equal(presetReview.job_count,18);
  const incompletePreset=structuredClone(presetDraft);incompletePreset.reusable_configuration.sources['google-ads-search-reporting']={...config,action_artifact_id:''};const blockedPreset=await controller.reviewDraft(incompletePreset);assert.equal(blockedPreset.can_start,false);assert.equal(blockedPreset.reviewed_draft,null);assert.match(blockedPreset.planning_blocking_reasons.join(' '),/accepted Conversion Actions artifact ID/);
  await assert.rejects(()=>controller.startDraft(incompletePreset),/Run cannot start/);assert.equal(state.listRuns(ws.workspace_id).length,0);
  const started=await controller.startDraft(frozen);assert.equal(started.jobs.length,18);assert.deepEqual(started.run.selected_sources,['google-ads-search-reporting']);assert.equal(state.listRuns(ws.workspace_id).length,1);assert.deepEqual(state.listSavedCollectionPresets(ws.workspace_id),presetsBefore);
  // Saved-preset Start runs the same revalidated 18-Job reservation and leaves the preset unchanged.
  await controller.cancelRun(started.run.run_id);
  const presetStarted=await controller.startDraft(presetReview.reviewed_draft);assert.equal(presetStarted.jobs.length,18);assert.equal(state.listRuns(ws.workspace_id).length,2);assert.deepEqual(state.listSavedCollectionPresets(ws.workspace_id),presetsBefore);
  console.log('PASS actual controller Review -> immutable SQLite reservation: 18 correct Jobs; action/basis/account/proof/source-set tampering, next advertiser day, evidence drift and incomplete saved-preset action rejected before reservation; saved-preset Start reserves 18 Jobs; existing preset unchanged; no executor/provider calls');
 }finally{state.close();fs.rmSync(dir,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
