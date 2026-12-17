import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executableBasename, createNativeActivityMonitor } from '../src/desktop/pilot-activity-native';
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test('application identifiers retain only a lowercase exe basename', () => {
  assert.equal(executableBasename('C:\\Private\\Example.App.EXE'), 'example.app.exe');
  assert.equal(executableBasename('C:\\notes.pdf'), null);
  assert.equal(executableBasename('bad\0.exe'), null);
});

test('consent, foreground events, idle transitions, coalescing and revocation (synthetic)', async () => {
  let current = 'C:\\Private\\Notebook.EXE';
  let idle = 100;
  let changes: (() => void) | undefined;
  let reads = 0;
  let registrations = 0;
  let removals = 0;
  const events: Array<{ executable: string | null; idle: boolean; timestamp: number }> = [];
  const errors: string[] = [];
  const monitor = createNativeActivityMonitor({
    source: {
      currentExecutable() { reads++; return current; },
      idleMilliseconds: () => idle,
      listen(handler) { changes = handler; registrations++; return () => { removals++; }; },
    },
    onActivity(event) { events.push(event); },
    onError(error) { errors.push(error); },
    idleThresholdMs: 1000,
    idlePollMs: 10,
    now: () => 50,
  });
  assert.equal(reads, 0);
  assert.equal(registrations, 0);
  try {
    assert.equal(monitor.start(), true);
    assert.equal(monitor.start(), true);
    assert.equal(registrations, 1);
    assert.deepEqual(events, [{ executable: 'notebook.exe', idle: false, timestamp: 50 }]);
    current = 'C:\\Restricted\\Editor.EXE';
    changes?.();
    changes?.();
    await tick();
    assert.equal(reads, 2);
    assert.deepEqual(events[1], { executable: 'editor.exe', idle: false, timestamp: 50 });
    idle = 1500;
    const deadline = Date.now() + 2000;
    while (events.length < 3 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(events[2], { executable: 'editor.exe', idle: true, timestamp: 50 });
    assert.equal(reads, 2, 'idle timer must not poll foreground executable identity');
    changes?.();
    await tick();
    assert.equal(events.length, 3);
    current = 'Browser.EXE';
    changes?.();
    monitor.stop();
    await tick();
    assert.equal(monitor.running(), false);
    assert.equal(removals, 1);
    assert.equal(events.length, 3);
    assert.deepEqual(errors, []);
  } finally { monitor.stop(); }
});

test('initial status failure removes the listener and reports no activity', () => {
  let removals = 0;
  let observed = 0;
  let errors = 0;
  const monitor = createNativeActivityMonitor({
    source: {
      currentExecutable: () => 'sample.exe',
      idleMilliseconds() { throw Error('test status unavailable'); },
      listen() { return () => { removals++; }; },
    },
    onActivity() { observed++; },
    onError() { errors++; },
  });
  assert.equal(monitor.start(), false);
  assert.equal(monitor.running(), false);
  assert.equal(observed, 0);
  assert.equal(removals, 1);
  assert.equal(errors, 1);
});
