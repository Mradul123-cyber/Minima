import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {attachNativeFixture} from './native-extension-fixture.mjs';

const background=readFileSync(new URL('../browser-extension/background.js',import.meta.url),'utf8');
const review=readFileSync(new URL('../browser-extension/site-approval.js',import.meta.url),'utf8');
const extension='chrome-extension://abcdefghijklmnopabcdefghijklmnop/';
const requestId='1851ab6a-af0e-4445-a2af-c626577fb6ee';
const hosts=['discord.com','www.youtube.com'];
const secret='fixture-not-secret-'.repeat(3);
const url=extension+'site-review.html?siteApproval='+requestId;
const settle=async()=>{for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));};

async function workerTest(reuse=false){
  const posted=[],opened=[],focused=[],activated=[];
  let onMessage,onRemoved;
  const event=()=>({addListener(){}});
  const chrome={
    runtime:{id:'abcdefghijklmnopabcdefghijklmnop',getURL:path=>extension+path.replace(/^\//,''),onMessage:{addListener:callback=>{onMessage=callback;}}},
    storage:{local:{get:async()=>({secret,browser:'edge'})},onChanged:event()},
    extension:{isAllowedIncognitoAccess:async()=>false},
    windows:{getLastFocused:async()=>({id:11,focused:false,incognito:false}),update:async (id,options)=>focused.push({id,...options}),onFocusChanged:event()},
    tabs:{query:async()=>[],create:async args=>opened.push(args),onRemoved:{addListener:cb=>{onRemoved=cb;}},update:async (id,options)=>activated.push({id,...options}),onActivated:event(),onUpdated:event()},
    permissions:{contains:async opts=>opts.permissions.includes('tabs')||(reuse&&opts.permissions.includes('scripting')&&opts.origins.length===hosts.length*2),onAdded:event(),onRemoved:event()},
    alarms:{create:async()=>{},onAlarm:event()},action:{onClicked:event()},
  };
  const sandbox=vm.createContext({chrome,AbortSignal,URL,Date:class extends Date{static now(){return clock;}},setInterval:()=>1,clearInterval:()=>{}});
  attachNativeFixture(sandbox,chrome,({path,report})=>{
    if(path==='hello')return {status:200,body:{enabled:true,monitoring:false}};
    posted.push({path,poll:report});
    return {status:200,body:path==='site-permissions'?{request:{id:requestId,sites:hosts}}:{block:false}};
  },'edge');
  let clock=10000;
  vm.runInContext(background+'\n;globalThis.repeat=pulse;',sandbox);
  await settle();
  assert.deepEqual(posted.find(row=>row.path==='site-permissions'),{
    path:'site-permissions',poll:{browser:'edge',action:'poll'},
  });
  if(reuse){
    assert.deepEqual(posted.find(row=>row.poll.action==='reuse'),{path:'site-permissions',poll:{browser:'edge',action:'reuse',id:requestId,granted:hosts}});
    assert.deepEqual([opened,focused,activated],[[],[],[]]);
    return;
  }
  assert.ok(opened.length===1,'Desktop can issue an approval while no browser window is focused');
  assert.equal(opened[0].url,url);
  assert.equal(opened[0].windowId,11);
  assert.equal(focused[0].focused,true);
  assert.ok(!opened[0].url.includes('discord')&&!opened[0].url.includes(secret));
  clock+=5000;
  await sandbox.repeat();
  await settle();
  assert.equal(opened.length,1,'Repeated delivery of the same ID does not open another review tab');
  const tab={id:41,windowId:11,incognito:false};
  onMessage({type:'minima-focus-approval',id:requestId},{id:chrome.runtime.id,url:extension+'site-review.html',tab});
  await settle();
  assert.equal(activated.length,0);
  onMessage({type:'minima-focus-approval',id:requestId},{id:chrome.runtime.id,url,tab});
  await settle();
  assert.deepEqual(activated,[{id:41,active:true}]);
  assert.deepEqual(focused.at(-1),{id:11,focused:true});
  onMessage({type:'minima-focus-review',id:requestId,action:'read'},{id:chrome.runtime.id,url,tab},()=>{});
  await settle();
  onRemoved(tab.id);
  await settle();
  assert.deepEqual(posted.at(-1),{path:'site-permissions',poll:{browser:'edge',action:'cancel',id:requestId}});
}

async function reviewTest(options={}){
  const elements=new Map(),posted=[],asked=[],granted=new Set(options.already??[]);
  const element=key=>{
    if(!elements.has(key))elements.set(key,{hidden:false,disabled:true,textContent:'',replaceChildren(...children){this.children=children;}});
    return elements.get(key);
  };
  const document={getElementById:element,createElement:()=>({textContent:''})};
  let permissionRemoved;
  const chrome={
    runtime:{sendMessage:async message=>{
      if(message.type!=='minima-focus-review')return;
      const {type,...payload}=JSON.parse(JSON.stringify(message));void type;
      posted.push(payload);
      return {ok:true,body:payload.action==='read'?{request:{id:options.wrongId?'different-id':requestId,sites:options.sites??hosts}}:undefined};
    }},
    permissions:{
      onRemoved:{addListener:callback=>{permissionRemoved=callback;}},
      contains:async opts=>!opts.origins||opts.origins.every(pattern=>granted.has(pattern)),
      request: opts=>{
        asked.push(JSON.parse(JSON.stringify(opts)));
        for(const pattern of opts.origins) if(!options.partial||pattern.includes('discord.com'))granted.add(pattern);
        return Promise.resolve(!options.partial);
      },
    },
  };
  const sandbox=vm.createContext({document,chrome,URL,AbortSignal,location:{href:options.url??url}});
  vm.runInContext(review,sandbox);
  await settle();
  return {element,posted,asked,disconnect:()=>permissionRemoved({permissions:['tabs']})};
}

await workerTest();
await workerTest(true);
const requested=hosts.flatMap(host=>['https://'+host+'/*','http://'+host+'/*']);
let result=await reviewTest({partial:true});
assert.deepEqual(result.element('site-approval-list').children.map(item=>item.textContent),hosts);
assert.deepEqual(result.posted,[{action:'read',id:requestId},{action:'present',id:requestId}]);
assert.deepEqual(result.asked,[]);
result.element('site-approval-allow').onclick({isTrusted:false});
assert.deepEqual(result.asked,[]);
result.element('site-approval-allow').onclick({isTrusted:true});
assert.deepEqual(result.asked,[{permissions:['scripting'],origins:requested}],'Permission prompt is requested synchronously in the trusted click');
await settle();
assert.deepEqual(result.posted.at(-1),{action:'complete',id:requestId,granted:['discord.com']});

result=await reviewTest();
result.element('site-approval-cancel').onclick({isTrusted:true});
await settle();
assert.deepEqual(result.asked,[]);
assert.deepEqual(result.posted.at(-1),{action:'cancel',id:requestId});

result=await reviewTest();
result.disconnect();
assert.equal(result.element('site-approval-allow').disabled,true);
result.element('site-approval-allow').onclick({isTrusted:true});
assert.deepEqual(result.asked,[]);
assert.equal(result.posted.length,2);

result=await reviewTest({already:requested.filter(origin=>origin.includes('discord.com'))});
result.element('site-approval-allow').onclick({isTrusted:true});
await settle();
assert.deepEqual(result.asked[0].origins,requested.filter(origin=>origin.includes('youtube.com')));
assert.deepEqual(result.posted.at(-1),{action:'complete',id:requestId,granted:hosts});

result=await reviewTest({already:requested});
assert.deepEqual(result.asked,[]);
assert.deepEqual(result.posted.at(-1),{action:'complete',id:requestId,granted:hosts});

const all=Array.from({length:75},(_,i)=>'site'+i+'.example');
result=await reviewTest({sites:all});
assert.equal(result.element('site-approval-list').children.length,all.length);
result.element('site-approval-allow').onclick({isTrusted:true});
await settle();
assert.equal(result.asked.length,1);
assert.equal(result.asked[0].origins.length,150);
assert.deepEqual(result.posted.at(-1),{action:'complete',id:requestId,granted:all});

for(const options of [{wrongId:true},{sites:['*.discord.com']},{sites:['discord.com/path']},{sites:['https://discord.com']},
  {sites:Array.from({length:401},(_,i)=>'a'+i+'.example')},{url:extension+'site-review.html?siteApproval=garbage'}]){
  result=await reviewTest(options);
  assert.deepEqual(result.asked,[]);
  assert.ok(result.element('site-approval-allow').disabled);
  assert.ok(!result.posted.some(row=>row.action==='complete'));
}

console.log('Batch website approval polls independently, opens once, displays exact hosts, requires a direct click, and reports verified grants only.');
