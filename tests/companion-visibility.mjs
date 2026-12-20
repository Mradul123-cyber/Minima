import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright';

const profile=await mkdtemp(join(tmpdir(),'minima-companion-test-'));
let app;
try {
  app=await _electron.launch({args:['.','--user-data-dir='+profile],
    env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''},timeout:30000});
  await app.evaluate(({session})=>{
    for(const partition of ['minima-companion','minima-ask-dot'])session.fromPartition(partition).webRequest.onBeforeRequest(
      {urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(_d,done)=>done({cancel:true}));
    globalThis.fetch=async()=>{throw new Error('Network disabled for test');};
  });
  const view=(name)=>app.windows().find(p=>p.url().includes('view='+name));
  async function check(name,expected){
    const until=Date.now()+10000;
    while(Date.now()<until){
      const current=await app.evaluate(({BrowserWindow},name)=>{
        const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('view='+name));
        return win?.isVisible()??null;
      },name);
      if(current===expected)return;
      await new Promise(r=>setTimeout(r,40));
    }
    assert.fail(name+' did not reach visibility '+expected);
  }
  await check('minima-goku',true);
  const goku=view('minima-goku');
  await goku.getByRole('button',{name:'Open Minima dock'}).click();
  await check('minima-dock',true);
  await view('minima-dock').getByRole('textbox',{name:'Dock question'}).fill('Draft continuity test');
  await goku.getByRole('button',{name:'Open Minima board'}).click();
  await check('ask-dot',true);
  await check('minima-goku',false);
  await check('minima-dock',false);
  const board=view('ask-dot');
  await board.waitForFunction(()=>document.querySelector('textarea[aria-label="Question"]')?.value==='Draft continuity test');
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('view=ask-dot'))?.minimize());
  await check('minima-goku',false);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('view=ask-dot'))?.restore());
  await board.getByRole('button',{name:'Close Minima board',exact:true}).click();
  await check('ask-dot',null);
  await check('minima-goku',true);
  await check('minima-dock',false);
  await app.evaluate(({BrowserWindow,Menu})=>{
    const orb=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('view=minima-goku'));
    if(!orb)throw new Error('Goku not found');
    const popup=Menu.prototype.popup;
    let clicked=false;
    try {
      Menu.prototype.popup=function(){
        const hide=this.items.find(item=>item.label==='Hide Goku');
        if(!hide)throw new Error('Missing Hide Goku action');
        hide.click(hide,orb,{});
        clicked=true;
      };
      orb.webContents.emit('context-menu');
    } finally {Menu.prototype.popup=popup;}
    if(!clicked)throw new Error('Hide Goku action was not exercised');
  });
  await check('minima-goku',false);
  await app.evaluate(({app})=>{app.emit('second-instance');});
  await check('minima-goku',true);
  await check('minima-dock',false);
  await check('ask-dot',null);
  await view('minima-goku').getByRole('button',{name:'Open Minima dock'}).dblclick();
  await check('ask-dot',true);
  await check('minima-goku',false);
  await view('ask-dot').getByRole('button',{name:'Close Minima board',exact:true}).click();
  await check('minima-goku',true);
  async function appearance(){
    const page=view('ask-dot');
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    const settings=page.getByRole('dialog',{name:'Minima Settings'});
    await settings.getByRole('button',{name:'Appearance',exact:true}).click();
    return {page,settings};
  }
  await view('minima-goku').getByRole('button',{name:'Open Minima dock'}).dblclick();
  await check('ask-dot',true);
  let {page,settings}=await appearance();
  await settings.getByRole('img',{name:'Goku face preview'}).waitFor();
  assert.equal(await settings.getByRole('button',{name:'Medium',exact:true}).getAttribute('aria-pressed'),'true');
  for(const name of ['Companion style','Dock position','Animations']){
    assert.equal(await settings.getByRole('group',{name,exact:true}).count(),0);
    assert.equal(await settings.getByRole('switch',{name,exact:true}).count(),0);
  }
  for(const [label,width,height] of [['Large',72,168],['Small',48,112]]){
    await settings.getByRole('button',{name:label,exact:true}).click();
    await page.waitForFunction(async label=>(await window.minimaAskDot.StudioRead()).prefs?.companionSize===label.toLowerCase(),label);
    assert.equal(await settings.getByRole('img',{name:'Goku face preview'}).locator('..').getAttribute('data-size'),label.toLowerCase());
    await check('minima-goku',false);
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('view=ask-dot'))?.close());
    await check('minima-goku',true);
    const bounds=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('view=minima-goku'))?.getBounds());
    assert.equal(bounds.width,width);
    assert.equal(bounds.height,height);
    await view('minima-goku').getByRole('button',{name:'Open Minima dock'}).dblclick();
    await check('ask-dot',true);
    ({page,settings}=await appearance());
  }
  await settings.getByRole('switch',{name:'Show companion',exact:true}).uncheck();
  await page.waitForFunction(async ()=>(await window.minimaAskDot.StudioRead()).prefs?.showCompanion===false);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('view=ask-dot'))?.close());
  await check('ask-dot',null);
  await check('minima-goku',false);
  await app.evaluate(({app})=>{app.emit('second-instance');});
  await check('ask-dot',true);
  await check('minima-goku',false);
  await app.close();
  app=await _electron.launch({args:['.','--user-data-dir='+profile],
    env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''},timeout:30000});
  await check('ask-dot',true);
  await check('minima-goku',false);
  ({page,settings}=await appearance());
  assert.equal(await settings.getByRole('switch',{name:'Show companion',exact:true}).isChecked(),false);
  assert.equal(await settings.getByRole('button',{name:'Small',exact:true}).getAttribute('aria-pressed'),'true');
  await settings.getByRole('switch',{name:'Show companion',exact:true}).check();
  await page.waitForFunction(async ()=>(await window.minimaAskDot.StudioRead()).prefs?.showCompanion===true);
  await check('minima-goku',false);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('view=ask-dot'))?.close());
  await check('minima-goku',true);
  console.log('Passed: dock draft, Goku hidden while open or minimized, return on close, icon restore after Hide Goku, double click, and icon opens the board when disabled.');
} finally {
  await app?.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
