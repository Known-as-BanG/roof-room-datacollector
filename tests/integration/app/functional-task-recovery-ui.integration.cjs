const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const [build,url]=process.argv.slice(2);
// Review checks that a chosen file exists, so the synthetic orders file is a real disposable file.
const ordersFile=path.join(require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(),'rr-orders-')),'anonymized-orders.csv');
require('node:fs').writeFileSync(ordersFile,'order_id,total\n1,10\n');
const {DesktopMultiSourceController}=require(path.join(build,'main/app/desktop-multisource-controller.js'));
const {DESKTOP_TASK_CATALOG}=require(path.join(build,'desktop-task-catalog.js'));
const workspace={workspace_id:'ws',workspace_name:'Synthetic recovery'};
const source='current-orders-csv';
const run={run_id:'orders-run',workspace_id:'ws',run_status:'COMPLETED',created_at:'2026-10-25T10:00:00.000Z',started_at:'2026-10-25T10:00:00.000Z',completed_at:'2026-10-25T10:00:01.000Z',application_version:'synthetic',selected_sources:[source],configuration_snapshot:{sources:{[source]:{included:true,task_id:'current-orders-csv-import'}}}};
const job={run_id:run.run_id,job_id:'orders-job',source_id:source,job_key:'current-orders-csv',created_at:'2026-10-25T10:00:00.000Z',started_at:'2026-10-25T10:00:00.000Z',completed_at:'2026-10-25T10:00:01.000Z',execution_status:'COMPLETED',validation_status:'VALID',accepted_artifact_id:'orders-raw',source_context:{task_id:'current-orders-csv-import'}};
const artifact={artifact_id:'orders-raw',run_id:run.run_id,job_id:job.job_id,source_id:source,artifact_kind:'RAW_SOURCE_FILE',artifact_state:'ACCEPTED',sha256:'a'.repeat(64)};
let presets=[{workspace_id:'ws',preset_id:'kwp',preset_name:'Saved keyword input',updated_at:'2026-10-25T10:00:00.000Z',reusable_configuration:{sources:{'google-keyword-planner':{included:true,task_id:'keyword-planner-historical-metrics',groups:[{group_id:'KWP-SAVED',group_name:'Saved group',keywords:['plant fixture']} ]}}}}];
const connections=['google-ads-search-terms','google-keyword-planner','google-search-console-query-page'].map(source_id=>({source_id,workspace_id:'ws',credential_ref:'synthetic',safe_metadata:{customer_id:'1234567890',site_url:'https://bitkimark.com/'},customer_id:'1234567890',site_url:'https://bitkimark.com/'}));
let lastReview=null,lastCreate=null,lastUpdate=null;
const repository={getWorkspace:()=>workspace,listWorkspaces:()=>[workspace],listSourceConnections:()=>connections,
 getRun:()=>run,listJobs:()=>[job],getArtifact:id=>id===artifact.artifact_id?artifact:null,
 getSavedCollectionPreset:(_ws,id)=>presets.find(p=>p.preset_id===id),listSavedCollectionPresets:()=>presets,getLastRunSettings:()=>null,
 updateSavedCollectionPreset:input=>{lastUpdate=structuredClone(input);const index=presets.findIndex(p=>p.preset_id===input.preset_id);presets[index]={...presets[index],...structuredClone(input)};return presets[index];},
 createSavedCollectionPreset:input=>{lastCreate=structuredClone(input);const created={...input,preset_id:'created',created_at:'2026-10-26T10:00:00.000Z',updated_at:'2026-10-26T10:00:00.000Z'};presets.push(created);return created;}};
const controller=new DesktopMultiSourceController({repository,application_version:'synthetic',now:()=>new Date('2026-10-26T12:00:00.000Z'),readiness:{getReadiness:async(_ws,id)=>({readiness_status:['ikas-products','google-keyword-planner-csv',source].includes(id)?'FILE_REQUIRED':'READY'})}});
async function main(){
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();page.on('dialog',dialog=>dialog.accept());const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.request().url().startsWith(url)||route.request().url().startsWith('data:')?route.continue():route.abort());
  await page.exposeBinding('qaDraft',(_s,input)=>controller.createDraft(input));
  await page.exposeBinding('qaReview',async(_s,draft)=>{lastReview=await controller.reviewDraft(draft);return lastReview;});
  await page.exposeBinding('qaPresets',()=>presets);
  await page.exposeBinding('qaCreate',(_s,input)=>controller.createPreset(input));
  await page.exposeBinding('qaUpdate',(_s,input)=>controller.updatePreset(input));
  await page.addInitScript(({workspace,connections,run,job,ordersFile})=>{
   const forbidden=async()=>{throw Error('Provider, Start, import and export actions are forbidden in renderer recovery checks');};
   window.roofroom={getApplicationInfo:async()=>({version:'synthetic'}),getBootstrapStatus:async()=>({query_config:{status:'READY',config:{groups:[]}},source_registry:{status:'READY',sources:[]},database:{status:'READY'}}),
    getDesktopWorkspaces:async()=>({workspaces:[workspace],selected_workspace_id:'ws',connections:[]}),getDesktopWorkspaceConnections:async()=>connections,
    getDesktopPresets:()=>window.qaPresets(),createDesktopPreset:input=>window.qaCreate(input),updateDesktopPreset:input=>window.qaUpdate(input),
    getGoogleProviderConfigurationStatus:async()=>({oauth_application_status:'CONFIGURED'}),
    createDesktopDraft:input=>window.qaDraft(input),reviewDesktopDraft:draft=>window.qaReview(draft),startDesktopDraft:forbidden,
    listDesktopRuns:async()=>[run],getDesktopRunState:async()=>({run,jobs:[job],completed_jobs:1,failed_jobs:0,can_resume:false,can_retry:false,can_cancel:false}),
    selectDesktopInputFile:async input=>{window.__selectedInput=input;return {canceled:false,file_path:ordersFile,file_name:'anonymized-orders.csv',file_size_bytes:100,file_type:'CSV'};}};
  },{workspace,connections,run,job,ordersFile});
  await page.goto(url,{waitUntil:'networkidle'});
  const draft=await controller.createDraft({workspace_id:'ws',origin:{kind:'BLANK'}});
  await page.getByText(`${draft.source_cards.filter(c=>c.readiness_status==='READY').length} ready`,{exact:true}).waitFor({timeout:8000}).catch(async error=>{console.error('RECOVERY UI DIAGNOSTIC',JSON.stringify({errors,body:await page.locator('body').innerText()}));throw error;});
  await page.getByText('3 need import',{exact:true}).waitFor();
  await page.getByRole('button',{name:'ADVANCED',exact:true}).click();
  assert.equal(await page.getByTestId('task-card').count(),DESKTOP_TASK_CATALOG.length);
  assert.equal(await page.getByTestId('task-card').filter({has:page.getByText('Google Ads — Search Terms',{exact:true})}).count(),1);
  await page.getByTestId('task-card').filter({hasText:'Keyword Planner — Historical Metrics'}).click();
  await page.waitForFunction(()=>document.querySelector('[aria-label="Keyword group 1 ID"]')?.value==='KWP-SAVED');
  assert.equal(await page.getByLabel('Keyword group 1 ID',{exact:true}).inputValue(),'KWP-SAVED');
  assert.equal(await page.getByLabel('Keyword group 1 keywords',{exact:true}).inputValue(),'plant fixture');
  await page.getByRole('button',{name:'ADVANCED',exact:true}).click();
  await page.getByTestId('task-card').filter({has:page.getByText('Google Ads — Search Terms',{exact:true})}).click();
  await page.getByLabel('Search Terms customer account').selectOption('1234567890');
  await page.getByLabel('Search Terms date mode').selectOption('EXPLICIT');
  await page.getByLabel('Search Terms requested start').fill('2026-10-01');
  await page.getByLabel('Search Terms requested end').fill('2026-10-07');
  await page.getByRole('button',{name:'Review Quick Run',exact:true}).click();
  await page.getByRole('button',{name:'Start Run',exact:true}).waitFor();
  assert.equal(lastReview.can_start,true);
  assert.equal(lastReview.reviewed_draft.resolved_configuration.sources['google-ads-search-terms'].jobs[0].requested_date_start,'2026-10-01');
  await page.getByRole('button',{name:'ADVANCED',exact:true}).click();
  await page.getByTestId('task-card').filter({hasText:'Güncel Siparişler CSV'}).click();
  await page.getByRole('button',{name:'Select Orders CSV',exact:true}).first().click();
  assert.deepEqual(await page.evaluate(()=>window.__selectedInput),{input_kind:'CURRENT_ORDERS_CSV'});
  await page.getByRole('button',{name:'Review Quick Run',exact:true}).click();
  await page.getByRole('button',{name:'Start Run',exact:true}).waitFor();
  assert.equal(lastReview.can_start,true,JSON.stringify(lastReview.planning_blocking_reasons));assert.equal(lastReview.job_count,1);
  assert.ok(lastReview.reviewed_draft);
  assert.equal(await page.getByRole('button',{name:'Start Run',exact:true}).isEnabled(),true);
  await page.getByRole('button',{name:'Back to Task',exact:true}).click();
  await page.getByLabel('Accepted orders import').selectOption('orders-raw');
  await page.getByRole('button',{name:'Review Quick Run',exact:true}).click();
  await page.getByRole('button',{name:'Start Run',exact:true}).waitFor();
  assert.equal(lastReview.can_start,true);
  // Collections: the accepted orders import is chosen in the collection editor and saved as a reference.
  await page.getByRole('button',{name:'COLLECTIONS',exact:true}).click();
  await page.getByRole('button',{name:'New collection',exact:true}).click();
  const form=page.getByTestId('new-preset');
  await form.getByLabel('New preset name').fill('Accepted orders');
  await form.getByRole('button',{name:/^[▾▸] Güncel Siparişler CSV/}).evaluate(el=>el.getAttribute('aria-expanded')==='true'?null:el.click());
  await form.getByRole('checkbox',{name:'Güncel Siparişler CSV'}).check();
  await form.getByRole('button',{name:'Create Preset',exact:true}).click();
  const editor=page.getByTestId('preset-editor');
  await editor.getByLabel('Edit preset name').waitFor();
  await editor.getByLabel('Accepted orders import').selectOption('orders-raw');
  await editor.getByRole('button',{name:'Save Changes',exact:true}).click();
  await page.waitForFunction(()=>document.body.innerText.includes('Preset updated'));
  assert.equal(lastUpdate.reusable_configuration.sources[source].accepted_import_artifact_id,'orders-raw');
  assert.deepEqual(errors,[]);
  console.log('PASS RECOVERY-UI: evaluated HOME counts, distinct catalog, saved Keyword Planner hydration, consolidated Search Terms explicit Review, native CSV selection and accepted preset reference');
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
