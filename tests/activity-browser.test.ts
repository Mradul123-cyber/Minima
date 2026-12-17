import assert from 'node:assert/strict';
import test from 'node:test';
import { startFocusBrowser } from '../src/desktop/focus-browser';
import type { BrowserVisit } from '../src/desktop/focus-browser';

test('isolated browser relay uses exact origin, secret and foreground; unknown and close fail open',async()=>{
  const id='a'.repeat(32),secret='x'.repeat(42);
  const seen:(BrowserVisit|null)[]=[];
  let foreground='chrome.exe', allowed=true;
  const relay=await startFocusBrowser({port:0,secret,extensionIds:[id],getForegroundBrowser:()=>foreground,onVisit:v=>seen.push(v),shouldBlock:v=>allowed&&v.target==='youtube.com/shorts'});
  async function send(body:object,origin='chrome-extension://'+id,key=secret){
    const r=await fetch('http://127.0.0.1:'+relay.port+'/v1/tab',{method:'POST',headers:{origin,authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body)});
    return {status:r.status,...await r.json() as {block:boolean}};
  }
  const shorts={browser:'chrome',domain:'youtube.com',category:'shorts'};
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

test('YouTube usage drops raw metadata, corrections take precedence, and temporary allow is bound to the current resource', async () => {
  const id = 'a'.repeat(32), other = 'b'.repeat(32), secret = 'z'.repeat(42);
  const seen: (BrowserVisit | null)[] = [];
  let foreground = 'msedge.exe';
  let smart = false;
  let correction: 'educational' | undefined;
  let allowed: string | undefined;
  const relay = await startFocusBrowser({
    port: 0, secret, extensionIds: [id, other], getForegroundBrowser: () => foreground, onVisit: visit => seen.push(visit),
    wantsYoutubeMetadata: () => smart,
    correction: key => key === 'youtube:abcdefG1234' ? correction : undefined,
    shouldBlock: visit => visit.classification === 'distracting' && visit.resourceKey !== allowed,
    onCorrect: visit => { assert.equal(visit.resourceKey, 'youtube:abcdefG1234'); correction = 'educational'; return true; },
    onAllow: (visit, mins) => { assert.equal(mins, 15); allowed = visit.resourceKey; return true; },
  });
  async function send(path: string, body: Record<string, unknown>, origin = id) {
    const response = await fetch('http://127.0.0.1:' + relay.port + '/v1/' + path, {
      method: 'POST', headers: { origin: 'chrome-extension://' + origin, authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
      body: JSON.stringify({ browser: 'edge', ...body }),
    });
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
    assert.deepEqual(seen.at(-1), { ...watch, browser: 'edge', target: 'www.youtube.com/watch', resourceKey: 'youtube:abcdefG1234', classification: 'distracting' });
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
    assert.equal((await send('allow', { key: second.overrideKey, minutes: 15 })).status, 200);
    assert.equal(allowed, 'youtube:abcdefG1235');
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
