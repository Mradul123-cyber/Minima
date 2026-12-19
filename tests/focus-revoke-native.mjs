import assert from 'node:assert/strict';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {_electron} from 'playwright';

const temporaryRoot=tmpdir();
const profile=await mkdtemp(join(temporaryRoot,'minima-revoke-test-'));
const args={args:['.','--user-data-dir='+profile],env:{...process.env,MINIMA_TEST_PROFILE:profile,MINIMA_TEST_FOCUS_PORT:'0',TTS_CACHE_ROUTER_API_KEY:''}};
let app;
try{
  app=await _electron.launch(args);
  let page=await app.firstWindow();
  await page.evaluate(async()=>{
    const current=await window.minimaAskDot.Activity();
    await window.minimaAskDot.ActivitySave({...current.settings,enabled:false,permissions:{applications:true,browser:true,sharing:'ask'}});
  });
  // With Strict block off, revocation still works normally.
  const clear=await page.evaluate(()=>window.minimaAskDot.ActivityAction('revoke'));
  assert.deepEqual(clear.settings.permissions,{applications:false,browser:false,sharing:'never'});
  await app.close();app=undefined;
  const files=(await readdir(profile)).filter(name=>/^activity-[a-f0-9]+\.sqlite$/.test(name));
  assert.equal(files.length,1);
  const db=new DatabaseSync(join(profile,files[0]));
  try{
    const body=JSON.parse(db.prepare('SELECT body FROM pilot_activity_settings WHERE id=1').get().body);
    // Seed only the lock flag in an isolated fixture. Do not activate real monitoring or touch a real profile.
    db.prepare('UPDATE pilot_activity_settings SET body=? WHERE id=1').run(JSON.stringify({...body,strictBlock:true,enabled:false,permissions:{applications:true,browser:true,sharing:'ask'}}));
  }finally{db.close();}
  app=await _electron.launch(args);page=await app.firstWindow();
  await assert.rejects(page.evaluate(()=>window.minimaAskDot.ActivityAction('revoke')),/Turn off Strict block first/);
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const studio=page.locator('.studio-settings');
  await studio.getByRole('button',{name:'Privacy & permissions',exact:true}).click();
  for(const [key,label] of [['applications','App activity permission']]){
    await assert.rejects(page.evaluate(async key=>{
      const value=await window.minimaAskDot.Activity();
      return window.minimaAskDot.ActivitySave({...value.settings,enabled:true,permissions:{...value.settings.permissions,[key]:false}});
    },key),/Turn off Strict block/);
    const toggle=studio.getByRole('switch',{name:label,exact:true});
    await toggle.click();
    assert.equal(await toggle.isChecked(),true);
    const row=studio.locator('.studio-system-row').filter({has:page.getByRole('switch',{name:label,exact:true})});
    await row.getByRole('alert').filter({hasText:'Turn off Strict block first.'}).waitFor();
  }
  await studio.getByRole('button',{name:'Website activity permission',exact:true}).click();
  const picker=studio.getByRole('dialog',{name:'Choose your browsers'});
  await picker.waitFor();
  await picker.getByRole('button',{name:'Google Chrome',exact:true}).focus();
  await page.keyboard.press('Escape');
  await picker.waitFor({state:'hidden',timeout:2500});
  const off=studio.getByRole('button',{name:'Turn off website activity',exact:true});
  await off.click();
  await studio.locator('.website-picker-error').filter({hasText:'Turn off Strict block first.'}).waitFor();
  const button=studio.getByRole('button',{name:'Revoke all activity access',exact:true});
  await button.click();
  const notice=studio.locator('.studio-system-row').filter({has:page.getByRole('button',{name:'Revoke all activity access',exact:true})}).getByRole('alert').filter({hasText:'Turn off Strict block first.'});
  await notice.waitFor();
  const [left,right]=await Promise.all([notice.boundingBox(),button.boundingBox()]);
  assert.ok(left&&right&&left.x+left.width<=right.x+1);
  assert.equal(await studio.getByRole('dialog').count(),0);
  const unchanged=await page.evaluate(()=>window.minimaAskDot.Activity());
  assert.equal(unchanged.settings.strictBlock,true);
  assert.deepEqual(unchanged.settings.permissions,{applications:true,browser:true,sharing:'ask'});
  assert.equal(unchanged.sensorOn,false);
  console.log('Strict block prevents revocation in Settings and IPC; unblocked revocation still works.');
}finally{
  if(app)await app.close();
  if(dirname(profile)===temporaryRoot)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
