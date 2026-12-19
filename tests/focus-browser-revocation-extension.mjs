import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {attachNativeFixture} from './native-extension-fixture.mjs';

const background=readFileSync(new URL('../browser-extension/background.js',import.meta.url),'utf8');
const id='35f959f9-4041-4496-b5da-88465f1cec09',browser='chrome';
const own='chrome-extension://abcdefghijklmnopabcdefghijklmnop/';
const owned={permissions:['tabs','scripting','favicon'],origins:['https://discord.com/*','http://*/*']};
let grants={permissions:['storage','nativeMessaging',...owned.permissions],origins:['chrome://settings/*',...owned.origins]};
const removals=[], closed=[], acks=[], hellos=[];
const event=()=>({addListener(){}});
let time=10000,fail=true;
const chrome={
  runtime:{id:own.split('/')[2],getURL:path=>own+path,onMessage:event()},
  extension:{isAllowedIncognitoAccess:async()=>true},
  windows:{getLastFocused:async()=>({id:1,focused:false,incognito:false}),onFocusChanged:event()},
  tabs:{query:async()=>[
    {id:1,url:own+'site-review.html?siteApproval=fixture'},
    {id:2,url:own+'tab-access.html?request=fixture'},
    {id:3,url:'https://discord.com'},
    {id:4,url:own+'tab-access.html?request=fixture',incognito:true},
  ],remove:async tab=>closed.push(tab),onActivated:event(),onUpdated:event()},
  permissions:{contains:async request=>request.permissions.every(name=>grants.permissions.includes(name)),
    getAll:async()=>grants,remove:async request=>{
      const item=JSON.parse(JSON.stringify(request));removals.push(item);
      if(!fail)grants={permissions:grants.permissions.filter(name=>!item.permissions.includes(name)),origins:grants.origins.filter(origin=>!item.origins.includes(origin))};
      return !fail;
    },onAdded:event(),onRemoved:event()},
  alarms:{create:async()=>{},onAlarm:event()},storage:{local:{setAccessLevel:async()=>{},remove:async()=>{}}},
};
const sandbox=vm.createContext({chrome,URL,AbortSignal,Date:class extends Date{static now(){return time;}},setInterval:()=>1,clearInterval:()=>{}});
attachNativeFixture(sandbox,chrome,({path,report})=>{
  if(path==='hello'){hellos.push(report);return {status:200,body:{enabled:false,monitoring:false,browserRevocationRequest:id}};}
  if(path==='private-settings'){acks.push(report);return {status:200,body:{}};}
  assert.fail('No browser activity should be reported during revoke');
},browser);
vm.runInContext(background+'\n;globalThis.tick=pulse;',sandbox);
const settle=async()=>{for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));};
await settle();
assert.deepEqual(closed,[1,2],'Only Minima review tabs close');
assert.deepEqual(removals,[owned],'Only extension optional web grants are targeted');
assert.deepEqual(acks,[{id,opened:false,browser}],'Failed removal cannot report success');
assert.equal(hellos[0].browserRevocationSupported,true);
assert.equal(hellos[0].privateGranted,true);
fail=false;time+=3000;
await sandbox.tick();await settle();
assert.deepEqual(acks.at(-1),{id,opened:true,browser});
assert.deepEqual(grants,{permissions:['storage','nativeMessaging'],origins:['chrome://settings/*']});
assert.equal(hellos.at(-1).tabsGranted,false);
assert.equal(hellos.at(-1).privateGranted,true);
time+=3000;
await sandbox.tick();await settle();
assert.equal(removals.length,2,'Acknowledged duplicate must not repeat the browser removal');
console.log('Verified optional grant removal, scoped review cleanup, browser-private preference unchanged, and retry/deduplication.');
