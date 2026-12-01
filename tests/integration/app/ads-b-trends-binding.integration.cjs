const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const ordersFile = (() => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adsb-orders-')); const file = path.join(dir, 'orders.csv'); fs.writeFileSync(file, 'order;amount\r\n1;2\r\n'); return file; })();
const { DesktopMultiSourceController } = require(path.join(process.argv[2], 'main/app/desktop-multisource-controller.js'));
const terms = [
 ['saksı çiçeği','salon çiçeği','salon bitkisi','ev bitkisi','saksılı bitki'],
 ['starliçe','deve tabanı','antoryum','paşa kılıcı','para ağacı'],
 ['starliçe','deve tabanı','monstera','cennet kuşu çiçeği','strelitzia'],
 ['yucca','ficus','kauçuk çiçeği','yuka çiçeği','kauçuk bitkisi'],
 ['büyük salon bitkileri','gölge seven bitkiler','yatak odası bitkileri','ofis bitkileri','banyo bitkileri'],
];
const ids = ['GT01','GT02','GT03','GT04','GT05'];
const defaults = ids.map((query_group_id,i)=>({query_group_id,query_group_name:query_group_id,queries:[...terms[i]].reverse()}));
function fixture() {
 const marker={id:'BITKIMARK_ADS_B_V1',preset_id:'ads-b'};
 const source={included:true,task_id:'google-trends-interest-over-time',date_policy:'TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY',query_group_ids:ids,query_group_binding:marker};
 const saved={preset_id:'ads-b',preset_name:'Bitkimark-Ads Finalize',workspace_id:'ws',reusable_configuration:{sources:{'google-trends':source}}};
 const records=new Map([[saved.preset_id,saved]]);
 let reservations=0;
 const repository={getWorkspace:()=>({workspace_id:'ws',workspace_name:'Synthetic'}),getSavedCollectionPreset:(_ws,id)=>records.get(id)??null,
 createSavedCollectionPreset:input=>{const p={...structuredClone(input),preset_id:`copy-${records.size}`};records.set(p.preset_id,p);return p;},
 listSourceConnections:()=>[],reserveRunFromJobPlans:()=>{reservations++;throw new Error('REACHED_RESERVATION');}};
 const controller=new DesktopMultiSourceController({repository,application_version:'test',google_trends_query_groups:defaults,
 readiness:{getReadiness:async()=>({readiness_status:'READY'})},now:()=>new Date('2026-10-27T12:00:00Z')});
 const draft={workspace_id:'ws',origin:{kind:'SAVED_PRESET',preset_id:'ads-b'},source_cards:[],reusable_configuration:structuredClone(saved.reusable_configuration)};
 return {controller,saved,draft,records,reservations:()=>reservations};
}
test('only bound Ads B resolves the exact ordered terms and unchanged rolling settings',async()=>{
 const f=fixture(),r=await f.controller.reviewDraft(f.draft);assert.ok(r.reviewed_draft);
 const c=r.reviewed_draft.resolved_configuration;
 assert.deepEqual(c.selected_query_groups.map(g=>g.query_group_id),ids);
 assert.deepEqual(c.selected_query_groups.map(g=>g.queries),terms);
 assert.deepEqual([c.country_code,c.search_type,c.selection_type,c.category_name,c.requested_date_start,c.requested_date_end],['TR','WEB_SEARCH','SEARCH_TERM','All Categories','2024-10-27','2026-10-26']);
 await assert.rejects(f.controller.startDraft(r.reviewed_draft),/REACHED_RESERVATION/);assert.equal(f.reservations(),1);
});
test('unbound presets retain shared terms and inline text stays ignored',async()=>{
 const f=fixture();delete f.draft.reusable_configuration.sources['google-trends'].query_group_binding;
 f.draft.origin={kind:'BLANK'};f.draft.reusable_configuration.sources['google-trends'].query_groups=terms;
 const r=await f.controller.reviewDraft(f.draft);assert.deepEqual(r.reviewed_draft.resolved_configuration.selected_query_groups,defaults);
});
test('unpersisted binding, different IDs and unknown version fail closed',async()=>{
 for(const mutate of [f=>f.draft.origin.preset_id='other',f=>f.saved.reusable_configuration.sources['google-trends'].query_group_binding={id:'UNKNOWN'},f=>f.draft.reusable_configuration.sources['google-trends'].query_group_ids=['GT01'],f=>f.draft.reusable_configuration.sources['google-trends'].query_group_binding.id='UNKNOWN']){
  const f=fixture();mutate(f);const r=await f.controller.reviewDraft(f.draft);assert.equal(r.can_start,false);assert.equal(f.reservations(),0);
 }
});
test('changed reviewed terms and removed persisted binding reject Start before reservation',async()=>{
 for(const change of ['terms','binding']){
  const f=fixture(),r=await f.controller.reviewDraft(f.draft);
  if(change==='terms')r.reviewed_draft.resolved_configuration.sources['google-trends'].query_groups[0].queries.reverse();
  else delete f.saved.reusable_configuration.sources['google-trends'].query_group_binding;
  await assert.rejects(f.controller.startDraft(r.reviewed_draft),/scope changed|invalid|Review again/);assert.equal(f.reservations(),0);
 }
});
test('multi-source preset keeps approved Trends jobs and verifies their source-local Start scope',async()=>{
 for(const change of ['none','terms','binding']){
  const f=fixture();f.draft.reusable_configuration.sources['current-orders-csv']={included:true,task_id:'current-orders-csv-import',file_path:ordersFile};
  const r=await f.controller.reviewDraft(f.draft);assert.equal(r.can_start,true);assert.equal(r.job_count,6);
  const groups=r.reviewed_draft.resolved_configuration.sources['google-trends'].query_groups;
  assert.deepEqual(groups.map(g=>g.queries),terms);
  const plans=f.controller.buildPlans(r.reviewed_draft.resolved_configuration,['google-trends']);
  assert.deepEqual(plans.map(p=>p.source_context.query_group.queries),terms);
  if(change==='terms')groups[0].queries.reverse();
  if(change==='binding')delete f.saved.reusable_configuration.sources['google-trends'].query_group_binding;
  await assert.rejects(f.controller.startDraft(r.reviewed_draft),change==='none'?/REACHED_RESERVATION/:/scope changed|invalid|Review again/);
  assert.equal(f.reservations(),change==='none'?1:0);
 }
});

test('saved duplicate/rename keeps approved terms using its own persisted Review and Start owner',async()=>{
 const f=fixture();const original=structuredClone(f.saved);
 const copy=f.controller.createPreset({workspace_id:'ws',preset_name:'Bitkimark-Ads Trends B Only',reusable_configuration:f.saved.reusable_configuration});
 assert.deepEqual(copy.reusable_configuration.sources['google-trends'].query_group_binding,{id:'BITKIMARK_ADS_B_V1'});
 const draft={...f.draft,origin:{kind:'SAVED_PRESET',preset_id:copy.preset_id},reusable_configuration:structuredClone(copy.reusable_configuration)};
 for(const name of ['Bitkimark-Ads Trends B Only','Renamed copy']){
  copy.preset_name=name;const r=await f.controller.reviewDraft(draft);assert.equal(r.can_start,true);assert.equal(r.job_count,5);
  assert.deepEqual(r.reviewed_draft.resolved_configuration.selected_query_groups.map(g=>g.queries),terms);
  assert.equal(r.reviewed_draft.resolved_configuration.sources['google-trends'].query_group_binding.preset_id,copy.preset_id);
  await assert.rejects(f.controller.startDraft(r.reviewed_draft),/REACHED_RESERVATION/);
 }
 assert.deepEqual(f.saved,original);
});
test('existing legacy copy resolves independently of its old parent and rejects forged or removed current owner',async()=>{
 const f=fixture();const copy={...structuredClone(f.saved),preset_id:'legacy-copy',preset_name:'Existing legacy duplicate'};f.records.set(copy.preset_id,copy);f.records.delete(f.saved.preset_id);
 const draft={...f.draft,origin:{kind:'SAVED_PRESET',preset_id:copy.preset_id},reusable_configuration:structuredClone(copy.reusable_configuration)};
 const r=await f.controller.reviewDraft(draft);assert.equal(r.can_start,true);assert.equal(r.job_count,5);
 await assert.rejects(f.controller.startDraft(r.reviewed_draft),/REACHED_RESERVATION/);
 const forged=structuredClone(r.reviewed_draft);forged.resolved_configuration.sources['google-trends'].query_group_binding.preset_id='missing';
 await assert.rejects(f.controller.startDraft(forged),/scope changed|invalid|Review again/);
 f.records.delete(copy.preset_id);await assert.rejects(f.controller.startDraft(r.reviewed_draft),/scope changed|invalid|Review again/);
 assert.equal(f.reservations(),1);
});
