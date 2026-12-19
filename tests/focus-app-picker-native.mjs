import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {_electron} from 'playwright';

const root=tmpdir(), profile=await mkdtemp(join(root,'minima-picker-test-'));
let app;
try{
  app=await _electron.launch({args:['.','--user-data-dir='+profile],
    env:{...process.env,MINIMA_TEST_PROFILE:profile,MINIMA_TEST_FOCUS_PORT:'0',TTS_CACHE_ROUTER_API_KEY:''}});
  const page=await app.firstWindow();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const studio=page.locator('.studio-settings');
  await studio.getByRole('button',{name:'Focus',exact:true}).click();
  const real=await page.evaluate(()=>window.minimaAskDot.ActivityApps());
  assert.ok(real.length>0,'Expected at least one eligible app registered on this Windows machine');
  assert.ok(real.every(item=>item.name&&/^[a-z]:\\.*\.exe$/iu.test(item.path)));
  const withIcon=real.find(item=>/^data:image\/png;base64,/u.test(item.icon??''));
  assert.ok(withIcon,'Expected an eligible Windows app with embedded artwork');
  // Only the catalog is substituted; the renderer and SQLite save path use the real IPC.
  await app.evaluate(({ipcMain},withIcon)=>{
    ipcMain.removeHandler('ask-dot:activity-apps');
    ipcMain.handle('ask-dot:activity-apps',()=>[
      {...withIcon,name:'Arcade One'}, {name:'Puzzle Two',path:'c:\\games\\two\\game.exe'},
    ]);
  },withIcon);
  await studio.getByRole('button',{name:'Add distraction',exact:true}).click();
  await studio.getByLabel('Distraction type').selectOption('app');
  const dialog=studio.getByRole('dialog',{name:'Choose distracting apps'});
  const search=dialog.getByRole('textbox',{name:'Search apps'});
  await dialog.getByRole('checkbox',{name:'Arcade One'}).waitFor();
  await dialog.locator('.activity-app-option').filter({hasText:'Arcade One'}).locator('[data-icon=native] img').waitFor();
  await search.fill('Arcade');
  assert.equal(await dialog.getByRole('checkbox',{name:'Puzzle Two'}).count(),0);
  await dialog.getByRole('checkbox',{name:'Arcade One'}).check();
  await search.fill('puzzle');
  await dialog.getByRole('checkbox',{name:'Puzzle Two'}).check();
  await dialog.getByRole('button',{name:'Add 2 apps'}).click();
  await dialog.waitFor({state:'detached'});
  assert.ok(await studio.getByText('Arcade One',{exact:true}).isVisible());
  assert.ok(await studio.getByText('Puzzle Two',{exact:true}).isVisible());
  const state=await page.evaluate(()=>window.minimaAskDot.Activity());
  assert.equal(state.sensorOn,false);
  assert.deepEqual(state.settings.rules.map(rule=>rule.target),[withIcon.path,'c:\\games\\two\\game.exe']);
  await studio.locator('.activity-rule').filter({hasText:'Arcade One'}).locator('[data-icon=native] img').waitFor();
  await studio.locator('.activity-rule').filter({hasText:'Puzzle Two'}).locator('[data-icon=placeholder]').waitFor();
  console.log('Windows app discovery, search, multi-select and local rule saving passed.');
}finally{
  if(app)await app.close();
  if(dirname(profile)===root)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
