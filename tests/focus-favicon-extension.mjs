import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {attachNativeFixture} from './native-extension-fixture.mjs';

const source=readFileSync(new URL('../browser-extension/background.js',import.meta.url),'utf8');
const tiny=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2kEwAAAAASUVORK5CYII=','base64');
const websitePng=Buffer.from(tiny);
websitePng[45]^=1; // Payload differentiation; the worker checks the browser-provided PNG header.
const grant='fixture-favicon-key-1234';
const id='abcdefghijklmnopabcdefghijklmnop';
const pageUrl='https://example.edu/lesson?privateExample=1#topic';
const internalPrefix='chrome-extension://'+id+'/_favicon/';

async function scenario(testCase){
  const posts=[],cacheReads=[],listeners=new Map();
  let hasFavicon=testCase.permission!==false;
  let privateAccess=false;
  const tab={id:21,windowId:31,url:pageUrl,active:true,incognito:testCase.private===true,
    favIconUrl:'https://must-not-fetch.example/favicon.png'};
  const event=name=>({addListener(callback){listeners.set(name,callback);}});
  const chrome={
    runtime:{id,getURL(path){return 'chrome-extension://'+id+path;},onMessage:event('message')},
    storage:{local:{get:async()=>({secret:'fixture-secret-not-real',browser:'chrome'})},onChanged:event('storage')},
    extension:{isAllowedIncognitoAccess:async()=>privateAccess},
    tabs:{query:async()=>[{...tab}],onActivated:event('activate'),onUpdated:event('updated')},
    permissions:{contains:async request=>!request.permissions.includes('favicon')||hasFavicon,onAdded:event('added'),onRemoved:event('removed')},
    windows:{getLastFocused:async()=>({focused:true,id:31,incognito:tab.incognito}),onFocusChanged:event('focus')},
    alarms:{onAlarm:event('watchdog'),create:async()=>{}},
    action:{onClicked:event('click')},
  };
  const sandbox=vm.createContext({URL,AbortSignal,chrome,btoa,clearInterval(){},setInterval(){return 1;},fetch:async (url,init)=>{
    const href=String(url);
    assert.ok(href.startsWith(internalPrefix),'No remote favicon fetch allowed');
    const query=new URL(href).searchParams;
    assert.equal(query.get('size'),'32');
    const candidate=query.get('pageUrl');
    cacheReads.push(candidate);
    const sentinel=candidate==='https://minima-favicon-probe.invalid/';
    if(!sentinel){
      if(testCase.navigation) tab.url='https://example.edu/replacement';
      if(testCase.revoke) hasFavicon=false;
      if(testCase.incognitoAccess){privateAccess=true;tab.incognito=true;}
    }
    const bytes=sentinel||testCase.generic?tiny:testCase.oversize?new Uint8Array(9000):websitePng;
    return new Response(bytes,{headers:{'Content-Type':'image/png'}});
  }});
  attachNativeFixture(sandbox,chrome,({path,report})=>{
    if(path==='hello')return {status:200,body:{enabled:true,monitoring:true}};
    posts.push({path,payload:report});
    return {status:200,body:testCase.noGrant?{block:false}:{block:false,faviconKey:grant}};
  });
  vm.runInContext(source+'\n;globalThis.repeatPulse=pulse;',sandbox);
  for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));
  return {posts,cacheReads,repeat:async()=>{
    await sandbox.repeatPulse();
    for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));
  }};
}
let result=await scenario({});
assert.deepEqual(result.posts.map(x=>x.path),['tab','favicon']);
assert.deepEqual(result.posts[0].payload,{browser:'chrome',domain:'example.edu',category:'other',wantFavicon:true});
assert.deepEqual(result.posts[1],{path:'favicon',payload:{browser:'chrome',domain:'example.edu',key:grant,
  png:'data:image/png;base64,'+websitePng.toString('base64')}});
assert.ok(result.cacheReads.includes(pageUrl),'Full URL is confined to the internal Chromium lookup');
await result.repeat();
assert.equal(result.posts.at(-1).path,'tab');
assert.equal(result.posts.at(-1).payload.wantFavicon,undefined,'Recent successful icons do not request a new grant');
for(const testCase of [{permission:false},{private:true},{noGrant:true},{navigation:true},{revoke:true},{incognitoAccess:true},{generic:true},{oversize:true}]){
  result=await scenario(testCase);
  assert.deepEqual(result.posts.map(x=>x.path),['tab'],JSON.stringify(testCase));
  if(testCase.permission===false||testCase.private||testCase.noGrant)assert.equal(result.cacheReads.length,0);
  if(testCase.permission===false||testCase.private)assert.equal(result.posts[0].payload.wantFavicon,undefined);
  if(testCase.generic){await result.repeat();assert.equal(result.posts.at(-1).payload.wantFavicon,undefined);}
}
console.log('Focus extension favicon grants, fallbacks, revocation, navigation, bounds and local-only transport passed.');
