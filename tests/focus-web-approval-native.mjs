import assert from 'node:assert/strict';
import {mkdtemp,access,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {_electron} from 'playwright';
import {nativeCall} from './native-focus-client.mjs';

const root=tmpdir(), profile=await mkdtemp(join(root,'minima-web-consent-'));
const endpoint=join(profile,'focus-native-endpoint.json');
const origin='chrome-extension://fcochicncnjbmlggbmhnpmdpmchaamjl';
let electron;
const hello=async(tabsGranted=false)=>await (await nativeCall(endpoint,'hello',{browser:'chrome',tabsGranted,tabAccessSetupSupported:true},origin)).json();
async function request(){
  for(let attempt=0;attempt<35;attempt++){
    const value=await hello();
    if(value.tabAccessRequest)return value.tabAccessRequest;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('Website activity did not initiate Chrome approval.');
}
async function focus(){
  await electron.evaluate(async({BrowserWindow})=>{
    const win=BrowserWindow.getAllWindows()[0];
    win.restore();win.show();win.focus();
    for(let i=0;i<25&&!win.isFocused();i++){win.focus();await new Promise(r=>setTimeout(r,50));}
  });
}
try{
  electron=await _electron.launch({args:['.','--user-data-dir='+profile],env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''}});
  const page=await electron.firstWindow();
  for(let i=0;i<40;i++){try{await access(endpoint);break;}catch{await new Promise(r=>setTimeout(r,100));}}
  assert.deepEqual(await hello(),{enabled:false,monitoring:false});
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const studio=page.locator('.studio-settings');
  await studio.getByRole('button',{name:'Privacy & permissions',exact:true}).click();
  const browserRow=studio.getByRole('button',{name:'Website activity permission',exact:true});
  await browserRow.click();
  const picker=page.getByRole('dialog',{name:'Choose your browsers'});
  await picker.getByRole('button',{name:/Google Chrome/}).click();
  const first=await request();
  assert.match(first,/^[a-f0-9-]{36}$/u);
  assert.equal((await nativeCall(endpoint,'private-settings',{browser:'chrome',id:first,opened:true},origin)).status,200);
  assert.equal((await page.evaluate(()=>window.minimaAskDot.Activity())).browserConnection.chrome,'needs-access');
  await hello(true);
  assert.equal((await page.evaluate(()=>window.minimaAskDot.Activity())).browserConnection.chrome,'connected');
  await focus();
  await studio.locator('[aria-label="Google Chrome approved"]').waitFor();
  await picker.waitFor({state:'hidden'});
  await studio.getByRole('button',{name:'Turn off website activity',exact:true}).click();
  await page.waitForFunction(async()=>!(await window.minimaAskDot.Activity()).settings.permissions.browser);
  await browserRow.locator('[aria-label="Google Chrome saved, website activity off"]').waitFor();
  const turnOn=studio.getByRole('button',{name:'Turn on website activity',exact:true});
  await turnOn.click();
  await page.waitForFunction(async()=>(await window.minimaAskDot.Activity()).settings.permissions.browser);
  assert.equal((await hello(true)).tabAccessRequest,undefined);
  await studio.locator('[aria-label="Google Chrome approved"]').waitFor();
  await studio.getByRole('button',{name:'Turn off website activity',exact:true}).click();
  await page.waitForFunction(async()=>!(await window.minimaAskDot.Activity()).settings.permissions.browser);
  await studio.getByRole('button',{name:'Focus',exact:true}).click();
  await studio.getByRole('switch',{name:'Activity monitoring',exact:true}).click();
  await studio.getByRole('checkbox',{name:'Website activity',exact:true}).check();
  await studio.getByRole('button',{name:'Allow selected and turn on'}).click();
  const second=await request();
  assert.notEqual(second,first);
  assert.equal((await nativeCall(endpoint,'private-settings',{browser:'chrome',id:second,opened:true},origin)).status,200);
  assert.equal((await page.evaluate(()=>window.minimaAskDot.Activity())).browserConnection.chrome,'needs-access');
  assert.equal((await hello()).tabAccessRequest,undefined);
  console.log('Both Minima entry points opened browser approval; only the browser grant changed connection to ready.');
}finally{
  if(electron)await electron.close();
  if(dirname(profile)===root)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
