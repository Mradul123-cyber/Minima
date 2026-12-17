import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright';

const profile = await mkdtemp(join(tmpdir(), 'minima-board-launch-'));
let app;

async function launch() {
  app = await _electron.launch({
    args: ['.', '--user-data-dir=' + profile],
    env: { ...process.env, MINIMA_TEST_PROFILE: profile },
    timeout: 25000,
  });
  assert.equal(await app.evaluate(({ app: runtime }) => runtime.getPath('userData')), profile);
  await app.evaluate(({ session }) => {
    const filter = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] };
    const cancel = (_details, done) => done({ cancel: true });
    session.defaultSession.webRequest.onBeforeRequest(filter, cancel);
    session.fromPartition('minima-ask-dot').webRequest.onBeforeRequest(filter, cancel);
    globalThis.fetch = async () => { throw new Error('Network is disabled in this test.'); };
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForURL(url => url.searchParams.get('view') === 'ask-dot');
  await page.getByRole('textbox', { name: 'Question', exact: true }).waitFor();
  const data = await page.evaluate(async () => ({
    status: await window.minimaAskDot.Status(),
    studio: await window.minimaAskDot.StudioRead(),
    legacyBridge: typeof window.minima,
    rendererRequire: typeof window.require,
  }));
  assert.equal(data.status, 'setup', 'An empty profile must not be paired with Slack.');
  assert.equal(typeof data.studio.version, 'string', 'Studio IPC did not answer the readiness handshake.');
  assert.equal(data.legacyBridge, 'undefined');
  assert.equal(data.rendererRequire, 'undefined');
  const windows = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().filter(window => !window.isDestroyed()).map(window => ({
      url: window.webContents.getURL(), security: window.webContents.getLastWebPreferences(),
    })).map(({ url, security }) => ({
      url, sandbox: security.sandbox, contextIsolation: security.contextIsolation, nodeIntegration: security.nodeIntegration,
    })));
  assert.equal(windows.length, 1, 'Only the private board should exist after normal launch.');
  assert.match(windows[0].url, /[?&]view=ask-dot/);
  assert.equal(windows[0].sandbox, true);
  assert.equal(windows[0].contextIsolation, true);
  assert.notEqual(windows[0].nodeIntegration, true);
  return page;
}

try {
  let page = await launch();
  const question = page.getByRole('textbox', { name: 'Question', exact: true });
  await question.fill('This is a local draft, not a Slack message.');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  let settings = page.getByRole('dialog', { name: 'Minima Settings' });
  await settings.waitFor();
  const original = await settings.getAttribute('data-theme');
  assert.match(original, /^(day|night)$/);
  const next = original === 'day' ? 'night' : 'day';
  await settings.getByRole('button', { name: 'Switch settings theme', exact: true }).click();
  await page.waitForFunction(theme => document.querySelector('.studio-settings')?.getAttribute('data-theme') === theme, next);
  await page.waitForFunction(async theme => (await window.minimaAskDot.StudioRead()).prefs?.settingsTheme === theme, next);
  await settings.getByRole('button', { name: 'Return to board', exact: true }).click();
  assert.equal(await question.inputValue(), 'This is a local draft, not a Slack message.');

  await app.close();
  app = undefined;
  page = await launch();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  settings = page.getByRole('dialog', { name: 'Minima Settings' });
  await settings.waitFor();
  await page.waitForFunction(theme => document.querySelector('.studio-settings')?.getAttribute('data-theme') === theme, next);
  assert.equal((await page.evaluate(() => window.minimaAskDot.StudioRead())).prefs.settingsTheme, next);
  console.log('Native private board launch, sandboxed IPC handshake, draft continuity and Settings persistence after restart passed. No Slack or provider calls.');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
}
