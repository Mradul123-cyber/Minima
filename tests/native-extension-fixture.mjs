import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const native=readFileSync(new URL('../browser-extension/native-transport.js',import.meta.url),'utf8');
export function fakeNative(reply){
  const peers=[];
  const connectNative=name=>{
    assert.equal(name,'com.minima.focus');
    let listener, onDisconnect, closed=false;
    const peer={
      onMessage:{addListener(fn){listener=fn;}},
      onDisconnect:{addListener(fn){onDisconnect=fn;}},
      disconnect(){if(!closed){closed=true;onDisconnect?.();}},
      postMessage(value){
        if(closed)throw Error('Disconnected');
        const message=JSON.parse(JSON.stringify(value));
        assert.ok(Number.isSafeInteger(message.id));
        Promise.resolve().then(()=>reply(message)).then(response=>{
          if(!closed&&response)listener?.({id:message.id,...response});
        }).catch(()=>peer.disconnect());
      },
    };
    peers.push(peer);
    return peer;
  };
  return {connectNative,peers};
}
export function attachNativeFixture(scope,chrome,reply,browser='chrome'){
  const setup=fakeNative(reply);
  chrome.runtime.connectNative=setup.connectNative;
  const storage=chrome.storage.local;
  storage.setAccessLevel=async()=>{};
  storage.remove=async()=>{};
  scope.navigator={userAgent:browser==='edge'?'Test Edg/131':'Test Chrome/131'};
  scope.importScripts=file=>{
    assert.equal(file,'native-transport.js');
    vm.runInContext(native,scope);
  };
  scope.setTimeout=setTimeout;
  scope.clearTimeout=clearTimeout;
  return setup;
}
