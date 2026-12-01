const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const [build, work] = process.argv.slice(2);
const load = (name) => require(path.join(build, 'main/sources/google-analytics-4', name + '.js'));
const { collectGoogleAnalytics4Raw } = load('google-analytics-4-request');
const { normalizeGoogleAnalytics4Rows } = load('google-analytics-4-parser');
const { requireRawBundle, GoogleAnalytics4Validator } = load('google-analytics-4-validator');
const { GoogleAnalytics4Source } = load('google-analytics-4-source');
const { inspectGoogleAnalytics4ContentFields } = load('google-analytics-4-field-inspector');
const metrics = ['activeUsers','sessions','engagedSessions','engagementRate','keyEvents','itemViewEvents','addToCarts','checkouts','ecommercePurchases','transactions','purchaseRevenue','totalUsers','userEngagementDuration'];
const types = metrics.map((name) => name === 'engagementRate' || name === 'keyEvents' ? 'TYPE_FLOAT' : name === 'purchaseRevenue' ? 'TYPE_CURRENCY' : name === 'userEngagementDuration' ? 'TYPE_SECONDS' : 'TYPE_INTEGER');
const context = { dataset_type: 'GA4_CONTENT_PERFORMANCE', property_id: '123456789', start_date: '2026-07-01', end_date: '2026-07-31' };
const sourceContext = { run_id: 'run', job_id: 'job', attempt_id: 'attempt', attempt_number: 1, source_id: 'google-analytics-4', job_key: context.dataset_type, query_group_id: null, requested_configuration: null, source_context: context };
const values = { '/a': ['0','2','1','0.5','0','3','0','0','0','0','12.34','4','9.5'], '/b': ['3','4','2','0.5','1','4','1','0','0','0','0','5','12'] };
function response(request, keys = ['/a','/b'], rowCount = keys.length) {
  const body = { dimensionHeaders: [{name:'landingPage'}], metricHeaders: request.body.metrics.map(({name})=>({name,type:types[metrics.indexOf(name)] ?? 'TYPE_INTEGER'})), rows: keys.map(key=>({dimensionValues:[{value:key}],metricValues:request.body.metrics.map(({name})=>({value:values[key][metrics.indexOf(name)]}))})), rowCount, metadata: { currencyCode: 'TRY', timeZone: 'Europe/Istanbul' } };
  return { status:200, body, raw_body:new TextEncoder().encode(' '+JSON.stringify(body)+'\n') };
}
async function collected(responder) {
  const calls=[];
  const bundle=await collectGoogleAnalytics4Raw(context,async request=>{calls.push(structuredClone(request));return responder ? responder(request,calls.length-1) : response(request,request.body.metrics[0].name==='activeUsers'?['/a','/b']:['/b','/a']);});
  return {bundle,calls};
}
function validationContext(file) {
 return {run:{run_id:'run'},job:{run_id:'run',job_id:'job',source_id:'google-analytics-4',job_key:context.dataset_type},attempt:{job_id:'job',attempt_number:1},artifact:{run_id:'run',job_id:'job',source_id:'google-analytics-4',attempt_number:1},source_context:context,absolute_path:file};
}
let failures=0,passed=0;
async function test(name,fn){try{await fn();passed++;console.log('PASS '+name);}catch(e){failures++;console.error('FAIL '+name+': '+e.message);}}
(async()=>{
 await test('13 metrics are bounded and preserve every metric, frozen context and native bytes',async()=>{
  const {bundle,calls}=await collected();
  assert.deepEqual(calls.map(r=>r.body.metrics.length),[10,3]);
  assert.deepEqual(calls.flatMap(r=>r.body.metrics.map(m=>m.name)),metrics);
  assert.deepEqual(calls[1].body,{...calls[0].body,metrics:metrics.slice(10).map(name=>({name}))});
  assert.equal(bundle.bundle_schema_version,3);assert.deepEqual(bundle.request.metric_groups,[metrics.slice(0,10),metrics.slice(10)]);
  assert.deepEqual(bundle.pages.map(p=>[p.metric_group_index,p.offset]),[[0,0],[1,0]]);
  assert.equal(bundle.pages[0].raw_body_text,new TextDecoder().decode(response(calls[0]).raw_body));
  assert.equal(requireRawBundle(bundle,context).row_count,2);
 });
 await test('dynamic partition supports 8,10,13,20,21,35 and rejects invalid configurations',()=>{
  const file=path.join(build,'main/sources/google-analytics-4/google-analytics-4-content-contract.js');
  assert.ok(fs.existsSync(file),'source-owned metric contract must exist');
  const {partitionContentMetrics}=require(file);
  for(const[n,want]of [[8,[8]],[10,[10]],[13,[10,3]],[20,[10,10]],[21,[10,10,1]],[35,[10,10,10,5]]]){
   const input=Array.from({length:n},(_,i)=>({name:'metric'+i})),groups=partitionContentMetrics(input);
   assert.deepEqual(groups.map(g=>g.length),want);assert.deepEqual(groups.flat(),input);
  }
  for(const bad of [[],null,[{name:''}],[{name:'x'},{name:'x'}],[{name:' x'}],[{}]])assert.throws(()=>partitionContentMetrics(bad),/metric/i);
 });
 await test('actual execution follows changed configured metric counts without batching code changes',async()=>{
  const contract=load('google-analytics-4-content-contract'),original=contract.CONTENT_METRICS;
  try {
   for(const[n,want]of [[8,[8]],[10,[10]],[21,[10,10,1]],[35,[10,10,10,5]]]){
    contract.CONTENT_METRICS=Array.from({length:n},(_,i)=>({name:'metric'+i,type:'TYPE_INTEGER'}));
    const {bundle,calls}=await collected(r=>response(r,[]));
    assert.deepEqual(calls.map(r=>r.body.metrics.length),want);
    assert.deepEqual(calls.flatMap(r=>r.body.metrics.map(m=>m.name)),Array.from({length:n},(_,i)=>'metric'+i));
    assert.equal(bundle.acquisition.status,'COMPLETE');
   }
  } finally { contract.CONTENT_METRICS=original; }
 });
 await test('historical v2/v3 remain readable when a new 21-metric contract is configured',async()=>{
  const {bundle}=await collected();
  const legacy=require('../blog-writing-packs/blog-v2-ga4-fixture.cjs').metricBundle();
  const contract=load('google-analytics-4-content-contract');
  const original=contract.CONTENT_METRICS,version=contract.CONTENT_BUNDLE_SCHEMA_VERSION;
  try {
   contract.CONTENT_METRICS=[...original,...Array.from({length:8},(_,i)=>({name:'futureMetric'+i,type:'TYPE_INTEGER'}))];
   assert.equal(requireRawBundle(bundle,context).row_count,2);
   assert.equal(requireRawBundle(legacy,{...context,start_date:legacy.request.start_date,end_date:legacy.request.end_date}).row_count,1);
   assert.equal(normalizeGoogleAnalytics4Rows(context.dataset_type,bundle).rows[0].total_users,4);
   assert.equal(normalizeGoogleAnalytics4Rows(context.dataset_type,legacy).rows[0].total_users,17);
   contract.CONTENT_METRIC_SCHEMAS[4]=contract.CONTENT_METRICS;
   contract.CONTENT_BUNDLE_SCHEMA_VERSION=4;
   const future=await collected(r=>response(r,[]));
   assert.deepEqual(future.calls.map(r=>r.body.metrics.length),[10,10,1]);
   assert.equal(future.bundle.bundle_schema_version,4);
   assert.equal(requireRawBundle(future.bundle,context).row_count,0);
  } finally {
   contract.CONTENT_METRICS=original;contract.CONTENT_BUNDLE_SCHEMA_VERSION=version;
   if(contract.CONTENT_METRIC_SCHEMAS)delete contract.CONTENT_METRIC_SCHEMAS[4];
  }
 });
 await test('assembly joins reversed rows by complete dimension key without altering numbers',async()=>{
  const {bundle}=await collected();const rows=normalizeGoogleAnalytics4Rows(context.dataset_type,bundle).rows;
  assert.deepEqual(rows.map(r=>[r.landing_page,r.active_users,r.sessions,r.purchase_revenue,r.total_users,r.user_engagement_duration]),[['/a',0,2,12.34,4,9.5],['/b',3,4,0,5,12]]);
 });
 await test('each group paginates independently and all native pages remain distinct',async()=>{
  const {bundle,calls}=await collected((r)=>response(r,r.body.offset===0?['/a']:['/b'],r.body.metrics[0].name==='activeUsers'?250001:2));
  assert.deepEqual(calls.map(r=>[r.body.metrics.length,r.body.offset]),[[10,0],[10,250000],[3,0]]);
  assert.deepEqual(bundle.pages.map(p=>[p.metric_group_index,p.offset]),[[0,0],[0,250000],[1,0]]);
  const rows=normalizeGoogleAnalytics4Rows(context.dataset_type,bundle).rows;assert.equal(rows.length,2);assert.equal(rows[1].landing_page,'/b');assert.equal(rows[1].total_users,null);
  assert.throws(()=>requireRawBundle(bundle,context),/coverage|incomplete/i);
 });
 await test('missing group observations remain null and cannot validate as complete',async()=>{
  const {bundle}=await collected(r=>response(r,r.body.metrics[0].name==='activeUsers'?['/a','/b']:['/a']));
  const rows=normalizeGoogleAnalytics4Rows(context.dataset_type,bundle).rows;
  assert.equal(rows.find(r=>r.landing_page==='/b').purchase_revenue,null);
  assert.equal(rows.find(r=>r.landing_page==='/a').purchase_revenue,12.34);
  assert.throws(()=>requireRawBundle(bundle,context),/coverage|missing|incomplete/i);
 });
 await test('absent metric cells remain null with false presence while observed zero stays observed',async()=>{
  const {bundle}=await collected(r=>{
   const v=response(r);
   if(r.body.metrics[0].name==='purchaseRevenue'){
    v.body.rows[0].metricValues[1]={};
    v.body.rows[1].metricValues[1]={value:'0'};
    v.raw_body=new TextEncoder().encode(JSON.stringify(v.body));
   }
   return v;
  });
  assert.equal(requireRawBundle(bundle,context).row_count,2);
  const result=inspectGoogleAnalytics4ContentFields(new TextEncoder().encode(JSON.stringify(bundle)),context);
  assert.equal(result.rows[0].total_users,null);assert.equal(result.presence[0].total_users,false);
  assert.equal(result.rows[1].total_users,0);assert.equal(result.presence[1].total_users,true);
 });
 await test('duplicate observation keys are rejected even when values agree',async()=>{
  const {bundle}=await collected(r=>response(r,['/a','/a']));
  assert.throws(()=>requireRawBundle(bundle,context),/duplicate/i);
 });
 await test('tampered group membership, headers and missing pages fail closed',async()=>{
  const {bundle}=await collected();
  for(const mutate of [b=>b.request.metric_groups[1].reverse(),b=>b.pages.pop(),b=>b.pages[1].metric_group_index=0,b=>{const v=JSON.parse(b.pages[0].raw_body_text);v.metricHeaders[0].type='TYPE_FLOAT';b.pages[0].raw_body_text=JSON.stringify(v);},b=>b.acquisition.status='INCOMPLETE',b=>{const v=JSON.parse(b.pages[1].raw_body_text);v.metadata.currencyCode='USD';b.pages[1].raw_body_text=JSON.stringify(v);}]){
   const changed=structuredClone(bundle);mutate(changed);assert.throws(()=>requireRawBundle(changed,context));
  }
 });
 await test('all-empty groups establish NO_DATA and omitted empty rows remain compatible',async()=>{
  const {bundle}=await collected(r=>{const v=response(r,[]);delete v.body.rows;v.raw_body=new TextEncoder().encode(JSON.stringify(v.body));return v;});
  assert.equal(requireRawBundle(bundle,context).row_count,0);
  assert.deepEqual(normalizeGoogleAnalytics4Rows(context.dataset_type,bundle).rows,[]);
  const file=path.join(work,'empty.json');fs.writeFileSync(file,JSON.stringify(bundle));
  assert.equal((await new GoogleAnalytics4Validator().validate(validationContext(file))).validation_status,'NO_DATA');
 });
 await test('later HTTP or transport failure retains successful raw bytes as rejected candidate evidence',async()=>{
  for(const fail of [()=>({status:400,body:{error:{message:'secret sentinel'}}}),()=>{throw Error('secret sentinel');}]){
   let count=0,first;
   const source=new GoogleAnalytics4Source('123456789',async r=>{count++;if(count>1)return fail();first=response(r);return first;});
   const result=await source.collect(sourceContext);assert.equal(count,2);assert.equal(result.result_type,'ARTIFACT_PRODUCED');
   const partial=JSON.parse(new TextDecoder().decode(result.bytes));assert.equal(partial.acquisition.status,'INCOMPLETE');assert.equal(partial.pages.length,1);assert.equal(partial.pages[0].raw_body_text,new TextDecoder().decode(first.raw_body));
   assert.ok(!JSON.stringify(result.acquisition_metadata).includes('secret sentinel'));
   const file=path.join(work,'partial.json');fs.writeFileSync(file,JSON.stringify(partial));
   const decision=await new GoogleAnalytics4Validator().validate(validationContext(file));assert.equal(decision.validation_status,'INVALID_SCHEMA');assert.match(decision.findings[0].message,/incomplete/i);
  }
 });
 await test('group-combined field presence and metric provenance preserve Blog inspection',async()=>{
  const {bundle}=await collected();
  const result=inspectGoogleAnalytics4ContentFields(new TextEncoder().encode(JSON.stringify(bundle)),context);
  assert.equal(result.rows.length,2);assert.equal(result.presence.length,2);
  assert.equal(result.presence[0].total_users,true);assert.equal(result.presence[0].sessions,true);assert.equal(result.presence[0].average_engagement_time,true);
  assert.deepEqual(result.context.metric_headers,metrics);
 });
 console.log(`Batching: ${passed} passed, ${failures} failed`);if(failures)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
