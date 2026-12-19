
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {_electron} from 'playwright';

const root=tmpdir(),profile=await mkdtemp(join(root,'minima-report-settings-'));
let app;
async function open(){
  app=await _electron.launch({args:['.','--user-data-dir='+profile],
    env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''}});
  const page=await app.firstWindow();
  await page.getByRole('textbox',{name:'Question',exact:true}).waitFor();
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
  return page;
}
try{
  let page=await open();
  const read=()=>page.evaluate(()=>window.minimaAskDot.DailyReportRead());
  assert.equal((await read()).enabled,false);
  assert.equal((await read()).hour,7);
  assert.equal((await read()).canGenerate,false,'This disposable profile has no configured Slack credentials');
  assert.equal(await page.evaluate(async()=>{
    try {await window.minimaAskDot.DailyReportSetHour(8.5);return false;}
    catch{return true;}
  }),true);
  await page.evaluate(async()=>{await window.minimaAskDot.DailyReportSetHour(13);await window.minimaAskDot.DailyReportSetEnabled(true);});
  assert.equal((await read()).enabled,true);
  assert.equal((await read()).hour,13);
  await app.close();app=undefined;page=await open();
  assert.equal((await read()).enabled,true);
  assert.equal((await read()).hour,13);
  await page.evaluate(()=>window.minimaAskDot.ActivityAction('revoke'));
  assert.equal((await read()).enabled,false);
  assert.equal((await read()).hour,13);
  console.log('Native Daily Report IPC persisted hourly Settings across relaunch and Revoke all disabled report consent.');
}finally{
  if(app)await app.close();
  if(dirname(profile)===root)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
