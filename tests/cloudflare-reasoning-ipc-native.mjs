import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { _electron } from 'playwright';

const root=tmpdir();
const profile=await mkdtemp(join(root,'minima-cloudflare-ipc-'));
let app;
try {
  app=await _electron.launch({args:['.','--user-data-dir='+profile],
    env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:'',
      CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'fixture-never-sent'}});
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
  await app.evaluate(({session})=>{
    for(const s of [session.defaultSession,session.fromPartition('minima-ask-dot')])
      s.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(_details,fn)=>fn({cancel:true}));
    globalThis.reasoningRequests=[];
    globalThis.fetch=async(url,init)=>{
      if(String(url)!=='https://api.cloudflare.com/client/v4/accounts/'+'a'.repeat(32)+'/ai/v1/responses')
        throw Error('Network is disabled in this test');
      const body=JSON.parse(init.body);
      globalThis.reasoningRequests.push(body);
      return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',
        text:'MINIMA_BOARD_V1\n'+JSON.stringify({title:'The product rule',blocks:[{type:'math',latex:"(uv)'=u'v+uv'"}],diagram:{alt:'Sample diagram',shapes:[{kind:'line',from:[0,0],to:[100,100],tone:'mint'}]}})}]}],
        usage:{input_tokens:1000,output_tokens:300,output_tokens_details:{reasoning_tokens:100}}});
    };
  });
  const page=await app.firstWindow();
  const prompt=page.getByRole('textbox',{name:'Question',exact:true});
  await prompt.waitFor();
  const send=page.getByRole('button',{name:'Send',exact:true});
  assert.equal(await page.evaluate(()=>window.minimaAskDot.Status()),'setup');
  await prompt.fill('Explain the product rule');
  assert.equal(await send.isDisabled(),true,'Slack remains the disconnected default');
  async function connections(){
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await page.getByRole('button',{name:'Connections',exact:true}).click();
  }
  const close=page.getByRole('button',{name:'Return to board'});
  await connections();
  assert.equal(await page.getByRole('button',{name:'Dot + Slack',exact:true}).getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'Cloudflare Workers AI',exact:true}).click();
  await page.getByText(/Estimated daily allowance left/).waitFor();
  assert.equal(await page.getByRole('checkbox',{name:'Include relevant learning memories'}).isChecked(),false);
  await close.click();
  await send.click();
  await page.getByText('The product rule',{exact:true}).first().waitFor();
  assert.ok(await page.locator('.katex').count()>0);
  await prompt.fill('Give one hint for a follow-up');
  await send.click();
  await page.waitForFunction(async()=> (await window.minimaAskDot.CloudflareInfo()).remainingNeurons===9894);
  const requests=await app.evaluate(()=>globalThis.reasoningRequests);
  assert.equal(requests.length,2);
  assert.equal(requests[0].stream,false);
  assert.equal(requests[0].reasoning.effort,'high');
  const context=JSON.parse(requests[1].input[1].content);
  assert.equal(context.recentTurns.length,1);
  assert.equal(context.recentTurns[0].question,'Explain the product rule');
  assert.equal(context.selectedLearningNotes,undefined);
  assert.equal(await page.evaluate(()=>window.minimaAskDot.Status()),'setup');
  assert.equal((await readdir(profile)).includes('ask-dot.json'),false);
  await connections();
  await page.getByText(/100 reasoning/).waitFor();
  await page.getByRole('button',{name:'Dot + Slack',exact:true}).click();
  await close.click();
  await prompt.fill('Do not send without Slack');
  assert.equal(await send.isDisabled(),true);
  assert.equal((await app.evaluate(()=>globalThis.reasoningRequests)).length,2);
  console.log('Cloudflare browser-to-board smoke passed: mock-only transport, board rendering, bounded follow-up, usage and Slack isolation.');
} finally {
  if(app)await app.close();
  if(dirname(profile)===root && profile.startsWith(join(root,'minima-cloudflare-ipc-')))
    await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
