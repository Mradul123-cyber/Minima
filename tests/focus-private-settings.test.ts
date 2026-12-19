import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPrivateSettingsHandoff} from '../src/desktop/focus-private-settings';

test('private settings handoff resolves only on the matching browser and request',async()=>{
  const flow=createPrivateSettingsHandoff();
  const result=flow.request('chrome');
  const id=flow.pending('chrome');
  assert.ok(id);
  assert.equal(flow.pending('chrome'),undefined);
  assert.equal(flow.pending('edge'),undefined);
  assert.equal(flow.confirm('edge',id,true),false);
  assert.equal(flow.confirm('chrome','other',true),false);
  assert.equal(flow.confirm('chrome',id,'true'),false);
  assert.equal(flow.confirm('chrome',id,true),true);
  assert.equal(await result,true);
  assert.equal(flow.pending('chrome'),undefined);
  assert.equal(flow.confirm('chrome',id,true),false);
});

test('declining and cancelling a browser handoff leave no pending requests',async()=>{
  const flow=createPrivateSettingsHandoff();
  const first=flow.request('edge');
  flow.confirm('edge',flow.pending('edge'),false);
  assert.equal(await first,false);
  const again=flow.request('edge');
  assert.throws(()=>flow.request('edge'),/already opening/);
  flow.cancel();
  assert.equal(await again,false);
  assert.equal(flow.pending('edge'),undefined);
});
