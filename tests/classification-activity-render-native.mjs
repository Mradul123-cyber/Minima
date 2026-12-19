
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {_electron} from 'playwright';

// Renderer-only smoke: real Electron controls and preload, disposable IPC fixture.
const root=tmpdir();
const profile=await mkdtemp(join(root,'minima-classification-render-'));
let app;
try{
  app=await _electron.launch({args:['.','--user-data-dir='+profile],
    env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''}});
  assert.equal(await app.evaluate(({app:e})=>e.getPath('userData')),profile);
  const page=await app.firstWindow();
  page.setDefaultTimeout(10_000);
  await page.getByRole('textbox',{name:'Question',exact:true}).waitFor();
  const base=await page.evaluate(()=>window.minimaAskDot.Activity());
  const date='2026-02-04',start='2026-02-02',month='2026-02-01',min=60_000;
  const day={date,recorded:true,observedMs:16*min,productiveMs:3*min,distractingMs:0,neutralMs:2*min,
    uncertainMs:11*min,idleMs:0,studyMs:0,interruptions:0,switches:0};
  const item=(name,kind,target,appKey)=>({id:kind+':'+target,name,kind,target,appKey,
    durationMs:min,productiveMs:0,distractingMs:0,neutralMs:min,uncertainMs:0});
  const group=(id,name,sources)=>({id,name,sources,durationMs:min*sources.length,productiveMs:0,
    distractingMs:0,neutralMs:min*sources.length,uncertainMs:0});
  const appKey='win-'+'f'.repeat(32);
  const groups=[group('chat','ChatGPT',[item('ChatGPT','app','chatgpt.exe',appKey),item('ChatGPT','site','chatgpt.com')])];
  for(let i=1;i<=13;i++){
    const name='Test website '+i;
    groups.push(group('extra-'+i,name,[item(name,'site','example'+i+'.test')]));
  }
  const details={usageGroups:groups,distractions:{totalMs:0,timesDistracted:0,longestMs:0}};
  const analytics={today:day,week:[day],days:[day],usage:[],usageByDay:{[date]:[]},
    calendar:{earliestDate:date,goalChanges:[],weeks:{[start]:details},months:{[month]:details}},
    periodDetails:{byDay:{[date]:details},week:details,month:details}};
  const fixture={...base,classificationLabels:{},pendingClassificationSites:[],analytics};
  await app.evaluate(({ipcMain,session},state)=>{
    for(const surface of [session.defaultSession,session.fromPartition('minima-ask-dot')]){
      surface.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(_details,done)=>done({cancel:true}));
    }
    globalThis.fetch=async()=>{throw Error('Network disabled in renderer test');};
    globalThis.classificationEdits=[];
    ipcMain.removeHandler('ask-dot:activity');
    ipcMain.handle('ask-dot:activity',()=>state);
    ipcMain.removeHandler('ask-dot:activity-classify');
    ipcMain.handle('ask-dot:activity-classify',(_e,items)=>{
      if(items.some(x=>x.target==='example3.test'))throw Error('Test edit rejected by policy.');
      globalThis.classificationEdits.push(items);
      for(const entry of items){
        state.classificationLabels[entry.kind+'|'+(entry.appKey??entry.target)]=entry.classification;
        if(entry.kind==='site'&&entry.classification==='distracting'){
          state.pendingClassificationSites.push({id:entry.target,target:entry.target,mode:'always',kind:'site'});
          state.sitePermissionRequest={state:'confirm',sites:[entry.target],browser:'chrome'};
        }
      }
      return state;
    });
  },fixture);
  await page.reload();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const settings=page.locator('.studio-settings');
  await settings.getByRole('button',{name:'Activity',exact:true}).click();
  const legend=settings.locator('.activity-legend');
  await legend.waitFor();
  assert.equal(await legend.getByText(/^Neutral\b/).count(),0);
  assert.match(await legend.innerText(),/Uncertain\s+13m/);
  await settings.getByRole('button',{name:'Breakdown for ChatGPT'}).click();
  const appSelect=settings.getByRole('combobox',{name:'Classification for ChatGPT (desktop)'});
  const webSelect=settings.getByRole('combobox',{name:'Classification for ChatGPT (chatgpt.com)'});
  await appSelect.selectOption('productive');
  await page.waitForFunction(()=>document.querySelector('select[aria-label="Classification for ChatGPT (desktop)"]')?.dataset.label==='productive');
  assert.equal(await webSelect.inputValue(),'uncertain');
  const errorSelect=settings.getByRole('combobox',{name:'Classification for Test website 3 (example3.test)'});
  await errorSelect.selectOption('productive');
  await settings.getByRole('alert').filter({hasText:'Test edit rejected by policy.'}).waitFor();
  assert.equal(await errorSelect.inputValue(),'uncertain');
  await settings.getByRole('button',{name:'More',exact:true}).click();
  await settings.getByRole('dialog',{name:'Apps & websites'}).getByRole('button',{name:'Classify uncertain',exact:true}).click();
  const bulk=settings.getByRole('dialog',{name:'Classify uncertain'});
  await bulk.getByRole('checkbox',{name:/Test website 13/}).check();
  await bulk.getByRole('checkbox',{name:/ChatGPT/}).check();
  await bulk.getByRole('combobox',{name:'Classification for selected resources'}).selectOption('distracting');
  await bulk.getByRole('button',{name:'Apply classification',exact:true}).click();
  const full=settings.getByRole('dialog',{name:'Apps & websites'});
  await full.getByRole('status').filter({hasText:/Approve website access/}).waitFor();
  assert.equal(await full.getByRole('combobox',{name:'Classification for Test website 13 (example13.test)'}).inputValue(),'distracting');
  const edits=await app.evaluate(()=>globalThis.classificationEdits);
  assert.deepEqual(edits[0],[{kind:'app',target:'chatgpt.exe',appKey,classification:'productive'}]);
  assert.equal(edits.length,2);
  assert.deepEqual(edits[1].map(x=>x.target).sort(),['chatgpt.com','example13.test']);
  assert.ok(edits[1].every(x=>x.kind==='site'&&x.classification==='distracting'));
  console.log('Classification renderer: historical Neutral folds into Uncertain, source editing and bulk beyond top 12 work, rejected edits and browser approval are visible.');
}finally{
  if(app)await app.close();
  if(dirname(profile)===root)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
