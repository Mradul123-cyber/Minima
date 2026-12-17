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
    assert.deepEqual(seen[0],{...shorts,target:'youtube.com/shorts'});
    assert.equal((await send({...shorts,category:'watch'})).block,false);
    allowed=false;
    assert.equal((await send(shorts)).block,false);
    assert.equal((await send({browser:'chrome'})).block,false);
    assert.equal(seen.at(-1),null);
  }finally{relay.close();}
});
