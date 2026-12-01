const assert = require('node:assert/strict');
const path = require('node:path');
const [buildRoot] = process.argv.slice(2);
const load = p => require(path.join(buildRoot, p));
const request = load('main/sources/google-ads/search-reporting-request.js');
const shared = load('shared/google-ads-search-reporting.js');
const action = 'customers/123/conversionActions/99';
const base = { dataset_type:'ACTION_CONVERSIONS_CAMPAIGN', customer_id:'123', requested_date_start:'2026-09-01', requested_date_end:'2026-09-07', dataset_schema_version:4, action_resources:[action], date_basis:'INTERACTION_DATE', window_id:'W7', time_zone:'Europe/Istanbul' };
const context = request.createGoogleAdsReportingJobContext(base);
assert.equal(context.dataset_schema_version,4);
const {buildActionConversionsQuery,normalizeActionConversionRows,googleAdsReportingJobKey} = load('main/sources/google-ads/action-conversions.js');
assert.equal(shared.GOOGLE_ADS_SEARCH_REPORTING_DATASET_TYPES.length,6);
assert.equal(shared.ALL_GOOGLE_ADS_SEARCH_REPORTING_DATASET_TYPES.length,9);
assert.equal(googleAdsReportingJobKey(context),'ACTION_CONVERSIONS_CAMPAIGN__W7__INTERACTION_DATE');
const row = {customer:{id:'123',currencyCode:'TRY',timeZone:'Europe/Istanbul'},campaign:{id:'10',advertisingChannelType:'SEARCH'},segments:{date:'2026-09-02',conversionAction:action,conversionActionName:'Purchase',conversionActionCategory:'PURCHASE'},metrics:{conversions:'0',conversionsValue:'1.25'}};
for(const dataset_type of shared.GOOGLE_ADS_ACTION_CONVERSIONS_DATASET_TYPES) for(const date_basis of ['INTERACTION_DATE','CONVERSION_DATE']) {
  const c=request.createGoogleAdsReportingJobContext({...base,dataset_type,date_basis});
  const query=buildActionConversionsQuery(c);
  assert.match(query,/segments.conversion_action IN \('customers\/123\/conversionActions\/99'\)/);
  assert.ok(!/metrics\.(clicks|cost|impressions)/.test(query));
  assert.equal(query.includes('metrics.conversions_by_conversion_date'),date_basis==='CONVERSION_DATE');
  const native={...row,adGroup:{id:'20'},adGroupCriterion:{criterionId:'30'},metrics:date_basis==='INTERACTION_DATE'?row.metrics:{}};
  const [normalized]=normalizeActionConversionRows([{results:[native]}],c);
  assert.equal(normalized.conversion_action,action);
  assert.equal(normalized.date_basis,date_basis);
  assert.equal(normalized[date_basis==='INTERACTION_DATE'?'conversions':'conversions_by_conversion_date'],date_basis==='INTERACTION_DATE'?0:null);
  assert.equal(normalized[date_basis==='INTERACTION_DATE'?'all_conversions_value':'all_conversions_value_by_conversion_date'],null);
}
assert.deepEqual(normalizeActionConversionRows([{}],context),[]);
for(const patch of [{action_resources:[]},{action_resources:[action,action]},{action_resources:['customers/999/conversionActions/99']},{date_basis:'MIXED'},{window_id:'W90'},{time_zone:'bad'},{dataset_schema_version:2}]) assert.throws(()=>request.createGoogleAdsReportingJobContext({...base,...patch}));
for(const patch of [{customer:{...row.customer,id:'999'}},{customer:{...row.customer,timeZone:'UTC'}},{campaign:{...row.campaign,advertisingChannelType:'DISPLAY'}},{segments:{...row.segments,date:'2026-09-08'}},{segments:{...row.segments,conversionAction:'customers/123/conversionActions/88'}}]) assert.throws(()=>normalizeActionConversionRows([{results:[{...row,...patch}]}],context));
assert.throws(()=>normalizeActionConversionRows([{error:{code:400}}],context));
console.log('action conversion provider contracts PASS');
const {test} = require('node:test');
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const {initializeDatabase,getDatabasePath} = load('main/storage/database.js');
const {StateRepository} = load('main/storage/state-repository.js');
const {StorageManager} = load('main/storage/storage-manager.js');
const {createProductionCollectionRuntime} = load('main/app/production-collection-runtime.js');
const {ProductionDataPackageLoader} = load('main/export/production-data-package-loader.js');
const {buildDataPackage,writeDataPackage} = load('main/export/data-package-exporter.js');
const work = process.argv[3];
const sourceId = shared.GOOGLE_ADS_SEARCH_REPORTING_SOURCE_ID;
test('native v4 Core acquisition, accepted lineage, loader and raw/normalized export preserve all grains, windows and bases', async t => {
  fs.mkdirSync(work,{recursive:true});
  const root=fs.realpathSync(fs.mkdtempSync(path.join(work,'action-')));
  const directories=Object.fromEntries(['config','data','database','browser_profiles','logs','public_downloads'].map(k=>[k,path.join(root,k)]));
  directories.app_data_root=root;directories.runs=path.join(root,'data/runs');
  Object.values(directories).forEach(dir=>fs.mkdirSync(dir,{recursive:true}));
  assert.equal(initializeDatabase(directories).status,'READY');
  let repository=new StateRepository(getDatabasePath(directories));t.after(()=>repository.close());
  const workspace=repository.createWorkspace({workspace_name:'Synthetic action conversion reporting'});
  repository.upsertSourceConnection({workspace_id:workspace.workspace_id,source_id:sourceId,credential_ref:'synthetic',safe_metadata:{customer_id:'123'}});
  const contexts=[];
  for(const dataset_type of shared.GOOGLE_ADS_ACTION_CONVERSIONS_DATASET_TYPES) for(const window_id of ['W7','W30','WP30']) for(const date_basis of ['INTERACTION_DATE','CONVERSION_DATE']) contexts.push(request.createGoogleAdsReportingJobContext({...base,dataset_type,window_id,date_basis}));
  const bytesByKey=new Map();
  const previousFetch=globalThis.fetch;t.after(()=>globalThis.fetch=previousFetch);
  globalThis.fetch=async(url,options)=>{
    if(url==='https://oauth2.googleapis.com/token') return Response.json({access_token:'synthetic',expires_in:3600});
    assert.equal(url,'https://googleads.googleapis.com/v25/customers/123/googleAds:searchStream');
    const query=JSON.parse(options.body).query;
    const c=contexts.find(c=>buildActionConversionsQuery(c)===query);
    assert.ok(c);
    const metrics=c.date_basis==='INTERACTION_DATE'?{conversions:'0',conversionsValue:'1.25'}:{conversionsByConversionDate:'2.5',allConversionsValueByConversionDate:'0'};
    const text=JSON.stringify([{results:[{...row,adGroup:{id:'20'},adGroupCriterion:{criterionId:'30'},metrics}]}]);
    // Query text is deliberately identical across these synthetic window labels; raw filenames still must differ.
    for(const match of contexts.filter(v=>buildActionConversionsQuery(v)===query)) bytesByKey.set(googleAdsReportingJobKey(match),Buffer.from(text));
    return new Response(text,{headers:{'Content-Type':'application/json'}});
  };
  const runtime=createProductionCollectionRuntime({repository,directories,credentialStore:{readCredential:async()=>JSON.stringify({client_id:'synthetic',refresh_token:'synthetic'})},googleTrendsSource:{id:'google-trends'}});
  const reserved=repository.createRunFromJobPlans({workspace_id:workspace.workspace_id,application_version:'synthetic-test',configuration_snapshot:{},job_plans:contexts.map(c=>({source_id:sourceId,job_key:googleAdsReportingJobKey(c),query_group_id:null,source_context:c}))});
  await runtime.orchestrator.runUntilBlocked(reserved.run.run_id);
  const jobs=repository.listJobs(reserved.run.run_id);
  assert.equal(jobs.length,18);assert.equal(new Set(jobs.map(j=>j.job_key)).size,18);
  for(const job of jobs){assert.equal(job.execution_status,'COMPLETED',JSON.stringify(repository.listAttempts(job.job_id)));assert.equal(job.validation_status,'VALID');const a=repository.getArtifact(job.accepted_artifact_id);assert.equal(a.artifact_state,'ACCEPTED');assert.equal(a.sha256,createHash('sha256').update(bytesByKey.get(job.job_key)).digest('hex'));}
  assert.equal(new Set(jobs.map(j=>repository.getArtifact(j.accepted_artifact_id).filename)).size,18);
  repository.close();repository=new StateRepository(getDatabasePath(directories));
  const loader=new ProductionDataPackageLoader(repository,new StorageManager(directories));
  const loaded=await loader.loadRunExport(reserved.run.run_id);
  assert.equal(loaded.datasets.length,18);assert.equal(loaded.raw.files.length,18);
  for(const file of loaded.raw.files) {
    const c=contexts.find(c=>googleAdsReportingJobKey(c)===file.job_key);
    assert.equal(file.acquisition_context.query,buildActionConversionsQuery(c));
    assert.equal(file.acquisition_context.api_version,'v25');
    assert.equal(file.acquisition_context.http_status,200);
  }
  for(const dataset of loaded.datasets){assert.equal(dataset.rows[0].conversion_action,action);assert.equal(dataset.rows[0].window_id,jobs.find(j=>j.job_id===dataset.job_id).source_context.window_id);assert.equal(dataset.provenance.raw_artifact_id,jobs.find(j=>j.job_id===dataset.job_id).accepted_artifact_id);}
  const output=path.join(root,'export');
  await writeDataPackage(output,buildDataPackage({run:loaded.snapshot.run,jobs:loaded.snapshot.jobs,datasets:loaded.datasets,mode:'ALL'}),loaded.raw);
  const evidence=JSON.parse(fs.readFileSync(path.join(output,'RAW_EVIDENCE.json')));
  assert.equal(evidence.files.length,18);
  assert.equal(JSON.parse(fs.readFileSync(path.join(output,'DATASETS.json'))).length,18);
  for(const file of evidence.files) {
    assert.deepEqual(fs.readFileSync(path.join(output,file.relative_path)),bytesByKey.get(file.job_key));
    const loadedFile=loaded.raw.files.find(raw=>raw.job_key===file.job_key);
    assert.deepEqual(file.acquisition_context,loadedFile.acquisition_context);
  }
});

test('empty and non-success native responses keep truthful NO_DATA versus rejected error evidence',async t=>{
  const {GoogleAdsSearchReportingSource}=load('main/sources/google-ads/search-reporting-source.js');
  const {GoogleAdsSearchReportingValidator}=load('main/sources/google-ads/search-reporting-validator.js');
  const root=fs.mkdtempSync(path.join(work,'responses-'));
  for(const [status,body,expected,category] of [
    [200,[{}],'NO_DATA',undefined],
    [400,{error:{status:'INVALID_ARGUMENT',details:[{'@type':'type.googleapis.com/google.ads.googleads.v25.errors.GoogleAdsFailure',errors:[{errorCode:{queryError:'PROHIBITED_SEGMENT_WITH_METRIC_IN_SELECT_OR_WHERE_CLAUSE'}}]}]}},'ERROR_NOT_DATA','UNSUPPORTED'],
    [400,{error:{status:'INVALID_ARGUMENT'}},'ERROR_NOT_DATA','HTTP_ERROR'],
    [403,{error:{status:'PERMISSION_DENIED'}},'ERROR_NOT_DATA','HTTP_ERROR'],
  ]){
    const bytes=Buffer.from(JSON.stringify(body));
    const source=new GoogleAdsSearchReportingSource('123',async()=>({status,body,raw_body:bytes}));
    const result=await source.collect({source_id:sourceId,source_context:context,job_key:googleAdsReportingJobKey(context)});
    assert.equal(result.result_type,'ARTIFACT_PRODUCED');assert.deepEqual(result.bytes,bytes);
    assert.equal(result.acquisition_metadata?.provider_failure_category,category);
    assert.equal(result.acquisition_metadata.query,buildActionConversionsQuery(context));
    assert.equal(result.acquisition_metadata.api_version,'v25');
    assert.equal(result.acquisition_metadata.http_status,status);
    const filename=path.join(root,`${status}-${category}.json`);fs.writeFileSync(filename,bytes);
    const decision=await new GoogleAdsSearchReportingValidator().validate({run:{run_id:'r'},job:{source_id:sourceId,run_id:'r',job_id:'j',job_key:googleAdsReportingJobKey(context)},attempt:{job_id:'j',attempt_number:1},artifact:{source_id:sourceId,run_id:'r',job_id:'j',attempt_number:1},source_context:context,absolute_path:filename,acquisition_metadata:result.acquisition_metadata});
    assert.equal(decision.validation_status,expected);
    if(category==='UNSUPPORTED')assert.match(decision.findings[0].message,/UNSUPPORTED/);
    assert.deepEqual(fs.readFileSync(filename),bytes);
  }
});

test('Core persists rejected unsupported/raw HTTP evidence alongside independently accepted NO_DATA and exports only acceptance',async t=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(work,'errors-')));
  const directories=Object.fromEntries(['config','data','database','browser_profiles','logs','public_downloads'].map(k=>[k,path.join(root,k)]));
  directories.app_data_root=root;directories.runs=path.join(root,'data/runs');
  Object.values(directories).forEach(dir=>fs.mkdirSync(dir,{recursive:true}));
  assert.equal(initializeDatabase(directories).status,'READY');
  const repository=new StateRepository(getDatabasePath(directories));t.after(()=>repository.close());
  const workspace=repository.createWorkspace({workspace_name:'Synthetic rejected response evidence'});
  repository.upsertSourceConnection({workspace_id:workspace.workspace_id,source_id:sourceId,credential_ref:'synthetic',safe_metadata:{customer_id:'123'}});
  const nativeError=JSON.stringify({error:{status:'INVALID_ARGUMENT',details:[{'@type':'type.googleapis.com/google.ads.googleads.v25.errors.GoogleAdsFailure',errors:[{errorCode:{queryError:'PROHIBITED_SEGMENT_WITH_METRIC_IN_SELECT_OR_WHERE_CLAUSE'}}]}]}});
  const previousFetch=globalThis.fetch;t.after(()=>globalThis.fetch=previousFetch);
  let calls=0;
  globalThis.fetch=async(url)=>{
    if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'synthetic',expires_in:3600});
    assert.equal(url,'https://googleads.googleapis.com/v25/customers/123/googleAds:searchStream');
    return ++calls===1?new Response('[{}]',{status:200,headers:{'Content-Type':'application/json'}}):new Response(nativeError,{status:400,headers:{'Content-Type':'application/json'}});
  };
  const contexts=['W7','W30'].map(window_id=>request.createGoogleAdsReportingJobContext({...base,window_id}));
  const reserved=repository.createRunFromJobPlans({workspace_id:workspace.workspace_id,application_version:'synthetic-test',configuration_snapshot:{},job_plans:contexts.map(c=>({source_id:sourceId,job_key:googleAdsReportingJobKey(c),query_group_id:null,source_context:c}))});
  const runtime=createProductionCollectionRuntime({repository,directories,credentialStore:{readCredential:async()=>JSON.stringify({client_id:'synthetic',refresh_token:'synthetic'})},googleTrendsSource:{id:'google-trends'}});
  await runtime.orchestrator.runUntilBlocked(reserved.run.run_id);
  assert.equal(calls,2,'No fallback request may remove action segmentation');
  const [empty,rejected]=repository.listJobs(reserved.run.run_id);
  assert.equal(empty.validation_status,'NO_DATA');assert.ok(empty.accepted_artifact_id);
  assert.equal(rejected.validation_status,'ERROR_NOT_DATA');assert.equal(rejected.accepted_artifact_id,null);
  const attempt=repository.listAttempts(rejected.job_id)[0];
  const artifact=repository.getArtifact(attempt.candidate_artifact_id);
  assert.equal(artifact.artifact_state,'REJECTED');
  const storage=new StorageManager(directories);
  assert.equal(fs.readFileSync(storage.resolveRunRelativePath(reserved.run.run_id,artifact.relative_path),'utf8'),nativeError);
  const validation=repository.getValidationSummary(attempt.validation_id);
  assert.match(fs.readFileSync(storage.resolveRunRelativePath(reserved.run.run_id,validation.validation_json_path),'utf8'),/UNSUPPORTED/);
  const loader=new ProductionDataPackageLoader(repository,storage);
  const loaded=await loader.loadRunExport(reserved.run.run_id);
  assert.equal(loaded.datasets.length,1);assert.deepEqual(loaded.datasets[0].rows,[]);
  assert.equal(loaded.raw.files.length,1);assert.equal(loaded.raw.files[0].validation_status,'NO_DATA');
  assert.equal(loaded.raw.jobs.length,2);assert.equal(loaded.raw.jobs[1].accepted_artifact_id,null);
});

test('normalizer rejects missing grain, duplicate identities, invalid date/metrics, without fabricating missing observations',()=>{
  const adContext=request.createGoogleAdsReportingJobContext({...base,dataset_type:'ACTION_CONVERSIONS_AD_GROUP'});
  assert.throws(()=>normalizeActionConversionRows([{results:[row]}],adContext),/adGroup/);
  assert.throws(()=>normalizeActionConversionRows([{results:[row,row]}],context),/Duplicate/);
  assert.throws(()=>normalizeActionConversionRows([{results:[{...row,segments:{...row.segments,date:'2026-02-30'}}]}],context),/calendar/);
  assert.throws(()=>normalizeActionConversionRows([{results:[{...row,metrics:{conversions:'bad'}}]}],context),/numeric/);
  const [missing]=normalizeActionConversionRows([{results:[{...row,metrics:undefined}]}],context);
  assert.equal(missing.conversions,null);assert.equal(missing.all_conversions,null);
});


test('timezone aliases match frozen canonical proof while preserving the provider observation',()=>{
  const c=request.createGoogleAdsReportingJobContext({...base,time_zone:'America/New_York'});
  const [normalized]=normalizeActionConversionRows([{results:[{...row,customer:{...row.customer,timeZone:'US/Eastern'}}]}],c);
  assert.equal(normalized.time_zone,'US/Eastern');
});

test('explicit opposite-date-basis metrics are rejected while absent selected metrics remain null',()=>{
  const interactionFields=['conversions','conversionsValue','allConversions','allConversionsValue'];
  for(const date_basis of ['INTERACTION_DATE','CONVERSION_DATE']) {
    const c=request.createGoogleAdsReportingJobContext({...base,date_basis});
    const oppositeFields=interactionFields.map(field=>date_basis==='INTERACTION_DATE'?`${field}ByConversionDate`:field);
    for(const field of oppositeFields) {
      assert.throws(()=>normalizeActionConversionRows([{results:[{...row,metrics:{[field]:0}}]}],c),/date basis/);
    }
    const [normalized]=normalizeActionConversionRows([{results:[{...row,metrics:{}}]}],c);
    assert.equal(normalized[date_basis==='INTERACTION_DATE'?'conversions':'conversions_by_conversion_date'],null);
  }
});

test('protobuf-omitted action name/category remain null while present adjuncts must be nonempty strings',()=>{
  const segments={date:row.segments.date,conversionAction:action};
  const [normalized]=normalizeActionConversionRows([{results:[{...row,segments}]}],context);
  assert.equal(normalized.conversion_action_name,null);
  assert.equal(normalized.conversion_action_category,null);
  for(const field of ['conversionActionName','conversionActionCategory']) {
    assert.throws(()=>normalizeActionConversionRows([{results:[{...row,segments:{...segments,[field]:''}}]}],context),/non-empty/);
  }
});
