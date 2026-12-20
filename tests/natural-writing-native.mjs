import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,readdirSync,writeFileSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {_electron,chromium} from 'playwright';
import {planBoardNarration} from '../src/core/pilot-narration.ts';

const ref=process.env.MINIMA_WRITING_REFERENCE;
const source=process.env.MINIMA_WRITING_CACHE;
assert.ok(ref&&source,'Supply a read-only prototype folder and Minima cache directory for this local check.');
const digest=v=>createHash('sha256').update(v).digest('hex');
const hash=digest('local-private-board');
const owner=readdirSync(join(source,'pilot-voice-v1')).find(x=>/^[a-f0-9]{64}$/.test(x)&&readdirSync(source).includes('voice-chats-'+x.slice(0,24)+'.json'));
assert.ok(owner);
const latest=JSON.parse(readFileSync(join(source,'voice-chats-'+owner.slice(0,24)+'.json'),'utf8'));
const candidate=latest.chats.flatMap(c=>c.turns.map(t=>({c,t}))).find(({t})=>t.reply?.includes('Why water sticks'));
assert.ok(candidate,'The benchmark narration is missing from the cache.');
const {c,t}=candidate;
const plan=planBoardNarration(t.reply);
assert.equal(plan.mode,'teaching');
const audio=plan.cues.map(({say})=>{
  const key=digest(JSON.stringify({model:'maya-2-native',voice:'Bunty',response_format:'pcm',input:say}));
  const entry=JSON.parse(readFileSync(join(source,'pilot-voice-v1',owner,key+'.json'),'utf8'));
  assert.ok(entry.references.some(x=>x.responseId===t.id&&x.conversationId===c.id));
  return {key,audio:entry.audio};
});
assert.equal(audio.length,3);
const profile=mkdtempSync(join(tmpdir(),'minima-writing-qa-'));
let app, browser;
try{
  const first={id:randomUUID(),turns:[{id:randomUUID(),prompt:'Cached writing benchmark',reply:t.reply}]};
  const mathPayload={title:'Derivation',blocks:[{type:'math',latex:'x=2',steps:['2x=4','x=2']}],
    teaching:[{say:plan.cues[0].say,reveal:['title','block-0']}],d:{v:1,visuals:[
      {id:'writing',k:'svg',alt:'Handwritten direction',nodes:[{k:'ink',id:'arrow',at:[100,100],text:'direction',mark:'arrow'}]},
    ],actions:[{k:'write',id:'arrow',c:0,at:0,to:650}]}};
  // The synthetic lesson deliberately uses the same cached audio string. It only tests rendering.
  const second={id:randomUUID(),turns:[{id:randomUUID(),prompt:'Equation and stroke benchmark',reply:'MINIMA_BOARD_V1\n'+JSON.stringify(mathPayload)}]};
  writeFileSync(join(profile,'voice-chats-'+hash.slice(0,24)+'.json'),JSON.stringify({folders:[],chats:[first,second]}));
  const folder=join(profile,'pilot-voice-v1',hash);mkdirSync(folder,{recursive:true});
  for(const {key,audio:pcm} of audio)writeFileSync(join(folder,key+'.json'),JSON.stringify({audio:pcm,references:[]}));
  app=await _electron.launch({args:['.','--user-data-dir='+profile],env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''}});
  await app.evaluate(({app,session},expected)=>{
    if(app.getPath('userData')!==expected)throw Error('Wrong test profile');
    const cancel=(_d,done)=>done({cancel:true});
    for(const ses of [session.defaultSession,session.fromPartition('minima-ask-dot')])
      ses.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},cancel);
    globalThis.fetch=async()=>{throw Error('Offline test')};
  },profile);
  const page=await app.firstWindow();page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.getByRole('textbox',{name:'Question',exact:true}).waitFor();
  async function open(prompt){
    await page.getByRole('button',{name:'Conversation history',exact:true}).click();
    await page.getByRole('button',{name:prompt,exact:true}).click();
  }
  await open(first.turns[0].prompt);
  const dimensions=()=>page.locator('.mp-lesson').evaluate(el=>{const r=el.getBoundingClientRect();return [r.width,r.height];});
  const before=await dimensions();
  await page.getByLabel('Playback speed').selectOption('2');
  await page.getByRole('button',{name:'Read aloud',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.mp-writing [data-ink-target=block-0] [data-ink-state=wet][data-ink=word]').length>0);
  assert.deepEqual(await dimensions(),before);
  assert.equal(await page.locator('.mp-writing [data-ink-state=wet]').first().evaluate(el=>getComputedStyle(el).maskImage!=='none'),true);
  assert.ok(await page.locator('.mp-writing [data-ink-state=hidden]').count()>0);
  const proof=process.env.MINIMA_WRITING_PROOF;
  if(proof)await page.locator('.mp-answer').screenshot({path:join(proof,'minima-live-ink.png'),animations:'disabled'});
  await page.waitForFunction(()=>document.querySelector('[data-legacy-visual=shown]'),{},{timeout:16000});
  assert.deepEqual(await dimensions(),before);
  await page.getByRole('button',{name:'Replay',exact:true}).waitFor();
  await page.getByRole('button',{name:'Replay',exact:true}).waitFor({state:'visible'});
  await page.waitForFunction(()=>!document.querySelector('.mp-writing'),{},{timeout:42000});
  assert.deepEqual(await dimensions(),before);
  assert.equal(await page.locator('[data-ink-state=hidden]').count(),0);
  await page.getByRole('button',{name:'Replay',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.mp-writing [data-ink-state=hidden]').length>5);
  await open(second.turns[0].prompt);
  assert.equal(await page.locator('.mp-equation-steps .katex-display').count(),2);
  assert.equal(await page.locator('.mp-writing-marks path').count(),2);
  assert.equal(await page.locator('.mp-writing').count(),0);
  await page.getByRole('button',{name:'Read aloud',exact:true}).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('.mp-writing-marks path')].some(p=>Number(p.style.strokeDashoffset)>0&&Number(p.style.strokeDashoffset)<1));
  assert.equal(await page.locator('.mp-equation-steps .katex-display').count(),2);
  if(proof)await page.locator('.mp-answer').screenshot({path:join(proof,'minima-live-derivation.png'),animations:'disabled'});
  await page.waitForFunction(()=>!document.querySelector('.mp-writing'),{},{timeout:22000});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.getByRole('button',{name:'Replay',exact:true}).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('.mp-writing .mp-writing-marks path')].some(p=>p.style.strokeDashoffset==='0'));
  assert.equal(await page.locator('.mp-writing [data-ink-state=wet]').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Production board: actual cached narration, 2x playback, replay reset, fixed layout, atomic KaTeX steps, real sequential strokes, reduced motion.');
  const chrome=process.env.CHROME_PATH;
  if(chrome&&proof){
    browser=await chromium.launch({executablePath:chrome,args:['--disable-background-networking','--disable-gpu']});
    const p=await browser.newPage({viewport:{width:1366,height:768}});
    await p.route(/^https?:/,r=>r.abort());
    await p.goto(pathToFileURL(join(ref,'Minima-Writing.html')).href);
    await p.evaluate(()=>init);
    await p.evaluate(()=>{setStarted(true);media.pause();frame(3.52)});
    await p.screenshot({path:join(proof,'prototype-live-ink.png')});
  }
}finally{
  if(browser)await browser.close();
  if(app)await app.close();
  if(dirname(profile)===tmpdir()&&profile.startsWith(join(tmpdir(),'minima-writing-qa-')))rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
