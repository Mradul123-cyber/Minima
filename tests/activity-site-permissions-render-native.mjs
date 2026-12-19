import assert from 'node:assert/strict';
import {mkdtemp,access,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron} from 'playwright';
import {nativeCall} from './native-focus-client.mjs';

// Run after build; use disposable profile, no real browser, network, or activity collection.
const profile=await mkdtemp(join(tmpdir(),'minima-permission-ui-'));
let electron,heartbeat;
try {
  electron=await _electron.launch({args:['.','--user-data-dir='+profile],env:{...process.env,MINIMA_TEST_PROFILE:profile,MINIMA_TEST_FOCUS_PORT:'0',TTS_CACHE_ROUTER_API_KEY:''}});
  const page=await electron.firstWindow();
  page.setDefaultTimeout(9000);
  const base=await page.evaluate(()=>window.minimaAskDot.Activity());
  assert.equal(base.settings.enabled,false);
  assert.equal(base.settings.blocking,false);
  assert.equal(await electron.evaluate(({app})=>app.getPath('userData')),profile);
  const origin='chrome-extension://fcochicncnjbmlggbmhnpmdpmchaamjl';
  const endpoint=join(profile,'focus-native-endpoint.json');
  const allowed=await page.evaluate(settings=>window.minimaAskDot.ActivitySave({...settings,permissions:{...settings.permissions,browser:true}}),base.settings);
  assert.equal(allowed.sensorOn,false);
  for(let attempt=0;attempt<40;attempt++){
    try{await access(endpoint);break;}catch{await new Promise(resolve=>setTimeout(resolve,100));}
  }
  const send=body=>nativeCall(endpoint,'site-permissions',body,origin);
  const hello=(browser,tabsGranted=true)=>nativeCall(endpoint,'hello',{browser,tabsGranted},origin);
  assert.deepEqual(await (await hello('chrome')).json(),{enabled:true,monitoring:false});
  await hello('edge');
  heartbeat=setInterval(()=>{void Promise.all([hello('chrome'),hello('edge')]).catch(()=>{});},1000);

  await page.reload();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const studio=page.locator('.studio-settings');
  await studio.getByRole('button',{name:'Connections',exact:true}).click();
  await studio.getByRole('heading',{name:'Slack',exact:true}).waitFor();
  assert.equal(await studio.getByText('Vibrant Academy',{exact:true}).count(),1);
  assert.equal(await studio.getByRole('heading',{name:/^Browser integration$|^Permissions$/}).count(),0);
  assert.equal(await studio.getByRole('button',{name:'Manage access',exact:true}).count(),0);
  await studio.getByRole('button',{name:'Privacy & permissions',exact:true}).click();
  await studio.getByRole('button',{name:'Website activity permission',exact:true}).click();
  await studio.getByRole('dialog',{name:'Choose your browsers'}).waitFor();
  await page.keyboard.press('Escape');
  await studio.getByRole('button',{name:'Focus',exact:true}).click();
  assert.equal(await studio.getByRole('button',{name:'Approve sites in browser',exact:true}).count(),0);
  const strict=studio.getByRole('switch',{name:'Strict block'});
  assert.equal(await strict.isChecked(),false);
  await strict.click();
  const pass=studio.getByRole('form',{name:'Set Strict block password'});
  assert.equal(await pass.getByLabel('New Strict block password').getAttribute('type'),'password');
  await pass.getByLabel('New Strict block password').fill('fixture-password');
  await pass.getByLabel('Confirm Strict block password').fill('different-password');
  await pass.getByRole('button',{name:'Enable Strict block'}).click();
  await studio.getByRole('alert').filter({hasText:'passwords don’t match'}).waitFor();
  await pass.getByRole('button',{name:'Cancel'}).click();
  assert.equal(await strict.isChecked(),false);
  assert.equal(typeof await page.evaluate(()=>window.minimaAskDot.ActivityRequestSitePermissions),'undefined');
  assert.equal((await page.evaluate(()=>window.minimaAskDot.Activity())).sitePermissionRequest,undefined);
  await studio.getByRole('button',{name:'Add distraction',exact:true}).click();
  const target=studio.getByRole('textbox',{name:'Distraction target'});
  assert.equal(await target.evaluate(el=>document.activeElement===el),true);
  await page.keyboard.type('https://new.example/watch');
  await page.keyboard.press('Enter');
  await studio.getByText('Checking existing website access.',{exact:true}).waitFor();
  assert.equal(await studio.getByRole('switch',{name:'Activity monitoring'}).isChecked(),false);
  assert.equal(await studio.getByRole('switch',{name:'Block distractions'}).isChecked(),false);

  assert.equal((await page.evaluate(()=>window.minimaAskDot.Activity())).settings.rules.length,0);
  const poll=await send({browser:'edge',action:'poll'});
  assert.equal(poll.status,200);
  const {request}=await poll.json();
  assert.deepEqual(request.sites,['new.example']);
  assert.equal((await send({browser:'chrome',action:'read',id:request.id})).status,403);
  const read=await send({browser:'edge',action:'read',id:request.id});
  assert.equal(read.status,200);
  assert.deepEqual((await read.json()).request,request);
  await studio.getByText('Continue the approval in Edge.',{exact:true}).waitFor();
  assert.equal((await send({browser:'edge',action:'present',id:request.id})).status,200);
  assert.equal(await electron.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.isMinimized())),true);
  const complete=await send({browser:'edge',action:'complete',id:request.id,granted:[]});
  await electron.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows().find(w=>w.isMinimized());w?.restore();w?.focus();});
  assert.equal(complete.status,200);
  await page.waitForFunction(async()=>(await window.minimaAskDot.Activity()).sitePermissionRequest?.state==='complete');
  const final=await page.evaluate(()=>window.minimaAskDot.Activity());
  assert.equal(final.sitePermissionRequest.state,'complete');
  assert.equal(final.sensorOn,false);
  assert.equal(final.settings.rules.length,0);
  assert.equal(final.settings.enabled,false);
  assert.equal(final.settings.blocking,false);
  // One browser review accepts a batch; only fully approved entries become active.
  await studio.getByRole('button',{name:'Add distraction',exact:true}).click();
  await studio.getByRole('combobox',{name:'Distraction type'}).selectOption('batch');
  const list=studio.getByRole('textbox',{name:'Website list'});
  assert.equal(await list.evaluate(el=>document.activeElement===el),true);
  await list.fill('discord.com\ntwo.example');
  await page.bringToFront();
  await electron.evaluate(async ({BrowserWindow})=>{
    const w=BrowserWindow.getAllWindows()[0];if(w.isMinimized())w.restore();w.show();w.focus();
    for(let i=0;i<20&&!w.isFocused();i++){
      w.focus();await new Promise(resolve=>setTimeout(resolve,50));
    }
    assertFocus(w.isFocused());
    function assertFocus(value){if(!value)throw Error('Isolated board did not regain Windows focus');}
  });
  await studio.getByRole('button',{name:'Review websites in browser'}).click();
  await studio.getByText('Checking existing website access.',{exact:true}).waitFor().catch(async error=>{throw Error((await studio.getByRole('alert').allTextContents()).join('; ')||String(error));});
  assert.equal((await page.evaluate(()=>window.minimaAskDot.Activity())).settings.rules.length,0);
  const batch=(await (await send({browser:'chrome',action:'poll'})).json()).request;
  assert.deepEqual(batch.sites,['discord.com','two.example']);
  assert.equal((await send({browser:'chrome',action:'read',id:batch.id})).status,200);
  assert.equal((await send({browser:'chrome',action:'complete',id:batch.id,granted:['discord.com']})).status,200);
  await studio.getByText('discord.com',{exact:true}).waitFor();
  await studio.locator('.activity-rule').filter({hasText:'discord.com'}).locator('[data-icon=discord]').waitFor();
  assert.deepEqual((await page.evaluate(()=>window.minimaAskDot.Activity())).settings.rules.map(rule=>rule.target),['discord.com']);

  // A new extension ID cannot inherit browser grants. Existing rules can request access again in place.
  await studio.getByRole('button',{name:'Review browser access for discord.com'}).click();
  const restored=(await (await send({browser:'chrome',action:'poll'})).json()).request;
  assert.deepEqual(restored.sites,['discord.com']);
  assert.equal((await send({browser:'chrome',action:'read',id:restored.id})).status,200);
  assert.equal((await send({browser:'chrome',action:'complete',id:restored.id,granted:['discord.com']})).status,200);
  assert.deepEqual((await page.evaluate(()=>window.minimaAskDot.Activity())).settings.rules.map(rule=>rule.target),['discord.com']);

  await studio.getByRole('button',{name:'Privacy & permissions',exact:true}).click();
  await studio.getByRole('button',{name:'Edit never track list'}).click();
  const never=studio.getByRole('textbox',{name:'Never track websites'});
  await never.fill('https://www.discord.com/watch');
  await studio.getByRole('button',{name:'Save never track list'}).click();
  const editor=studio.getByRole('form',{name:'Edit Never track list',exact:true});
  const alert=editor.getByRole('alert').filter({hasText:'Remove discord.com from Manage distractions'});
  await alert.waitFor();
  assert.equal(await never.inputValue(),'https://www.discord.com/watch');
  await page.waitForFunction(()=>{
    const form=document.querySelector('form[aria-label="Edit Never track list"]');
    const notice=form?.querySelector('[role=alert]')?.getBoundingClientRect();
    return !!notice&&notice.top>=0&&notice.bottom<=window.innerHeight;
  });
  assert.deepEqual((await page.evaluate(()=>window.minimaAskDot.Activity())).settings.excludeSites,[]);
  await never.fill('two.example');
  await studio.getByRole('button',{name:'Save never track list'}).click();
  await studio.getByText('Never track list saved.',{exact:true}).waitFor();
  await studio.getByRole('button',{name:'Focus',exact:true}).click();
  await studio.getByRole('button',{name:'Add distraction',exact:true}).click();
  await studio.getByRole('textbox',{name:'Distraction target'}).fill('www.two.example');
  await studio.getByRole('button',{name:'Save distraction',exact:true}).click();
  await studio.getByRole('alert').filter({hasText:'Remove two.example from Never track'}).waitFor();
  assert.notEqual((await page.evaluate(()=>window.minimaAskDot.Activity())).sitePermissionRequest?.state,'pending');

  // Without browser access, a website cannot be added.
  clearInterval(heartbeat);heartbeat=undefined;
  await Promise.all([hello('chrome',false),hello('edge',false)]);
  await page.reload();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await studio.getByRole('button',{name:'Focus',exact:true}).click();
  await studio.getByRole('button',{name:'Add distraction',exact:true}).click();
  await studio.getByRole('textbox',{name:'Distraction target'}).fill('unpaired.example');
  await studio.getByRole('button',{name:'Save distraction',exact:true}).click();
  await studio.getByRole('alert').filter({hasText:'Connect the browser extension'}).waitFor();
  const unpaired=await page.evaluate(()=>window.minimaAskDot.Activity());
  assert.deepEqual(unpaired.settings.rules.map(rule=>rule.target),['discord.com']);
  assert.notEqual(unpaired.sitePermissionRequest?.state,'pending');
  console.log('Focus approval-only staging, batch partial grants, and native foreground handoff passed.');
}finally{
  clearInterval(heartbeat);
  if(electron)await electron.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
