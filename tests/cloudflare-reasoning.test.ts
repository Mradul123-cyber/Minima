import assert from 'node:assert/strict';
import {mkdtempSync, unlinkSync, rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import {readBoardReply} from '../src/core/ask-dot-board';
import {cloudflareTurnSchema} from '../src/core/reasoning';
import {createCloudflareReasoning, estimateNeurons, readCloudflareCredentials} from '../src/desktop/cloudflare-reasoning';

const config={accountId:'a'.repeat(32),token:'synthetic-credential-only'};
const turn=cloudflareTurnSchema.parse({question:'Give a hint for x squared.',history:[{question:'What is a derivative?',answer:'A local rate of change.'}],useMemory:false,voice:{live:false,reveal:false}});
function fixture(t: TestContext) {
  const folder=mkdtempSync(join(tmpdir(),'minima-cloudflare-test-'));
  const database=join(folder,'usage.sqlite');
  t.after(()=>{
    for(const suffix of ['', '-wal', '-shm', '-journal']) {
      try {unlinkSync(database+suffix);} catch(error) {if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    }
    rmdirSync(folder);
  });
  return database;
}

test('sends one non-streaming high-effort request and renders only the assistant board text',async t=>{
  const database=fixture(t);
  const board={title:'A hint',blocks:[{type:'math',latex:'x^2'}],diagram:{alt:'A line',shapes:[{kind:'line',from:[0,0],to:[100,100],tone:'mint'}]}};
  let count=0;
  const send:typeof fetch = async (url,init)=>{
    count++;
    assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+config.accountId+'/ai/v1/responses');
    assert.equal(init?.redirect,'error');
    assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer '+config.token);
    const body=JSON.parse(String(init?.body));
    assert.equal(body.model,'@cf/openai/gpt-oss-120b');
    assert.equal(body.reasoning.effort,'high');
    assert.equal(body.stream,false);
    assert.equal(body.max_output_tokens,8192);
    assert.match(body.input[1].content,/local rate of change/);
    assert.ok(!String(init?.body).includes(config.token));
    return Response.json({status:'completed',output:[{type:'reasoning',content:[{type:'output_text',text:'private reasoning'}]},
      {type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(board)}]}],
      usage:{input_tokens:3000,output_tokens:2000,output_tokens_details:{reasoning_tokens:1500}}});
  };
  const p=createCloudflareReasoning({database,credentials:()=>config,fetch:send});
  assert.equal(p.info().remainingNeurons,10_000);
  const result=await p.send(turn,undefined,[],new AbortController().signal);
  assert.ok(result.ok);
  assert.deepEqual(readBoardReply(result.text),{card:board});
  assert.equal(count,1);
  const reload=createCloudflareReasoning({database,credentials:()=>config});
  const last=reload.info().last;
  assert.equal(last?.reasoningTokens,1500);
  assert.equal(last?.estimatedNeurons,232);
  assert.ok(last && last.latencyMs >= 0);
  assert.equal(reload.info().remainingNeurons,9768);
});
test('fails closed when allowance is too low, resets at UTC midnight and never retries a limit error',async t=>{
  let date=Date.parse('2026-12-19T23:59:00Z'), calls=0;
  const p=createCloudflareReasoning({database:fixture(t),credentials:()=>config,now:()=>date,
    fetch:async ()=>++calls===1 ? Response.json({output_text:'Use a limit.',usage:{input_tokens:299_000,output_tokens:0}})
      : new Response('SECRET API diagnostic must not surface',{status:429})});
  const signal=new AbortController().signal;
  assert.equal((await p.send(turn,undefined,[],signal)).ok,true);
  assert.ok((p.info().remainingNeurons ?? 0)<500);
  assert.equal((await p.send(turn,undefined,[],signal)).ok,false);
  assert.equal(calls,1);
  date+=60_000;
  assert.equal(p.info().remainingNeurons,10_000);
  const limited=await p.send(turn,undefined,[],signal);
  assert.equal(calls,2);
  assert.ok(!limited.ok && !limited.error.includes('SECRET'));
  assert.ok((p.info().last?.reservedNeurons ?? 0)>0);
});
test('missing or malformed credentials stay local and never hit the network',async t=>{
  assert.equal(readCloudflareCredentials('missing.env',{CLOUDFLARE_ACCOUNT_ID:'invalid/path',CLOUDFLARE_API_TOKEN:config.token}),undefined);
  assert.deepEqual(readCloudflareCredentials('missing.env',{CLOUDFLARE_ACCOUNT_ID:config.accountId,CLOUDFLARE_API_TOKEN:config.token}),config);
  const p=createCloudflareReasoning({database:fixture(t),credentials:()=>undefined,fetch:async()=>assert.fail('Unexpected network call')});
  assert.deepEqual(p.info(),{configured:false});
  assert.equal((await p.send(turn,undefined,[],new AbortController().signal)).ok,false);
  assert.equal(estimateNeurons(0,1),1);
});
test('incomplete Responses retain measured usage but are not delivered as a finished board',async t=>{
  const p=createCloudflareReasoning({database:fixture(t),credentials:()=>config,
    fetch:async()=>Response.json({result:{status:'incomplete',output_text:'Partial',usage:{input_tokens:1000,output_tokens:8192}}})});
  const r=await p.send(turn,undefined,[],new AbortController().signal);
  assert.equal(r.ok,false);
  assert.equal(p.info().last?.outputTokens,8192);
});
