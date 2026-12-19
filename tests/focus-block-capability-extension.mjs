import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {attachNativeFixture} from './native-extension-fixture.mjs';

const source=readFileSync(new URL('../browser-extension/background.js',import.meta.url),'utf8');
const id='abcdefghijklmnopabcdefghijklmnop';
const discord='https://discord.com/channels/test?private=1';
const settle=async()=>{for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));};

async function scenario(options={}){
  const listeners=new Map(),posts=[],checks=[],leases=[],closed=[];
  const allowed=new Set(options.origins??[]);
  let active={id:4,windowId:12,active:true,incognito:!!options.private,url:options.url??discord};
  const event=name=>({addListener(fn){listeners.set(name,fn);}});
  const chrome={
    runtime:{id,getURL:path=>'chrome-extension://'+id+path,onMessage:event('message')},
    storage:{local:{get:async()=>({secret:'isolated-fixture-token',browser:options.browser??'chrome'})},onChanged:event('storage')},
    extension:{isAllowedIncognitoAccess:async()=>false},
    tabs:{query:async()=>[{...active}],remove:async tabId=>closed.push(tabId),onActivated:event('active'),onUpdated:event('updated')},
    permissions:{
      contains:async request=>{
        if(request.permissions.includes('tabs'))return true;
        if(!request.permissions.includes('scripting'))return false;
        assert.deepEqual(Array.from(request.permissions),['scripting']);
        checks.push(...request.origins);
        if(options.containsError)throw Error('Native permission service unavailable');
        const origin=request.origins[0];
        if(options.revokeWhileChecking&&checks.length===1){
          listeners.get('removed')({origins:[origin]});
          allowed.delete(origin);
          return true; // In-flight answer was true, but the removal event makes it stale.
        }
        if(options.navigateWhileChecking&&checks.length===1){
          active={...active,url:'https://other.example/next'};
          listeners.get('updated')(active.id,{url:active.url},active);
          return true;
        }
        return allowed.has(origin);
      },
      request:()=>{throw Error('No access can be requested automatically');},
      onAdded:event('added'),onRemoved:event('removed'),
    },
    windows:{getLastFocused:async()=>({focused:true,id:12,incognito:false}),onFocusChanged:event('focus')},
    alarms:{onAlarm:event('watchdog'),create:async()=>{}},
    action:{onClicked:event('clicked')},
    ...(options.noScripting?{}:{scripting:{executeScript:async request=>{
      leases.push(request.args[3]);
      if(options.scriptFailure&&request.args[3])throw Error('Native browser rejected injection');
      return [];
    }}}),
  };
  const scope=vm.createContext({URL,AbortSignal,chrome,btoa,setInterval:()=>1,clearInterval:()=>{}});
  attachNativeFixture(scope,chrome,({path,report})=>{
    if(path==='hello')return {status:200,body:{enabled:true,monitoring:true}};
    assert.equal(path,'tab');
    posts.push(report);
    // Deliberately ask to block even when it cannot: the extension must still fail open.
    return {status:200,body:{block:true,overrideKey:'test-local-override'}};
  },options.browser??'chrome');
  vm.runInContext(source,scope);
  await settle();
  return {posts,checks,leases,closed,changeActive:patch=>{active={...active,...patch};},
    back:(patch={})=>new Promise(resolve=>listeners.get('message')({type:'minima-back',key:'test-local-override'},
      {id,frameId:0,tab:{id:4},url:discord,...patch},resolve)),grant:async origin=>{allowed.add(origin);listeners.get('added')({origins:[origin]});await settle();},
    revoke:async origin=>{allowed.delete(origin);listeners.get('removed')({origins:[origin]});await settle();}};
}

const exact='https://discord.com/*';
let result=await scenario({origins:[exact],browser:'edge'});
assert.deepEqual(result.checks,[exact]);
assert.deepEqual(result.posts,[{browser:'edge',domain:'discord.com',category:'other',canBlock:true}]);
assert.deepEqual(result.leases,[true]);
await result.revoke(exact);
assert.equal(result.posts.at(-1).canBlock,undefined);
assert.equal(result.leases.at(-1),false);
await result.grant(exact);
assert.equal(result.posts.at(-1).canBlock,true);
assert.equal(result.leases.at(-1),true);

for(const options of [
  {origins:['https://www.discord.com/*']},{origins:['http://discord.com/*']},
  {origins:[exact],noScripting:true},{origins:[exact],private:true},
  {origins:[exact],containsError:true},{origins:[exact],revokeWhileChecking:true},
  {origins:[exact],navigateWhileChecking:true},
]){
  result=await scenario(options);
  assert.ok(result.posts.length>0);
  assert.ok(result.posts.every(report=>report.canBlock!==true));
  assert.ok(result.leases.every(block=>!block));
  if(options.noScripting||options.private)assert.equal(result.checks.length,0);
  if(options.private)assert.deepEqual(result.posts,[{browser:'chrome'}]);
  if(options.navigateWhileChecking)assert.ok(result.posts.some(report=>report.domain==='other.example'));
}
result=await scenario({origins:[exact],scriptFailure:true});
assert.equal(result.posts.length,2);
assert.equal(result.posts[0].canBlock,true);
assert.equal(result.posts[1].canBlock,undefined,'Injection failure immediately reports no block capability');
assert.deepEqual(result.leases,[true,false]);
result=await scenario({origins:[exact]});
assert.equal((await result.back({tab:{id:99}})).ok,false);
assert.equal((await result.back({frameId:1})).ok,false);
result.changeActive({url:'https://discord.com/channels/other'});
assert.equal((await result.back()).ok,false,'Do not close a different page in the same tab');
result.changeActive({url:discord,id:99});
assert.equal((await result.back()).ok,false,'Do not close a newly selected tab');
assert.deepEqual(result.closed,[]);
result.changeActive({id:4});
assert.equal((await result.back()).ok,true);
assert.deepEqual(result.closed,[4]);
assert.equal((await result.back()).ok,false,'Reject a duplicate request');
console.log('Focus extension capability, fallback, and exact blocked-tab closure passed.');
