import assert from 'node:assert/strict';
import {mkdtemp,access,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {_electron} from 'playwright';
import {nativeCall} from './native-focus-client.mjs';
const root=tmpdir(),profile=await mkdtemp(join(root,'minima-browser-removal-'));
const endpoint=join(profile,'focus-native-endpoint.json');
const origin='chrome-extension://fcochicncnjbmlggbmhnpmdpmchaamjl';
let app;
async function launch(){
  app=await _electron.launch({args:['.','--user-data-dir='+profile],env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''}});
  const page=await app.firstWindow();
  for(let i=0;i<60;i++){try{await access(endpoint);await hello('chrome',false,false);return page;}catch{await new Promise(r=>setTimeout(r,100));}}
  throw Error('Desktop endpoint not ready');
}
async function hello(browser,tabsGranted=true,browserRevocationSupported=true,privateGranted=undefined){
  const r=await nativeCall(endpoint,'hello',{browser,tabsGranted,browserRevocationSupported,privateGranted,privateSettingsSupported:true},origin);
  assert.equal(r.status,200);return r.json();
}
const ack=(browser,id,opened)=>nativeCall(endpoint,'private-settings',{browser,id,opened},origin);
try{
  let page=await launch();
  await page.evaluate(async()=>{const s=(await window.minimaAskDot.Activity()).settings;await window.minimaAskDot.ActivitySave({...s,permissions:{...s.permissions,browser:true}});});
  await hello('chrome',true,true,true);await hello('edge',true,true,true);
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.locator('.studio-settings').getByRole('button',{name:'Privacy & permissions',exact:true}).click();
  const read=()=>page.evaluate(()=>window.minimaAskDot.Activity());
  const pause=page.getByRole('button',{name:'Turn off private-window activity',exact:true});
  await pause.click();
  const resume=page.getByRole('button',{name:'Turn on private-window activity',exact:true});
  await resume.waitFor();
  assert.equal((await read()).settings.permissions.privateWeb,false);
  assert.equal((await read()).settings.permissions.browser,true);
  await resume.click();
  await pause.waitFor();
  assert.equal((await read()).settings.permissions.privateWeb,true);
  await page.getByRole('button',{name:'Remove Google Chrome from Private windows',exact:true}).click();
  let privateRequest;
  for(let i=0;i<30&&!privateRequest;i++){
    privateRequest=(await hello('chrome',true,true,true)).privateSettingsRequest;
    if(!privateRequest)await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.match(privateRequest??'',/^[0-9a-f-]{36}$/u);
  assert.equal(await page.getByRole('button',{name:'Remove Google Chrome from Private windows',exact:true}).count(),1);
  assert.equal((await hello('edge',true,true,true)).privateSettingsRequest,undefined);
  assert.equal((await ack('edge',privateRequest,true)).status,403);
  assert.equal((await ack('chrome',privateRequest,true)).status,200);
  await app.evaluate(async ({BrowserWindow})=>{
    await new Promise(resolve=>setTimeout(resolve,150));
    const win=BrowserWindow.getAllWindows()[0];win.restore();win.show();win.focus();
  });
  assert.deepEqual((await read()).browserConnection.savedPrivateBrowsers,['chrome','edge']);
  await hello('chrome'); // A missing or unconfirmed report never clears the icon.
  assert.deepEqual((await read()).browserConnection.savedPrivateBrowsers,['chrome','edge']);
  await hello('chrome',true,true,false);
  await page.waitForFunction(async()=>!(await window.minimaAskDot.Activity()).browserConnection.savedPrivateBrowsers.includes('chrome'));
  assert.deepEqual((await read()).browserConnection.approvedBrowsers,['chrome','edge']);
  assert.deepEqual((await read()).browserConnection.privateBrowsers,['edge']);
  await hello('chrome',true,true,true);
  await page.getByRole('button',{name:'Remove Google Chrome from Private windows',exact:true}).waitFor();
  await page.getByRole('button',{name:'Remove Google Chrome',exact:true}).click();
  await page.waitForFunction(async()=> (await window.minimaAskDot.Activity()).browserConnection.approvedBrowsers.join(',')==='edge');
  await page.getByRole('button',{name:'Website activity permission',exact:true}).click();
  const picker=page.getByRole('dialog',{name:'Choose your browsers'});
  await picker.getByRole('button',{name:'Google Chrome',exact:true}).click();
  const warning=picker.getByRole('alert').filter({hasText:'Browser access is still being removed'});
  await warning.waitFor({timeout:4500});
  const styles=await warning.evaluate(el=>{
    const root=el.closest('.studio-settings'), previous=root.dataset.theme;
    const get=()=>{const s=getComputedStyle(el);return [s.backgroundColor,s.color];};
    const rail=root.querySelector('.studio-sidebar');
    const railStyle=()=>[getComputedStyle(rail).colorScheme,getComputedStyle(rail).backgroundImage,getComputedStyle(rail).color];
    root.dataset.theme='day';const day=get(),dayRail=railStyle();root.dataset.theme='night';const night=get(),nightRail=railStyle();root.dataset.theme=previous;
    return {day,night,dayRail,nightRail,width:el.getBoundingClientRect().width};
  });
  assert.deepEqual(styles.day,['rgb(255, 244, 223)','rgb(36, 57, 48)']);
  assert.deepEqual(styles.night,['rgb(33, 56, 49)','rgb(255, 243, 220)']);
  assert.ok(styles.width>0&&styles.width<=340);
  assert.equal(styles.dayRail[0],'light');
  assert.match(styles.dayRail[1],/245, 242, 230/u);
  assert.equal(styles.dayRail[2],'rgb(32, 61, 52)');
  assert.equal(styles.nightRail[0],'dark');
  await page.keyboard.press('Escape');
  // The browser can be closed at removal; the request must survive a desktop restart.
  await app.close();app=undefined;
  page=await launch();
  const pending=await hello('chrome');
  assert.equal(pending.enabled,false);
  const id=pending.browserRevocationRequest;
  assert.match(id??'',/^[0-9a-f-]{36}$/u);
  assert.equal((await hello('edge')).enabled,true);
  assert.equal((await ack('edge',id,true)).status,403);
  assert.equal((await ack('chrome',id,true)).status,200);
  const blocked=await hello('chrome',true);
  assert.equal(blocked.enabled,false);
  assert.equal(blocked.browserRevocationRequest,undefined);
  assert.deepEqual((await page.evaluate(()=>window.minimaAskDot.Activity())).browserConnection.approvedBrowsers,['edge']);
  await page.evaluate(()=>window.minimaAskDot.ActivityAction('revoke'));
  const edge=await hello('edge');
  assert.equal(edge.enabled,false);
  assert.match(edge.browserRevocationRequest??'',/^[0-9a-f-]{36}$/u);
  assert.deepEqual((await page.evaluate(()=>window.minimaAskDot.Activity())).browserConnection.approvedBrowsers,[]);
  console.log('Private removal opens settings and keeps its icon until Chrome reports off. Regular removal and revoke still work.');
}finally{
  if(app)await app.close();
  if(dirname(profile)===root)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
