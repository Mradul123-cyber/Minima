import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivityIntervention, type InterventionInput } from '../src/core/activity-intervention';
import { normalizeRestrictableExe, restrictForegroundActivity } from '../src/desktop/activity-restrictions';

const active = {
  now: 100_000, mode: 'focused', focusActive: true, onBreak: false, observing: true,
  remindersAllowed: true, restrictionsAllowed: true,
  foreground: { key: 'session-app', classification: 'distracting', idle: false, authorizedRestriction: true },
} satisfies InterventionInput;

test('only a live opted-in focus period with an explicitly restricted known resource can enforce', () => {
  for (const change of [
    { mode: 'passive' }, { mode: 'gentle' }, { observing: false }, { focusActive: false },
    { restrictionsAllowed: false }, { onBreak: true }, { foreground: undefined },
    { foreground: { ...active.foreground, authorizedRestriction: false } },
    { foreground: { ...active.foreground, idle: true } },
    { foreground: { ...active.foreground, excluded: true } },
    { foreground: { ...active.foreground, override: true } },
    { foreground: { ...active.foreground, classification: 'uncertain' } },
  ] satisfies Partial<InterventionInput>[]) {
    assert.equal(createActivityIntervention().evaluate({ ...active, ...change }).restrict, false, JSON.stringify(change));
  }
  const policy = createActivityIntervention();
  assert.equal(policy.evaluate(active).restrict, true);
  assert.equal(policy.evaluate({ ...active, now: active.now + 100 }).restrict, false);
  assert.equal(policy.evaluate({ ...active, now: active.now + 5000, mode: 'strict' }).restrict, true);
});

test('gentle reminders need sustained known distraction, cooldown, and are never inferred from idle', () => {
  const policy = createActivityIntervention();
  const gentle = { ...active, mode: 'gentle' } as const;
  assert.equal(policy.evaluate(gentle).reminder, undefined);
  assert.equal(policy.evaluate({ ...gentle, now: gentle.now + 19_999 }).reminder, undefined);
  assert.equal(policy.evaluate({ ...gentle, now: gentle.now + 20_000 }).reminder?.kind, 'distraction');
  assert.equal(policy.evaluate({ ...gentle, now: gentle.now + 600_000 }).reminder, undefined);
  const productive = { ...gentle.foreground, classification: 'productive' } as const;
  const suggestion = { kind: 'revision', text: 'Review yesterday’s problem when ready.' } as const;
  assert.equal(policy.evaluate({ ...gentle, now: 800_000, foreground: { ...productive, idle: true }, suggestion }).reminder, undefined);
  assert.equal(policy.evaluate({ ...gentle, now: 800_001, foreground: productive, suggestion }).reminder?.kind, 'revision');
  assert.equal(policy.evaluate({ ...gentle, now: 800_002, foreground: productive, suggestion }).reminder, undefined);
});

const exe = 'C:\\Applications\\Game.exe';
const target = { handle: '364533', pid: 4321, exePath: exe };

test('normalization fails closed on basename, alternate streams, device paths and protected apps', () => {
  assert.equal(normalizeRestrictableExe('C:/Applications/Game.EXE'), 'c:\\applications\\game.exe');
  for (const value of [
    'game.exe', 'C:Game.exe', '\\\\device\\Game.exe', 'C:\\Apps\\Game.exe:ads.exe',
    'C:\\Apps\\..\\Game.exe', 'C:\\Windows\\SystemApps\\game.exe',
    'C:\\Program Files\\WindowsApps\\game.exe', 'C:\\NotWindows\\taskmgr.exe',
    'C:\\Apps\\Minima.exe', 'C:\\Apps\\Game.exe ',
  ]) assert.equal(normalizeRestrictableExe(value), undefined, value);
});

test('restricts only the exact authorized ordinary window; aborts on a changed window or revoked permission', () => {
  let effect = 0;
  let polls = 0;
  const adapter = {
    foreground: () => { polls++; return target; },
    isNormalWindow: () => true,
    minimize: (handle: bigint) => { assert.equal(handle, 364533n); effect++; return true; },
  };
  assert.equal(restrictForegroundActivity(target, 'C:\\Other\\Game.exe', () => true, adapter), 'not-applicable');
  assert.equal(restrictForegroundActivity(target, exe, () => polls === 0, adapter), 'not-applicable');
  polls = 0;
  assert.equal(restrictForegroundActivity(target, exe, () => true, {
    ...adapter, foreground: () => polls++ === 0 ? target : { ...target, pid: target.pid + 1 },
  }), 'not-applicable');
  assert.equal(restrictForegroundActivity(target, exe, () => true, { ...adapter, isNormalWindow: () => false }), 'not-applicable');
  assert.equal(effect, 0);
  assert.equal(restrictForegroundActivity(target, 'C:/applications/game.exe', () => true, adapter), 'requested');
  assert.equal(effect, 1);
  assert.equal(restrictForegroundActivity(target, exe, () => true, { ...adapter, minimize: () => false }), 'unavailable');
});
