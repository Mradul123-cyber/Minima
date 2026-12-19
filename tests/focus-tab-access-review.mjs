import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../browser-extension/tab-access.js',import.meta.url),'utf8');
const id='64342ba6-9083-4933-87e0-ee0e47423bbc';
async function review({online=true,grant=true}={}){
  const permissions=[], messages=[],elements={allow:{disabled:true},cancel:{},status:{}};
  let closed=0;
  const chrome={runtime:{sendMessage:async request=>{
    messages.push(JSON.parse(JSON.stringify(request)));
    return {ok:online};
  }},permissions:{request:async request=>{permissions.push(JSON.parse(JSON.stringify(request)));return grant;}}};
  const context=vm.createContext({chrome,URL,location:{href:'chrome-extension://fixture/tab-access.html?request='+id},
    document:{getElementById:id=>elements[id]},window:{close:()=>closed++}});
  vm.runInContext(source,context);
  await new Promise(resolve=>setImmediate(resolve));
  return {permissions,messages,elements,closed:()=>closed};
}
for(const grant of [true,false]){
  const instance=await review({grant});
  assert.equal(instance.elements.allow.disabled,false);
  assert.equal(instance.permissions.length,0);
  await instance.elements.allow.onclick({isTrusted:false});
  assert.equal(instance.permissions.length,0);
  await instance.elements.allow.onclick({isTrusted:true});
  assert.deepEqual(instance.permissions,[{permissions:['tabs']}]);
  assert.deepEqual(instance.messages,[{type:'minima-tab-access-status',id},{type:'minima-tab-access-finished',id}]);
  assert.equal(instance.closed(),1);
}
const expired=await review({online:false});
assert.equal(expired.elements.allow.disabled,true);
await expired.elements.allow.onclick({isTrusted:true});
assert.equal(expired.permissions.length,0);
console.log('Tab-access review requires a live desktop request and trusted click; both browser outcomes close it.');
