import { defaultVoicePrefs, voicePrefsSchema } from '../src/core/pilot-voice';
import assert from 'node:assert/strict';
import test from 'node:test';
import { studioDefaults, studioNeedsRestart, studioPrefsSchema, studioStorageSchema } from '../src/core/studio-settings';

test('Studio starts in Live teaching without resuming a conversation',()=>{
  assert.deepEqual(studioPrefsSchema.parse(studioDefaults),studioDefaults);
  assert.equal(studioDefaults.resume,false);
  assert.equal(studioDefaults.liveTeaching,true);
  assert.equal(studioPrefsSchema.parse({...studioDefaults, liveTeaching: false}).liveTeaching, false);
  assert.equal(studioDefaults.name,'');
  assert.equal(studioDefaults.exam, 'Both exams');
  assert.equal(studioPrefsSchema.parse({...studioDefaults, exam: ''}).exam, '');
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
  assert.equal('settingsTheme' in valid, false, 'Legacy settings theme does not override the saved board theme.');
  assert.equal(valid.boardTheme,'chalk');
  assert.equal('secret' in valid,false);
  assert.equal('permissions' in valid,false);
  assert.equal(studioPrefsSchema.safeParse({...valid, name:'x'.repeat(61)}).success,false);
  assert.equal(studioPrefsSchema.safeParse({...valid, boardTheme:'rainbow'}).success,false);
  assert.equal(studioPrefsSchema.safeParse({...valid, enterSends:'false'}).success,false);
  assert.equal(studioStorageSchema.safeParse({archiveBytes:0,audioBytes:-1,audioFiles:0}).success,false);
});

test('older profile settings load with neutral defaults for year and avatar', () => {
  const { examYear: ignoredYear, avatarColor: ignoredColor, ...old } = studioDefaults;
  const migrated = studioPrefsSchema.parse({ ...old, name: 'Student', grade: 'Class 12' });
  assert.equal(migrated.examYear, ignoredYear);
  assert.equal(migrated.avatarColor, ignoredColor);
  assert.equal(migrated.name, 'Student');
  assert.equal(migrated.grade, 'Class 12');
});
test('voice speed accepts the full local playback range only', () => {
  for (const speed of [0.5, 1, 2]) assert.equal(voicePrefsSchema.parse({ ...defaultVoicePrefs, speed }).speed, speed);
  for (const speed of [0.49, 2.01]) assert.equal(voicePrefsSchema.safeParse({ ...defaultVoicePrefs, speed }).success, false);
});
test('Hinglish is the voice default and replaces legacy Automatic preferences', () => {
  assert.equal(defaultVoicePrefs.language, 'hinglish');
  assert.equal(voicePrefsSchema.parse({ ...defaultVoicePrefs, language: 'auto', speed: 1.25 }).language, 'hinglish');
  for (const language of ['hi', 'en']) assert.deepEqual(
    voicePrefsSchema.parse({ ...defaultVoicePrefs, language, speed: 1.25 }), { voice: 'aarav', language, speed: 1.25 },
  );
});
