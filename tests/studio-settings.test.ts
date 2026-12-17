import assert from 'node:assert/strict';
import test from 'node:test';
import { studioDefaults, studioNeedsRestart, studioPrefsSchema, studioStorageSchema } from '../src/core/studio-settings';

test('Studio defaults are independent from the old browser demo and do not resume or opt into narration',()=>{
  assert.deepEqual(studioPrefsSchema.parse(studioDefaults),studioDefaults);
  assert.equal(studioDefaults.resume,false);
  assert.equal(studioDefaults.liveTeaching,false);
  assert.equal(studioDefaults.name,'');
});

test('Studio distinguishes a stale Electron process from a file write failure',()=>{
  assert.equal(studioNeedsRestart(new Error("Error invoking remote method 'ask-dot:studio-save': Error: No handler registered for 'ask-dot:studio-save'")),true);
  assert.equal(studioNeedsRestart(new TypeError('window.minimaAskDot.StudioRead is not a function')),true);
  assert.equal(studioNeedsRestart(new Error('EPERM: rename failed')),false);
  assert.equal(studioNeedsRestart(new Error('Unauthorized window')),false);
});

test('Studio validates preference values and strips unrelated privileged fields',()=>{
  const valid=studioPrefsSchema.parse({...studioDefaults, name:'  Student  ', settingsTheme:'day', boardTheme:'chalk', secret:'not retained', permissions:{applications:true}});
  assert.equal(valid.name,'Student');
  assert.equal(valid.settingsTheme,'day');
  assert.equal(valid.boardTheme,'chalk');
  assert.equal('secret' in valid,false);
  assert.equal('permissions' in valid,false);
  assert.equal(studioPrefsSchema.safeParse({...valid, name:'x'.repeat(61)}).success,false);
  assert.equal(studioPrefsSchema.safeParse({...valid, boardTheme:'rainbow'}).success,false);
  assert.equal(studioPrefsSchema.safeParse({...valid, enterSends:'false'}).success,false);
  assert.equal(studioStorageSchema.safeParse({archiveBytes:0,audioBytes:-1,audioFiles:0}).success,false);
});
