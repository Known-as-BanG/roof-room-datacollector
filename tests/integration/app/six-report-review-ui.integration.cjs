const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const [build, output, url] = process.argv.slice(2);
const { DesktopMultiSourceController } = require(path.join(build,'main/app/desktop-multisource-controller.js'));
const source='google-ads-search-reporting';
const workspace={workspace_id:'ws_synthetic_review',workspace_name:'Synthetic Review QA',is_active:true};
const connection={source_id:source,customer_id:'1357924680',credential_status:'AVAILABLE',readiness_status:'READY'};
const preset={preset_id:'sp_synthetic_growth',workspace_id:workspace.workspace_id,preset_name:'Existing Growth',reusable_configuration:{sources:{'google-ads-search-terms':{included:true,task_id:'google-ads-search-terms-7-days',customer_id:'1357924680'}}}};
const before=JSON.stringify(preset);
let reviews=0;let blocked=false;
const repository=new Proxy({getWorkspace:()=>workspace,listSourceConnections:()=>[{...connection,safe_metadata:{customer_id:connection.customer_id}}],listRuns:()=>[],getLastRunSettings:()=>null,listSavedCollectionPresets:()=>[preset]}, {
  get(target,key){if(key in target)return target[key];return ()=>{throw Error(`Unexpected repository operation ${String(key)}`);};},
});
const controller=new DesktopMultiSourceController({repository,application_version:'synthetic-review-qa',source_order:[source],now:()=>new Date('2026-10-24T09:00:00Z'),
  readiness:{getReadiness:async()=>({readiness_status:'READY'})},load_ads_customer_metadata:async()=>{
    if(blocked)throw Error('No ACCEPTED customer metadata exists for the selected advertiser in this Workspace.');
    return [{workspace_id:workspace.workspace_id,customer_id:connection.customer_id,time_zone:'Europe/Istanbul',validation_status:'VALID',artifact_id:'synthetic_metadata',artifact_sha256:'synthetic'}];
  }});
(async()=>{
  fs.mkdirSync(output,{recursive:true});const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:1100}});page.setDefaultTimeout(8000);
    const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
    await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
    await page.exposeBinding('qaCreateDraft',(_s,input)=>controller.createDraft(input));
    await page.exposeBinding('qaReview',async(_s,draft)=>{reviews++;return controller.reviewDraft(draft);});
    await page.addInitScript(({workspace,connection,preset})=>{
      const forbidden=async()=>{throw Error('Start, preset and credential writes are forbidden in Review QA');};
      window.roofroom={getApplicationInfo:async()=>({version:'synthetic-review-qa'}),
        getBootstrapStatus:async()=>({query_config:{status:'READY',config:{groups:[]}},source_registry:{status:'READY',sources:[]},database:{status:'READY'}}),
        getDesktopWorkspaces:async()=>({workspaces:[workspace],selected_workspace_id:workspace.workspace_id,connections:[connection]}),
        getDesktopWorkspaceConnections:async()=>[connection],getDesktopPresets:async()=>[preset],listDesktopRuns:async()=>[],
        getGoogleProviderConfigurationStatus:async()=>({oauth_application_status:'CONFIGURED',ads_developer_token_status:'CONFIGURED'}),
        createDesktopDraft:input=>window.qaCreateDraft(input),reviewDesktopDraft:draft=>window.qaReview(draft),
        startDesktopDraft:forbidden,createDesktopPreset:forbidden,updateDesktopPreset:forbidden,deleteDesktopPreset:forbidden,
      };
    },{workspace,connection,preset});
    for(let i=0;;i++){try{await page.goto(url,{waitUntil:'networkidle',timeout:3000});break;}catch(e){if(i===20)throw e;await new Promise(r=>setTimeout(r,100));}}
    await page.getByRole('button',{name:'ADVANCED',exact:true}).click();
    await page.getByRole('button',{name:/Google Ads — Six SEARCH Reports 30 Days/u}).click();
    await page.screenshot({path:path.join(output,'task-detail-synthetic.png'),fullPage:true});
    await page.getByRole('button',{name:'Review Quick Run',exact:true}).click();
    await page.getByRole('heading',{name:'Six SEARCH Reports — W30',exact:true}).waitFor();
    const scope=page.getByRole('region',{name:'Six SEARCH reports scope'});
    const text=await scope.innerText();assert.ok(text.includes('1357924680'));assert.ok(text.includes('Europe/Istanbul'));assert.ok(text.includes('2026-09-24 → 2026-10-23'));assert.ok(text.includes('Schema v2'));
    assert.equal(await scope.locator('details').count(),6);
    for(const details of await scope.locator('details').all()){
      await details.locator('summary').click();const query=await details.locator('pre').innerText();
      assert.match(query,/advertising_channel_type = 'SEARCH'/u);assert.match(query,/2026-09-24/u);assert.match(query,/2026-10-23/u);
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Native queries must not overflow the Review viewport');
    assert.equal(reviews,1);assert.equal(JSON.stringify(preset),before);assert.deepEqual(errors,[]);
    await page.screenshot({path:path.join(output,'six-report-review-synthetic.png'),fullPage:true});
    console.log('PASS SIX-REPORT-REVIEW-UI-001: actual renderer with real controller + synthetic readiness/proof shows six native v2 queries, account and advertiser W30; no Start or writes');
    blocked=true;
    await page.getByRole('button',{name:'Back to Task',exact:true}).click();
    await page.getByRole('button',{name:'Review Quick Run',exact:true}).click();
    await page.getByText(/No ACCEPTED customer metadata exists/u).waitFor();
    assert.equal(await page.getByRole('button',{name:'Start Run',exact:true}).isDisabled(),true);
    assert.equal(reviews,2);assert.equal(JSON.stringify(preset),before);assert.deepEqual(errors,[]);
    console.log('PASS SIX-REPORT-REVIEW-UI-002: unavailable accepted timezone proof renders blocked Review and disables Start');
    blocked=false;
    for(const [taskName,heading,range] of [
      ['Google Ads — Six SEARCH Reports 7 Days','Six SEARCH Reports — W7','2026-10-17 → 2026-10-23'],
      ['Google Ads — Six SEARCH Reports Previous 30 Days','Six SEARCH Reports — WP30','2026-08-25 → 2026-09-23'],
      ['Google Ads — Six SEARCH Reports 90 Days','Six SEARCH Reports — W90','2026-07-26 → 2026-10-23'],
    ]){
      await page.getByRole('button',{name:'ADVANCED',exact:true}).click();
      await page.getByRole('button',{name:new RegExp(taskName,'u')}).click();
      await page.getByRole('button',{name:'Review Quick Run',exact:true}).click();
      await page.getByRole('heading',{name:heading,exact:true}).waitFor();
      const windowScope=page.getByRole('region',{name:'Six SEARCH reports scope'});
      assert.ok((await windowScope.innerText()).includes(range),heading);assert.equal(await windowScope.locator('details').count(),6);
    }
    assert.equal(reviews,5);assert.deepEqual(errors,[]);
    console.log('PASS SIX-REPORT-REVIEW-UI-003: W7, WP30 and W90 are reachable in the renderer and show six native v2 Review scopes with account-local dates; no Start or writes');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
