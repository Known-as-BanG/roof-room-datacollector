const assert=require('node:assert/strict'),path=require('node:path');
const{chromium}=require('playwright');
const[build,url]=process.argv.slice(2);
const{DesktopMultiSourceController}=require(path.join(build,'main/app/desktop-multisource-controller.js'));
const terms=require('../../fixtures/recovery/finalize-presets.json')[1].configuration.sources['google-trends'].query_groups;
const hidden=['google-ads-search-reporting','google-ads-configuration','google-ads-search-terms','google-ads-change-history'];
const workspace={workspace_id:'ws',workspace_name:'Synthetic duplicate check'};
const original={workspace_id:'ws',preset_id:'original',preset_name:'Bitkimark-Ads Finalize',created_at:'2026-10-27T10:00:00Z',updated_at:'2026-10-27T10:00:00Z',reusable_configuration:{sources:{
 ...Object.fromEntries(hidden.map(id=>[id,{included:true,task_id:`saved-native-${id}`,preserve:['original','native','scope']}])),
 'google-trends':{included:true,task_id:'google-trends-interest-over-time',date_policy:'TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY',query_group_ids:terms.map(g=>g.query_group_id),query_group_binding:{id:'BITKIMARK_ADS_B_V1',preset_id:'original'}},
 'google-keyword-planner':{included:false,task_id:'keyword-planner-historical-metrics',groups:[{group_id:'KWP189',group_name:'Retained',keywords:Array.from({length:189},(_,i)=>`saved keyword ${i}`)}]},
 'current-orders-csv':{included:false,task_id:'current-orders-csv-import',accepted_import_artifact_id:'retained-orders-reference'},
}}};
let presets=[structuredClone(original)],lastReview;
const repository={getWorkspace:()=>workspace,listWorkspaces:()=>[workspace],listSourceConnections:()=>[],listRuns:()=>[],getLastRunSettings:()=>null,
 getSavedCollectionPreset:(_ws,id)=>presets.find(p=>p.preset_id===id),listSavedCollectionPresets:()=>presets,
 createSavedCollectionPreset:input=>{const p={...structuredClone(input),preset_id:`copy-${presets.length}`,created_at:'2026-10-27T10:00:00Z',updated_at:'2026-10-27T10:00:00Z'};presets.push(p);return p;},
 updateSavedCollectionPreset:input=>{const i=presets.findIndex(p=>p.preset_id===input.preset_id);presets[i]={...presets[i],...structuredClone(input)};return presets[i];}};
const controller=new DesktopMultiSourceController({repository,application_version:'synthetic',google_trends_query_groups:terms.map(g=>({...g,queries:[...g.queries].reverse()})),readiness:{getReadiness:async()=>({readiness_status:'READY'})},now:()=>new Date('2026-10-27T12:00:00Z')});
(async()=>{
 const browser=await chromium.launch({headless:true});let page;try{
 page=await browser.newPage();page.setDefaultTimeout(8000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>route.request().url().startsWith(url)||route.request().url().startsWith('data:')?route.continue():route.abort());
 await page.exposeBinding('qaPresets',()=>presets);await page.exposeBinding('qaDraft',(_s,input)=>controller.createDraft(input));
 await page.exposeBinding('qaCreate',(_s,input)=>controller.createPreset(input));await page.exposeBinding('qaUpdate',(_s,input)=>controller.updatePreset(input));
 await page.exposeBinding('qaReview',async(_s,draft)=>{lastReview=await controller.reviewDraft(draft);return lastReview;});
 await page.addInitScript(({workspace,terms})=>{const forbidden=async()=>{throw Error('No provider, Run, import or export is permitted')};window.roofroom={
 getApplicationInfo:async()=>({version:'synthetic'}),getBootstrapStatus:async()=>({query_config:{status:'READY',config:{groups:terms}},source_registry:{status:'READY',sources:[]},database:{status:'READY'}}),
 getDesktopWorkspaces:async()=>({workspaces:[workspace],selected_workspace_id:'ws',connections:[]}),getDesktopWorkspaceConnections:async()=>[],getGoogleProviderConfigurationStatus:async()=>({oauth_application_status:'CONFIGURED'}),
 getDesktopPresets:()=>window.qaPresets(),createDesktopDraft:input=>window.qaDraft(input),createDesktopPreset:input=>window.qaCreate(input),updateDesktopPreset:input=>window.qaUpdate(input),reviewDesktopDraft:input=>window.qaReview(input),
 listDesktopRuns:async()=>[],startDesktopDraft:forbidden,selectDesktopInputFile:forbidden};},{workspace,terms});
 await page.goto(url,{waitUntil:'networkidle'});await page.getByRole('button',{name:'COLLECTIONS',exact:true}).click();
 await page.locator('.rr-collection-row',{hasText:'Bitkimark-Ads Finalize'}).click();
 const editor=page.getByTestId('preset-editor');await editor.getByLabel('Edit preset name').waitFor();
 await editor.getByRole('button',{name:'Add or remove datasets',exact:true}).click();
 await editor.getByRole('button',{name:/^[▾▸] Keyword Planner/}).evaluate(el=>el.getAttribute('aria-expanded')=='true'?null:el.click());
 assert.equal(await editor.getByRole('checkbox',{name:/^Keyword Planner — Historical Metrics/}).isChecked(),false,'Disabled stored source must not appear enabled');
 for(const id of hidden)await editor.getByTestId(`preset-saved-source-${id}`).getByRole('checkbox').waitFor();
 await editor.getByRole('button',{name:'Duplicate',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('[aria-label="Edit preset name"]')?.value==='Bitkimark-Ads Finalize copy');
 for(const id of hidden)await editor.getByTestId(`preset-saved-source-${id}`).getByRole('checkbox').uncheck();
 await editor.getByLabel('Edit preset name').fill('Bitkimark-Ads Trends B Only');
 await editor.getByRole('button',{name:'Save Changes',exact:true}).click();
 await page.getByText('Preset updated: Bitkimark-Ads Trends B Only',{exact:true}).waitFor();
 await editor.getByRole('button',{name:'Review Preset',exact:true}).click();
 await editor.getByTestId('preset-review').getByText('1 sources · 5 jobs',{exact:true}).waitFor();
 assert.equal(lastReview.can_start,true);assert.deepEqual(lastReview.reviewed_draft.resolved_configuration.selected_query_groups.map(g=>g.queries),terms.map(g=>g.queries));
 assert.equal(lastReview.reviewed_draft.resolved_configuration.sources['google-trends'].query_group_binding.preset_id,'copy-1');
 const saved=presets.find(p=>p.preset_id==='copy-1');assert.deepEqual(Object.entries(saved.reusable_configuration.sources).filter(([,v])=>v.included).map(([id])=>id),['google-trends']);
 for(const id of hidden)assert.deepEqual(saved.reusable_configuration.sources[id],{...original.reusable_configuration.sources[id],included:false});
 for(const id of ['google-keyword-planner','current-orders-csv'])assert.deepEqual(saved.reusable_configuration.sources[id],original.reusable_configuration.sources[id]);
 await editor.getByRole('button',{name:'Duplicate',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('[aria-label="Edit preset name"]')?.value==='Bitkimark-Ads Trends B Only copy');
 await editor.getByRole('button',{name:'Review Preset',exact:true}).click();
 await editor.getByTestId('preset-review').getByText('1 sources · 5 jobs',{exact:true}).waitFor();
 assert.equal(lastReview.can_start,true);assert.deepEqual(presets[0],original);assert.deepEqual(errors,[]);
 console.log('PASS real renderer: all saved sources visible, selections survive Save/Duplicate, exact approved five-Job Review, original/KWP/orders preserved; no Run/provider');
 }catch(error){console.error('RENDERER DIAGNOSTIC',await page?.locator('body').innerText());throw error}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
