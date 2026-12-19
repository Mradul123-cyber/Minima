
import assert from 'node:assert/strict';
import {mkdtemp,access,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {_electron} from 'playwright';
import {nativeCall} from './native-focus-client.mjs';
const root=tmpdir();
const profile=await mkdtemp(join(root,'minima-classification-ipc-'));
const endpoint=join(profile,'focus-native-endpoint.json');
const origin='chrome-extension://fcochicncnjbmlggbmhnpmdpmchaamjl';
const call=(path,body)=>nativeCall(endpoint,path,{browser:'chrome',...body},origin);
let app;
async function launch(){
  app=await _electron.launch({args:['.','--user-data-dir='+profile],env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''}});
  const page=await app.firstWindow();
  await page.getByRole('textbox',{name:'Question',exact:true}).waitFor();
  await page.waitForFunction(async()=>!!await window.minimaAskDot.Activity());
  return page;
}
try{
  let page=await launch();
  const read=()=>page.evaluate(()=>window.minimaAskDot.Activity());
  const initial=await read();
  const reddit=initial.pendingClassificationSites.find(rule=>rule.target==='reddit.com');
  const discord=initial.pendingClassificationSites.find(rule=>rule.target==='discord.com');
  assert.ok(reddit&&discord);
  assert.equal(initial.analytics.today.observedMs,0);
  assert.equal(initial.settings.rules.length,0);
  assert.equal(initial.settings.permissions.browser,false);
  await page.evaluate(async()=>{
    const settings=(await window.minimaAskDot.Activity()).settings;
    await window.minimaAskDot.ActivitySave({...settings,permissions:{...settings.permissions,browser:true}});
  });
  for(let i=0;i<50;i++){try{await access(endpoint);if((await call('hello',{tabsGranted:true})).ok)break;}catch{}await new Promise(resolve=>setTimeout(resolve,100));}
  await page.evaluate(id=>window.minimaAskDot.ActivityDismissClassificationSite(id),reddit.id);
  const ordinary=initial.pendingClassificationSites.filter(rule=>rule.mode!=='smart'&&rule.id!==reddit.id);
  assert.ok(ordinary.length>20);
  await page.evaluate(ids=>window.minimaAskDot.ActivityReviewClassificationSites(ids),ordinary.map(rule=>rule.id));
  let grant=await (await call('site-permissions',{action:'poll'})).json();
  if(grant.body)grant=grant.body;
  assert.ok(grant.request.sites.length>24);
  for(const rule of ordinary)assert.ok(grant.request.sites.includes(rule.target),rule.target);
  assert.ok(grant.request.sites.includes('www.discord.com'));
  assert.ok(!grant.request.sites.some(site=>site.endsWith('youtube.com')||site==='reddit.com'));
  assert.ok((await call('site-permissions',{action:'read',id:grant.request.id})).ok);
  assert.ok((await call('site-permissions',{action:'cancel',id:grant.request.id})).ok);
  assert.equal((await read()).sitePermissionRequest.state,'cancelled');
  assert.equal((await read()).settings.rules.length,0);
  await page.evaluate(ids=>window.minimaAskDot.ActivityReviewClassificationSites(ids),ordinary.map(rule=>rule.id));
  let next=await (await call('site-permissions',{action:'poll'})).json();
  if(next.body)next=next.body;
  assert.notEqual(next.request.id,grant.request.id);
  assert.ok((await call('site-permissions',{action:'read',id:next.request.id})).ok);
  assert.equal((await call('site-permissions',{action:'complete',id:grant.request.id,granted:grant.request.sites})).ok,false);
  assert.ok((await call('site-permissions',{action:'complete',id:next.request.id,granted:next.request.sites})).ok);
  const after=await read();
  assert.equal(after.settings.rules.length,ordinary.length);
  assert.ok(after.settings.rules.some(rule=>rule.id===discord.id));
  assert.ok(!after.pendingClassificationSites.some(rule=>rule.id===reddit.id||rule.id===discord.id));
  await app.close();app=undefined;
  page=await launch();
  const reopened=await read();
  assert.ok(reopened.settings.rules.some(rule=>rule.id===discord.id));
  assert.ok(!reopened.pendingClassificationSites.some(rule=>rule.id===reddit.id));
  assert.equal(reopened.analytics.today.observedMs,0);
  await page.evaluate(async id=>{
    const {settings}=await window.minimaAskDot.Activity();
    return window.minimaAskDot.ActivitySave({...settings,rules:settings.rules.filter(rule=>rule.id!==id)});
  },discord.id);
  assert.ok(!(await read()).settings.rules.some(rule=>rule.id===discord.id));
  assert.ok((await call('hello',{tabsGranted:true})).ok);
  await page.evaluate(async()=>{
    const {settings}=await window.minimaAskDot.Activity();
    return window.minimaAskDot.ActivitySave({...settings,rules:[...settings.rules,{id:'readded',kind:'site',target:'discord.com',mode:'always'}]});
  });
  let reuse=await (await call('site-permissions',{action:'poll'})).json();
  if(reuse.body)reuse=reuse.body;
  const id=reuse.request.id;
  assert.equal((await call('site-permissions',{action:'reuse',id,granted:[]})).ok,false);
  assert.equal((await call('site-permissions',{action:'reuse',id:'aaaa1111-af0e-4445-a2af-c626577fb6ee',granted:reuse.request.sites})).ok,false);
  assert.equal((await read()).sitePermissionRequest.state,'pending');
  assert.ok((await call('site-permissions',{action:'reuse',id,granted:reuse.request.sites})).ok);
  assert.equal((await read()).sitePermissionRequest.state,'complete');
  assert.ok((await read()).settings.rules.some(rule=>rule.id==='readded'));
  console.log('Removed site re-added via current browser grants, without opening a review tab.');
  console.log('Native IPC verified: defaults wait for access, approval activates, removals survive restart.');
}finally{
  if(app)await app.close();
  if(dirname(profile)===root)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
