import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const src=name=>new URL('../browser-extension/'+name,import.meta.url);
const manifest=JSON.parse(readFileSync(src('manifest.json'),'utf8'));
assert.equal(manifest.action.default_popup,'popup.html');
assert.equal(Object.hasOwn(manifest,'options_ui'),false);
assert.equal(existsSync(src('options.html')),false);
assert.equal(existsSync(src('options.js')),false);
const worker=readFileSync(src('background.js'),'utf8');
assert.ok(!worker.includes('openOptionsPage'));
assert.ok(!worker.includes('options.html'));
const review=readFileSync(src('site-review.html'),'utf8');
assert.ok(review.includes('site-approval.js'));
assert.ok(!review.includes('popup.js'));

const popup=readFileSync(src('popup.js'),'utf8');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function popupFixture(incognito=false){
  const elements=new Map([
    ['enable-tabs',{hidden:true}],['favicon',{hidden:true}],['status',{textContent:''}],['connection-status',{textContent:''}],
  ]);
  const granted=new Set();
  const requests=[],removals=[],messages=[];
  runInNewContext(popup,{
    document:{getElementById:id=>elements.get(id)},
    setInterval:()=>{},
    chrome:{
      windows:{getCurrent:async()=>({incognito})},
      permissions:{
        contains:async({permissions:[name]})=>granted.has(name),
        request:({permissions:[name]})=>{requests.push(name);granted.add(name);return Promise.resolve(true);},
        remove:({permissions:[name]})=>{removals.push(name);granted.delete(name);return Promise.resolve(true);},
        onAdded:{addListener(){}},onRemoved:{addListener(){}},
      },
      runtime:{sendMessage:async message=>{messages.push(message);return {connected:true,enabled:true};}},
    },
  });
  await flush();
  return {element:id=>elements.get(id),requests,removals,messages};
}
{
  const f=await popupFixture();
  assert.equal(f.element('enable-tabs').hidden,false);
  assert.equal(f.element('favicon').hidden,true);
  assert.deepEqual(f.requests,[]);
  await f.element('enable-tabs').onclick({isTrusted:false});
  assert.deepEqual(f.requests,[]);
  const tabs=f.element('enable-tabs').onclick({isTrusted:true});
  assert.deepEqual(f.requests,['tabs']);
  await tabs;
  assert.equal(f.element('enable-tabs').hidden,true);
  assert.equal(f.element('favicon').hidden,false);
  await f.element('favicon').onclick({isTrusted:true});
  assert.deepEqual(f.requests,['tabs','favicon']);
  assert.equal(f.element('favicon').textContent,'Disable website icons');
  await f.element('favicon').onclick({isTrusted:true});
  assert.deepEqual(f.removals,['favicon']);
  assert.equal(f.element('favicon').textContent,'Enable website icons');
}
{
  const f=await popupFixture(true);
  assert.equal(f.element('enable-tabs').hidden,true);
  assert.equal(f.element('favicon').hidden,true);
  assert.match(f.element('connection-status').textContent,/regular window/);
  await f.element('enable-tabs').onclick({isTrusted:true});
  await f.element('favicon').onclick({isTrusted:true});
  assert.deepEqual(f.requests,[]);
  assert.deepEqual(f.messages,[]);
}
console.log('Toolbar-only access prompts, no standalone settings tab, and private-window popup safeguards passed.');
