import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyYoutube } from '../src/core/youtube-classifier';

test('education and practical skills are both allowed', () => {
  for (const title of ['JEE Main Integration: Full Lecture', 'Learn Guitar: Fingerpicking for Beginners', 'How to repair a soldering iron']) {
    assert.equal(classifyYoutube({ title }), 'productive', title);
  }
  assert.equal(classifyYoutube({ title: 'Algebra review', channel: 'Khan Academy' }), 'productive');
});

test('clear entertainment is distinguished from mixed or unknown titles', () => {
  assert.equal(classifyYoutube({ title: 'Try Not To Laugh — Funniest Moments' }), 'distracting');
  assert.equal(classifyYoutube({ title: 'Official Music Video', channel: 'Independent label' }), 'distracting');
  assert.equal(classifyYoutube({ title: 'How to make a funny clips compilation in Blender' }), 'uncertain');
  assert.equal(classifyYoutube({ title: 'Study music | chemistry', channel: 'Khan Academy' }), 'uncertain');
  assert.equal(classifyYoutube({ title: 'Watch before tomorrow' }), 'uncertain');
  assert.equal(classifyYoutube({ title: '', channel: 'Khan Academy' }), 'uncertain');
});
