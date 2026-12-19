
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {_electron} from 'playwright';

const temp=tmpdir(),profile=await mkdtemp(join(temp,'minima-resume-test-'));
let app;
const newest='Latest saved test lesson';
const older='Older saved test lesson';
async function launch(){
  app=await _electron.launch({args:['.','--user-data-dir='+profile],
    env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''}});
  const page=await app.firstWindow();
  await page.getByRole('textbox',{name:'Question',exact:true}).waitFor();
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
  return page;
}
async function toggle(page,enabled){
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const control=page.getByRole('switch',{name:'Resume last conversation',exact:true});
  await control.waitFor();
  await control.setChecked(enabled);
  await page.waitForFunction(async value=>(await window.minimaAskDot.StudioRead()).prefs?.resume===value,enabled);
}
try{
  let page=await launch();
  await page.evaluate(async({newest,older})=>{
    await window.minimaAskDot.WriteVoiceChats({folders:[],chats:[
      {id:crypto.randomUUID(),turns:[{id:crypto.randomUUID(),prompt:newest,reply:'Saved example response.'}]},
      {id:crypto.randomUUID(),turns:[{id:crypto.randomUUID(),prompt:older}]},
    ]});
  },{newest,older});
  await toggle(page,true);
  await app.close();app=undefined;
  page=await launch();
  const conversation=page.getByRole('region',{name:'Conversation',exact:true});
  await conversation.getByText(newest,{exact:true}).waitFor();
  await conversation.getByText('Saved example response.',{exact:true}).waitFor();
  assert.equal(await conversation.getByText(older,{exact:true}).count(),0);
  await toggle(page,false);
  await app.close();app=undefined;
  page=await launch();
  await page.getByRole('region',{name:'New conversation',exact:true}).waitFor();
  await page.getByRole('button',{name:'Conversation history',exact:true}).click();
  const history=page.getByRole('complementary',{name:'Conversation history',exact:true});
  await history.getByRole('button',{name:newest,exact:true}).waitFor();
  await history.getByRole('button',{name:older,exact:true}).waitFor();
  assert.equal(await page.getByRole('region',{name:'Conversation',exact:true}).count(),0);
  console.log('Resume on restored the newest saved lesson and response after relaunch. Resume off opened a new conversation and preserved both in History.');
}finally{
  if(app)await app.close();
  if(dirname(profile)===temp)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
