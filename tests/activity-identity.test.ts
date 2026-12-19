import assert from 'node:assert/strict';
import test from 'node:test';
import { activityIdentity, activityPng } from '../src/core/activity-identity';

test('presents common apps by brand without changing their resource keys',()=>{
  assert.deepEqual(activityIdentity('app','C:\\Apps\\Code.exe'),{name:'Visual Studio Code',icon:'vscode',resource:'code.exe',seed:'app:code.exe'});
  assert.equal(activityIdentity('app','POWERPNT.EXE').name,'Microsoft PowerPoint');
  assert.equal(activityIdentity('app','my-study-tool.exe').name,'My Study Tool');
  assert.equal(activityIdentity('app','my-study-tool.exe').icon,undefined);
  assert.equal(activityIdentity('app','constructor').icon,undefined);
});

test('uses local website identities without disguising lookalike domains',()=>{
  assert.equal(activityIdentity('site','m.youtube.com').icon,'youtube');
  assert.equal(activityIdentity('site','docs.google.com').name,'Google Docs');
  assert.equal(activityIdentity('site','youtube.com.example.org').name,'youtube.com.example.org');
  assert.equal(activityIdentity('site','youtube.com.example.org').icon,undefined);
  assert.equal(activityIdentity('site','https://example.org/path?query=private').name,'example.org');
  assert.equal(activityIdentity('site','https://name:secret@example.org').name,'Unknown website');
});
test('rejects remote and executable icon sources',()=>{
  for(const invalid of ['https://example.org/icon.png','data:image/svg+xml;base64,iVBORw0KGgoAAAAA','data:image/png;base64,'+'A'.repeat(8192)]){
    assert.equal(activityPng(invalid),undefined);
  }
});