import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeSettingText, rankStudioSearch, studioSettingEntries } from '../src/renderer/studio-search';

test('feature search ranks the actual control before a broad page', () => {
  const page = { key: 'voice', page: 'voice' as const, label: 'Voice & teaching', keywords: 'voice narration media playback speed' };
  const result = rankStudioSearch([page, ...studioSettingEntries], 'Playback speed');
  assert.equal(result[0]?.label, 'Playback speed');
  assert.equal(result[0]?.page, 'voice');
  assert.equal(result[0]?.anchor?.kind, 'aria');
  assert.ok(result.some(item => item.key === 'voice'));
});

test('search finds activity controls and skips removed device permission entries', () => {
  assert.equal(rankStudioSearch(studioSettingEntries, 'app activity permission')[0]?.label, 'App activity permission');
  assert.equal(rankStudioSearch(studioSettingEntries, 'share activity with dot')[0]?.label, 'Share activity with Dot');
  assert.ok(studioSettingEntries.some(item => item.label === 'Device voice typing' && item.page === 'voice'));
  assert.ok(!studioSettingEntries.some(item => ['Device permissions','Screen capture','Focus history','Intervention style'].includes(item.label)));
});

test('search tolerates accents, punctuation and synonyms without returning blank-default results', () => {
  assert.equal(normalizeSettingText('  Énter+to  SEND!  '), 'enter to send');
  assert.ok(rankStudioSearch(studioSettingEntries, 'font size').some(item => item.label === 'Lesson text size'));
  assert.deepEqual(rankStudioSearch(studioSettingEntries, '  '), []);
  assert.deepEqual(rankStudioSearch(studioSettingEntries, 'xyz-no-setting'), []);
});
