import assert from 'node:assert/strict';
import test from 'node:test';
import { startFocusBrowser } from './focus-transport-fixture';
import type { BrowserVisit } from '../src/desktop/focus-browser';

test('isolated browser relay uses exact origin, secret and foreground; unknown and close fail open',async()=>{
  const id='a'.repeat(32),secret='x'.repeat(42);
  const seen:(BrowserVisit|null)[]=[];
  let foreground='chrome.exe', allowed=true;
  const relay=await startFocusBrowser({port:0,secret,extensionIds:[id],getForegroundBrowser:()=>foreground,onVisit:v=>seen.push(v),shouldBlock:v=>allowed&&v.target==='youtube.com/shorts'});
  async function send(body:object,origin='chrome-extension://'+id,key=secret){
    const r=await relay.call('tab',body,origin,key);
    return {status:r.status,...await r.json() as {block:boolean}};
  }
  const shorts={browser:'chrome',domain:'youtube.com',category:'shorts',canBlock:true};
  try{
    assert.equal((await send(shorts,'https://youtube.com')).status,403);
    assert.equal((await send(shorts,undefined,'not authorized')).status,403);
    assert.equal(seen.length,0);
    foreground='notepad.exe';
    assert.equal((await send(shorts)).block,false);
    assert.equal(seen.length,0);
    foreground='chrome.exe';
    assert.equal((await send(shorts)).block,true);
    assert.deepEqual(seen[0],{...shorts,target:'youtube.com/shorts',resourceKey:'youtube.com/shorts',classification:'uncertain'});
    assert.equal((await send({...shorts,category:'watch'})).block,false);
    allowed=false;
    assert.equal((await send(shorts)).block,false);
    assert.equal((await send({browser:'chrome'})).block,false);
    assert.equal(seen.at(-1),null);
  }finally{relay.close();}
});

test('YouTube usage drops raw metadata, corrections take precedence and the former allow endpoint is rejected', async () => {
  const id = 'a'.repeat(32), other = 'b'.repeat(32), secret = 'z'.repeat(42);
  const seen: (BrowserVisit | null)[] = [];
  let foreground = 'msedge.exe';
  let smart = false;
  let correction: 'educational' | undefined;
  const relay = await startFocusBrowser({
    port: 0, secret, extensionIds: [id, other], getForegroundBrowser: () => foreground, onVisit: visit => seen.push(visit),
    wantsYoutubeMetadata: () => smart,
    correction: key => key === 'youtube:abcdefG1234' ? correction : undefined,
    shouldBlock: visit => visit.classification === 'distracting',
    onCorrect: visit => { assert.equal(visit.resourceKey, 'youtube:abcdefG1234'); correction = 'educational'; return true; },
  });
  async function send(path: string, body: Record<string, unknown>, origin = id) {
    const response = await relay.call(path,{browser:'edge',canBlock:true,...body},'chrome-extension://'+origin);
    return { status: response.status, ...await response.json() as { block: boolean; overrideKey?: string; canCorrect?: boolean; metadataKey?: string } };
  }
  const watch = { domain: 'www.youtube.com', category: 'watch' };
  const video = { videoId: 'abcdefG1234', title: 'Try Not To Laugh', channel: 'Example' };
  try {
    const withoutPolicy = await send('tab', { ...watch, youtube: {videoId: video.videoId} });
    assert.equal(withoutPolicy.metadataKey, undefined);
    assert.equal((await send('tab', { ...watch, youtube: video })).block, false);
    smart = true;
    assert.equal((await send('tab', { ...watch, youtube: video })).block, false, 'unsolicited title is ignored even under Smart');
    async function inspect(candidate: typeof video) {
      const probe = await send('tab', { ...watch, youtube: {videoId: candidate.videoId} });
      return probe.metadataKey ? send('tab', { ...watch, youtube: { ...candidate, metadataKey:probe.metadataKey } }) : probe;
    }
    const first = await inspect(video);
    assert.equal(first.block, true);
    assert.ok(first.overrideKey);
    assert.deepEqual(seen.at(-1), { ...watch, browser: 'edge', target: 'www.youtube.com/watch', resourceKey: 'youtube:abcdefG1234', canBlock:true, classification: 'distracting' });
    const cached = await send('tab', { ...watch, youtube: { videoId: video.videoId } });
    assert.equal(cached.overrideKey, first.overrideKey);
    assert.equal(cached.metadataKey, undefined);
    smart = false;
    assert.equal((await send('tab', { ...watch, youtube: { videoId:video.videoId } })).block, false, 'cached classifications must also obey policy');
    smart = true;
    const reopened = await inspect(video);
    assert.equal((await send('allow', { key: reopened.overrideKey, minutes: 15 }, other)).status, 403);
    assert.equal((await send('allow', { key: reopened.overrideKey, minutes: 31 })).status, 403);
    foreground = 'notepad.exe';
    assert.equal((await send('allow', { key: reopened.overrideKey, minutes: 15 })).status, 403);
    foreground = 'msedge.exe';
    const previousKey = (await inspect(video)).overrideKey;
    const second = await inspect({ ...video, videoId: 'abcdefG1235' });
    assert.notEqual(second.overrideKey, previousKey);
    assert.equal((await send('allow', { key: previousKey, minutes: 15 })).status, 403);
    assert.equal((await send('allow', { key: second.overrideKey, minutes: 15 })).status, 403);
    assert.equal((await inspect({ ...video, videoId:'abcdefG1235' })).block,true);
    assert.equal((await send('allow', { key: second.overrideKey, minutes: 15 })).status, 403);
    const third = await inspect(video);
    assert.equal(third.block, true);
    assert.equal(third.canCorrect, true);
    assert.equal((await send('correct', { key: third.overrideKey }, other)).status, 403);
    assert.equal((await send('correct', { key: third.overrideKey })).status, 200);
    assert.equal((await send('tab', { ...watch, youtube: video })).block, false);
    assert.equal(seen.at(-1)?.classification, 'productive');
  } finally { relay.close(); }
});

const favicon='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2kEwAAAAASUVORK5CYII=';
test('favicon grant requires permission signal, exact active visit, and authenticated origin; grants are single-use',async()=>{
  const id='a'.repeat(32),other='b'.repeat(32),secret='y'.repeat(42);
  let allowed=true,blocked=false,foreground='chrome.exe';
  const images:string[]=[];
  const relay=await startFocusBrowser({port:0,secret,extensionIds:[id,other],getForegroundBrowser:()=>foreground,onVisit:()=>{},
    shouldBlock:()=>blocked,wantsFavicon:()=>allowed,onFavicon:(visit,png)=>{images.push(visit.domain+':'+png);return true;}});
  async function send(path:string,body:object,origin=id,bearer=secret){
    const r=await relay.call(path,{browser:'chrome',canBlock:true,...body},'chrome-extension://'+origin,bearer);
    return {status:r.status,...await r.json() as {faviconKey?:string}};
  }
  const website={domain:'example.org',category:'home'};
  const request={...website,wantFavicon:true};
  try{
    assert.equal((await send('tab',website)).faviconKey,undefined);
    allowed=false;assert.equal((await send('tab',request)).faviconKey,undefined);allowed=true;
    blocked=true;assert.equal((await send('tab',request)).faviconKey,undefined);blocked=false;
    const initial=await send('tab',request);
    assert.ok(initial.faviconKey);
    const upload={key:initial.faviconKey,domain:website.domain,png:favicon};
    assert.equal((await send('favicon',upload,other)).status,403);
    assert.equal((await send('favicon',upload,id,'invalid')).status,403);
    assert.equal((await send('favicon',{...upload,domain:'another.example'})).status,403);
    await send('tab',{...request,domain:'another.example'});
    assert.equal((await send('favicon',upload)).status,403);
    const latest={...upload,key:(await send('tab',request)).faviconKey};
    foreground='notepad.exe';assert.equal((await send('favicon',latest)).status,403);foreground='chrome.exe';
    allowed=false;assert.equal((await send('favicon',latest)).status,403);allowed=true;
    const malformed={...latest,png:'data:image/svg+xml;base64,PHN2Zz4='};
    assert.equal((await send('favicon',malformed)).status,400);
    assert.equal((await send('favicon',latest)).status,403);
    const valid={...latest,key:(await send('tab',request)).faviconKey};
    assert.equal((await send('favicon',valid)).status,200);
    assert.equal((await send('favicon',valid)).status,403);
    assert.deepEqual(images,['example.org:'+favicon]);
  }finally{relay.close();}
});
test('a site needs a Chrome blocking grant; revoking it cancels an existing overlay lease',async()=>{
  const id='a'.repeat(32),secret='x'.repeat(42),visits:BrowserVisit[]=[];
  const relay=await startFocusBrowser({port:0,secret,extensionIds:[id],getForegroundBrowser:()=> 'chrome.exe',
    onVisit:visit=>{if(visit)visits.push(visit);},shouldBlock:()=>true});
  const active={browser:'chrome',domain:'discord.com',category:'other'};
  async function send(path:string,body:object){
    const result=await relay.call(path,body,'chrome-extension://'+id);
    return {status:result.status,...(await result.json() as {block:boolean;overrideKey?:string})};
  }
  try{
    assert.equal((await send('tab',active)).block,false);
    assert.equal((await send('tab',{...active,canBlock:false})).block,false);
    const granted=await send('tab',{...active,canBlock:true});
    assert.equal(granted.block,true);
    assert.ok(granted.overrideKey);
    assert.equal((await send('tab',{...active,canBlock:false})).block,false);
    assert.equal(visits.at(-1)?.canBlock,false);
    assert.equal((await send('allow',{browser:'chrome',key:granted.overrideKey,minutes:5})).status,403);
  }finally{relay.close();}
});