import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {_electron} from 'playwright';
import {nativeCall} from './native-focus-client.mjs';

const root=tmpdir(), profile=await mkdtemp(join(root,'minima-focus-restart-'));
const endpoint=join(profile,'focus-native-endpoint.json');
const origin='chrome-extension://fcochicncnjbmlggbmhnpmdpmchaamjl';
let app;
async function launch(){
  app=await _electron.launch({args:['.','--user-data-dir='+profile],env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''}});
  const win=await app.firstWindow();
  for(let i=0;i<80;i++){
    try{
      const info=JSON.parse(await readFile(endpoint,'utf8'));
      const response=await nativeCall(endpoint,'hello',{browser:'chrome',tabsGranted:true},origin);
      if(response.ok)return {win,info,hello:await response.json()};
    }catch{/* Wait for the new desktop listener, not an old endpoint file. */}
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('Native endpoint did not come online');
}
try{
  let state=await launch();
  const before=state.info;
  assert.deepEqual(state.hello,{enabled:false,monitoring:false});
  const first=await state.win.evaluate(()=>window.minimaAskDot.Activity());
  await state.win.evaluate(settings=>window.minimaAskDot.ActivitySave({...settings,permissions:{...settings.permissions,browser:true}}),first.settings);
  let response=await nativeCall(endpoint,'hello',{browser:'edge',tabsGranted:false},origin);
  assert.deepEqual(await response.json(),{enabled:true,monitoring:false});
  assert.equal((await nativeCall(endpoint,'tab',{browser:'edge',domain:'example.com',category:'other'},origin)).status,403);
  await app.close();app=undefined;
  state=await launch();
  assert.notEqual(state.info.pipe,before.pipe);
  assert.notEqual(state.info.secret,before.secret);
  assert.deepEqual(state.hello,{enabled:true,monitoring:false});
  assert.equal((await state.win.evaluate(()=>window.minimaAskDot.Activity())).browserConnection.chrome,'connected');
  await state.win.getByRole('button',{name:'Settings',exact:true}).click();
  await state.win.getByRole('button',{name:'Privacy & permissions',exact:true}).click();
  let chromePrivate=false,delivered;
  const helloBrowser=async(browser='chrome')=>{
    const payload=await (await nativeCall(endpoint,'hello',{browser,tabsGranted:true,privateGranted:chromePrivate,privateSettingsSupported:true},origin)).json();
    if(browser==='chrome'&&payload.privateSettingsRequest)delivered=payload.privateSettingsRequest;
    return payload;
  };
  await helloBrowser();
  const pulse=setInterval(()=>{void helloBrowser().catch(()=>{});},1000);
  try{
    await app.evaluate(async ({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.show();w.focus();for(let i=0;i<20&&!w.isFocused();i++){w.focus();await new Promise(r=>setTimeout(r,50));}});
    const row=state.win.getByRole('button',{name:'Private windows',exact:true});
    await row.click();
    const picker=state.win.getByRole('dialog',{name:'Choose private browsers'});
    assert.equal(await picker.getByRole('button',{name:'Microsoft Edge',exact:true}).isDisabled(),true);
    await picker.getByRole('button',{name:'Google Chrome',exact:true}).click();
    let request;
    for(let i=0;i<30&&!request;i++){await helloBrowser();request=delivered;if(!request)await new Promise(r=>setTimeout(r,100));}
    assert.match(request??'',/^[a-f0-9-]{36}$/u);
    assert.equal((await helloBrowser('edge')).privateSettingsRequest,undefined);
    assert.deepEqual((await state.win.evaluate(()=>window.minimaAskDot.Activity())).browserConnection.approvedBrowsers,['chrome','edge']);
    assert.equal((await nativeCall(endpoint,'private-settings',{browser:'edge',id:request,opened:true},origin)).status,403);
    assert.equal((await nativeCall(endpoint,'private-settings',{browser:'chrome',id:request,opened:true},origin)).status,200);
    assert.equal((await helloBrowser()).privateSettingsRequest,undefined);
    await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.restore();w.show();w.focus();});
    assert.equal((await state.win.evaluate(()=>window.minimaAskDot.Activity())).browserConnection.privateBrowsers.length,0);
    chromePrivate=true;
    await state.win.waitForFunction(async()=> (await window.minimaAskDot.Activity()).browserConnection.privateBrowsers.includes('chrome'));
    const privateCheck=await nativeCall(endpoint,'hello',{browser:'chrome',tabsGranted:true,privateGranted:true},origin);
    assert.deepEqual(await privateCheck.json(),{enabled:true,monitoring:false,privateMonitoring:false});
    chromePrivate=false;
    await state.win.waitForFunction(async()=> (await window.minimaAskDot.Activity()).browserConnection.privateBrowsers.length===0);
  }finally{clearInterval(pulse);}
  assert.equal((await nativeCall(endpoint,'tab',{browser:'chrome',private:true,domain:'example.com',category:'other'},origin)).status,403);
  assert.equal((await nativeCall(endpoint,'hello',{browser:'chrome',tabsGranted:true},origin,before.secret)).status,403);
  assert.equal((await nativeCall(endpoint,'hello',{browser:'edge',tabsGranted:true},'chrome-extension://'+'a'.repeat(32))).status,403);
  await state.win.evaluate(()=>window.minimaAskDot.ActivityAction('revoke'));
  for(let i=0;i<30;i++){
    try{response=await nativeCall(endpoint,'hello',{browser:'chrome',tabsGranted:true},origin);break;}
    catch{await new Promise(resolve=>setTimeout(resolve,100));}
  }
  assert.deepEqual(await response.json(),{enabled:false,monitoring:false});
  console.log('Desktop consent, automatic reconnect after relaunch, origin/token rejection, and explicit revocation passed.');
}finally{
  if(app)await app.close();
  if(dirname(profile)===root)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
