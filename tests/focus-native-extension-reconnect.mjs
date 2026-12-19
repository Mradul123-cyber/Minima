import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {attachNativeFixture} from './native-extension-fixture.mjs';

const source=readFileSync(new URL('../browser-extension/background.js',import.meta.url),'utf8');
const manifest=JSON.parse(readFileSync(new URL('../browser-extension/manifest.json',import.meta.url),'utf8'));
const hash=createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32);
assert.equal([...hash].map(n=>String.fromCharCode(97+parseInt(n,16))).join(''),'fcochicncnjbmlggbmhnpmdpmchaamjl');
assert.equal(manifest.incognito,'spanning');
assert.ok(manifest.permissions.includes('nativeMessaging'));
assert.ok(!manifest.host_permissions);
assert.ok(manifest.optional_permissions.includes('tabs'));

const event=()=>({addListener(){}});
let clock=10000, enabled=false, monitoring=false, tabsGranted=true, tabReads=0;
let desktopOnline=false, closeNext=false;
const requests=[];
const chrome={
  runtime:{id:'fcochicncnjbmlggbmhnpmdpmchaamjl',onMessage:event(),getURL:p=>'chrome-extension://fcochicncnjbmlggbmhnpmdpmchaamjl/'+p},
  storage:{local:{}}, extension:{isAllowedIncognitoAccess:async()=>false},
  tabs:{query:async()=>{tabReads++;return [{id:1,windowId:2,incognito:false,url:'https://study.example/page'}];},onActivated:event(),onUpdated:event()},
  windows:{getLastFocused:async()=>({focused:true,id:2,incognito:false}),onFocusChanged:event()},
  permissions:{contains:async p=>p.permissions.includes('tabs')&&tabsGranted,onAdded:event(),onRemoved:event()},
  alarms:{create:async()=>{},onAlarm:event()}, action:{onClicked:event()},
};
const scope=vm.createContext({URL,AbortSignal,chrome,setInterval:()=>1,Date:class extends Date{static now(){return clock;}},
  fetch(){throw Error('No HTTP transport permitted');}});
const ports=attachNativeFixture(scope,chrome,message=>{
  requests.push(message);
  if(closeNext){closeNext=false;ports.peers.at(-1).disconnect();return;}
  if(!desktopOnline)return {status:503};
  if(message.path==='hello')return {status:200,body:{enabled,monitoring}};
  assert.equal(message.path,'tab');
  return {status:200,body:{block:false}};
});
vm.runInContext(source+'\n;globalThis.repeat=pulse;',scope);
const settle=async()=>{for(let i=0;i<20;i++)await new Promise(resolve=>setImmediate(resolve));};
await settle();
assert.deepEqual(requests.map(x=>x.path),['hello']);
assert.equal(tabReads,0);
const run=async(millis=1800)=>{clock+=millis;await scope.repeat();await settle();};
desktopOnline=true;
await run();
assert.equal(tabReads,0,'Website activity consent off never queries tabs');
enabled=true;
await run();
assert.equal(tabReads,0,'Website activity consent allows approval only while tracking is off');
monitoring=true;
tabsGranted=false;
await run();
assert.equal(requests.at(-1).report.tabsGranted,false);
assert.equal(tabReads,0,'Monitoring cannot replace browser permission');
tabsGranted=true;
await run();
assert.equal(requests.at(-1).path,'tab');
assert.deepEqual(requests.at(-1).report,{browser:'chrome',domain:'study.example',category:'other'});
closeNext=true;
const before=tabReads;
await run();
assert.equal(tabReads,before,'A disconnected native port does not expose tab details');
await run(100);
assert.equal(ports.peers.length,1,'Backoff avoids reconnect loops');
await run();
assert.equal(ports.peers.length,2,'Browser reconnects with no stored secret or ID');
assert.equal(requests.at(-1).path,'tab');
console.log('Native extension stable ID, permissions, offline fail-open, and automatic reconnection passed.');
