import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {attachNativeFixture} from './native-extension-fixture.mjs';

const source=readFileSync(new URL('../browser-extension/background.js',import.meta.url),'utf8');
const id='fcochicncnjbmlggbmhnpmdpmchaamjl';
const url='https://www.youtube.com/watch?v=abcdefghijk&privateQuery=omitted';
const interval=async()=>{for(let i=0;i<25;i++)await new Promise(resolve=>setImmediate(resolve));};
const event=()=>({addListener(){}});
const posts=[],applied=[],closed=[];
let permission=false,desktopOptIn=false,sitePermission=false,queries=0,listener;
const tab={id:5,windowId:9,incognito:true,active:true,url};
const chrome={
  runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,onMessage:{addListener(fn){listener=fn;}}},
  extension:{isAllowedIncognitoAccess:async()=>permission},
  storage:{local:{}},
  tabs:{query:async()=>{queries++;return [{...tab}];},remove:async id=>closed.push(id),onActivated:event(),onUpdated:event()},
  windows:{getLastFocused:async()=>({focused:true,id:tab.windowId,incognito:tab.incognito}),onFocusChanged:event()},
  permissions:{contains:async p=>p.permissions.includes('tabs')||p.permissions.includes('scripting')&&sitePermission,onAdded:event(),onRemoved:event()},
  scripting:{executeScript:async args=>{
    if(args.func.name==='readYoutubeMetadata')return [{result:{title:'A lesson title',channel:'A channel'}}];
    applied.push(args.args);return [];
  }},
  alarms:{create:async()=>{},onAlarm:event()},action:{onClicked:event()},
};
const scope=vm.createContext({URL,AbortSignal,chrome,setInterval:()=>1});
attachNativeFixture(scope,chrome,({path,report})=>{
  posts.push({path,report});
  if(path==='hello')return{status:200,body:{enabled:true,monitoring:true,privateMonitoring:desktopOptIn}};
  if(path==='correct')return{status:200,body:{block:false}};
  assert.equal(path,'tab');
  const eligible=report.canBlock&&report.domain==='www.youtube.com';
  if(eligible&&!report.youtube?.metadataKey)return{status:200,body:{metadataKey:'request-exact-video'}};
  return{status:200,body:{block:eligible,overrideKey:'fixture-lease',canCorrect:true}};
});
vm.runInContext(source+'\n;globalThis.runPulse=pulse;',scope);
const run=async()=>{await scope.runPulse();await interval();};
await interval();
assert.equal(queries,0,'No private tab query without either opt-in');
assert.ok(posts.every(item=>!item.report.domain));
desktopOptIn=true;
await run();
assert.equal(queries,0,'Desktop consent cannot replace browser opt-in');
permission=true;desktopOptIn=false;
await run();
assert.equal(queries,0,'Browser consent cannot replace Minima opt-in');
desktopOptIn=true;
await run();
const tracked=posts.at(-1);
assert.deepEqual(tracked.report,{browser:'chrome',domain:'www.youtube.com',category:'watch',private:true,youtube:{videoId:'abcdefghijk'}});
assert.equal(applied.length,0,'Observing with consent does not grant scripting access');
sitePermission=true;
await run();
const enhanced=posts.at(-1);
assert.equal(enhanced.report.private,true);
assert.equal(enhanced.report.youtube.title,'A lesson title');
assert.ok(!JSON.stringify(posts).includes('privateQuery'),'Raw URL cannot leave browser');
assert.equal(applied.at(-1)[3],true);
const sender={id,frameId:0,tab:{...tab},url};
const action=(type,from)=>new Promise(resolve=>listener({type,key:'fixture-lease'},from,resolve));
assert.equal((await action('minima-back',{...sender,tab:{...tab,incognito:false}})).ok,false,'Cannot reuse private block in regular tab');
assert.equal((await action('minima-back',{...sender,url:url+'#wrong'})).ok,false,'Exact private page must match');
permission=false;
assert.equal((await action('minima-back',sender)).ok,false,'Revoked browser permission forbids stale private action');
assert.deepEqual(closed,[]);
const before=queries;
await run();
assert.equal(queries,before);
assert.equal(applied.at(-1)[3],false,'Any previous private lease is released on consent change');
console.log('Private opt-ins, minimized native payloads, exact private tab/block permissions, and revocation passed.');
