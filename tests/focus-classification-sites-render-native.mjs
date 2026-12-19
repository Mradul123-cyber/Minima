
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {_electron} from 'playwright';

// Run after npm run build. Only the disposable profile sees fixture permissions.
const root=tmpdir(), profile=await mkdtemp(join(root,'minima-classification-sites-'));
let electron;
try{
  electron=await _electron.launch({args:['.','--user-data-dir='+profile],
    env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''}});
  const page=await electron.firstWindow();
  await page.getByRole('textbox',{name:'Question',exact:true}).waitFor();
  const base=await page.evaluate(()=>window.minimaAskDot.Activity());
  assert.equal(base.sensorOn,false);
  const sites=Array.from({length:21},(_,i)=>({id:'site-'+i,kind:'site',target:'site'+i+'.example',mode:'always'}));
  sites.push({id:'d1',kind:'site',target:'discord.com',mode:'always'},{id:'d2',kind:'site',target:'discord.gg',mode:'always'});
  sites.push({id:'y',kind:'site',target:'youtube.com',mode:'smart',label:'YouTube'});
  const fixture={...base,settings:{...base.settings,permissions:{...base.settings.permissions,browser:true}},
    browserConnection:{...base.browserConnection,chrome:'connected'},pendingClassificationSites:sites};
  await electron.evaluate(({ipcMain,session},initial)=>{
    session.defaultSession.webRequest.onBeforeRequest({urls:['https://*/*','http://*/*']},(_details,done)=>done({cancel:true}));
    globalThis.focusCatalogFixture=initial;
    globalThis.focusCatalogCalls={reviews:[],removes:[]};
    const define=(channel,handler)=>{
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel,(_event,value)=>handler(value));
    };
    define('ask-dot:activity',()=>globalThis.focusCatalogFixture);
    define('ask-dot:activity-review-classification-sites',ids=>{
      globalThis.focusCatalogCalls.reviews.push(ids);
      return globalThis.focusCatalogFixture;
    });
    define('ask-dot:activity-dismiss-classification-site',id=>{
      globalThis.focusCatalogCalls.removes.push(id);
      globalThis.focusCatalogFixture={...globalThis.focusCatalogFixture,
        pendingClassificationSites:globalThis.focusCatalogFixture.pendingClassificationSites.filter(site=>!id.includes(site.id))};
      return globalThis.focusCatalogFixture;
    });
  },fixture);
  const openFocus=async()=>{
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    const settings=page.locator('.studio-settings');
    await settings.getByRole('button',{name:'Focus',exact:true}).click();
    const pending=settings.locator('.activity-default-sites');
    await pending.getByRole('button',{name:/Websites awaiting approval/}).click();
    return pending;
  };
  const pending=await openFocus();
  const dialog=pending.getByRole('dialog',{name:'Websites awaiting approval'});
  const brands=dialog.getByRole('group',{name:'Website brands'});
  assert.equal(await brands.getByRole('button').count(),22);
  assert.equal(await brands.getByRole('button',{name:'Discord',exact:true}).count(),1);
  assert.equal(await brands.getByRole('button',{name:'YouTube',exact:true}).count(),0);
  assert.equal(await brands.innerText(),'');
  await dialog.getByRole('button',{name:'Review all',exact:true}).click();
  await dialog.waitFor({state:'detached'});
  await pending.getByRole('button',{name:'Review YouTube',exact:true}).click();
  await pending.getByRole('button',{name:/Websites awaiting approval/}).click();
  await brands.getByRole('button',{name:'Discord',exact:true}).click();
  await dialog.getByRole('button',{name:'Review selected',exact:true}).click();
  await dialog.waitFor({state:'detached'});
  await pending.getByRole('button',{name:/Websites awaiting approval/}).click();
  await brands.getByRole('button',{name:'Discord',exact:true}).click();
  await dialog.getByRole('button',{name:'Dismiss selected',exact:true}).click();
  await brands.getByRole('button',{name:'Discord',exact:true}).waitFor({state:'detached'});
  const calls=await electron.evaluate(()=>globalThis.focusCatalogCalls);
  assert.deepEqual(calls.reviews.map(batch=>[...batch].sort()),[sites.slice(0,-1).map(site=>site.id).sort(),['y'],['d1','d2']]);
  assert.deepEqual(calls.removes,[['d1','d2']]);
  await electron.evaluate(()=>{
    globalThis.focusCatalogFixture.settings.strictBlock=true;
  });
  await page.reload();
  const strictPending=await openFocus();
  await strictPending.getByRole('button',{name:'site0.example',exact:true}).click();
  assert.equal(await strictPending.getByRole('button',{name:/Dismiss/}).count(),0);
  assert.equal(await strictPending.getByRole('button',{name:'Review all',exact:true}).isEnabled(),true);
  console.log('Verified pending catalog, browser review batch, removal and Strict lock.');
}finally{
  if(electron)await electron.close();
  if(dirname(profile)===root)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
