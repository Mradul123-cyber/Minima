import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createDecipheriv, createHash, randomUUID, scryptSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright';

const profile = await mkdtemp(join(tmpdir(), 'minima-board-launch-'));
const exportsDir = await mkdtemp(join(tmpdir(),'minima-export-test-'));
let app;

async function launch() {
  app = await _electron.launch({
    args: ['.', '--user-data-dir=' + profile],
    env: { ...process.env, MINIMA_TEST_PROFILE: profile, TTS_CACHE_ROUTER_API_KEY: '' },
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
  const byView = view => app.windows().find(candidate => new URL(candidate.url()).searchParams.get('view') === view);
  const waitForView = async view => {
    const deadline = Date.now()+10000;
    while(Date.now()<deadline){
      const found=byView(view);
      if(found)return found;
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    assert.fail('Missing Minima window: '+view);
  };
  const goku=await waitForView('minima-goku');
  const dock=await waitForView('minima-dock');
  await goku.getByRole('button',{name:'Open Minima dock'}).click();
  assert.equal(byView('ask-dot'),undefined,'First click must not open the board');
  await dock.getByRole('textbox',{name:'Dock question'}).fill('Local draft from Goku');
  await goku.getByRole('button',{name:'Open Minima board'}).click();
  const page=await waitForView('ask-dot');
  const dockDeadline=Date.now()+5000;
  while(Date.now()<dockDeadline && await page.getByRole('textbox',{name:'Question',exact:true}).inputValue()!=='Local draft from Goku'){
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  assert.equal(await page.getByRole('textbox',{name:'Question',exact:true}).inputValue(),'Local draft from Goku');
  assert.equal(await page.evaluate(()=>typeof window.minimaCompanion),'undefined');
  assert.equal(await dock.evaluate(()=>typeof window.minimaAskDot),'undefined');
  await page.getByRole('textbox',{name:'Question',exact:true}).fill('');
  page.setDefaultTimeout(10000);
  await page.waitForURL(url => url.searchParams.get('view') === 'ask-dot');
  await page.getByRole('textbox', { name: 'Question', exact: true }).waitFor();
  const data = await page.evaluate(async () => ({
    status: await window.minimaAskDot.Status(),
    studio: await window.minimaAskDot.StudioRead(),
    legacyBridge: typeof window.minima,
    studentBridge: typeof window.minimaStudentPilot,
    rendererRequire: typeof window.require,
  }));
  assert.equal(data.status, 'setup', 'An empty profile must not be paired with Slack.');
  assert.equal(typeof data.studio.version, 'string', 'Studio IPC did not answer the readiness handshake.');
  assert.equal(data.legacyBridge, 'undefined');
  assert.equal(data.studentBridge, 'undefined', 'The personal board must not expose student relay IPC.');
  assert.equal(data.rendererRequire, 'undefined');
  const windows = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().filter(window => !window.isDestroyed() && new URL(window.webContents.getURL()).searchParams.get('view')==='ask-dot').map(window => ({
      url: window.webContents.getURL(), security: window.webContents.getLastWebPreferences(),
    })).map(({ url, security }) => ({
      url, sandbox: security.sandbox, contextIsolation: security.contextIsolation, nodeIntegration: security.nodeIntegration,
    })));
  assert.equal(windows.length, 1, 'Only one private board should exist after opening it from Goku.');
  assert.match(windows[0].url, /[?&]view=ask-dot/);
  assert.equal(new URL(windows[0].url).searchParams.has('student'), false);
  assert.equal(windows[0].sandbox, true);
  assert.equal(windows[0].contextIsolation, true);
  assert.notEqual(windows[0].nodeIntegration, true);
  return page;
}

async function checkFullscreen() {
  async function pressAndWait(expected) {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(w=>new URL(w.webContents.getURL()).searchParams.get('view')==='ask-dot');
      win.focus();
      win.webContents.focus();
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F11' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F11' });
    });
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w=>new URL(w.webContents.getURL()).searchParams.get('view')==='ask-dot').isFullScreen()) === expected) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail('F11 did not switch the native window to ' + (expected ? 'full screen' : 'windowed mode'));
  }
  await pressAndWait(true);
  await pressAndWait(false);
}

async function checkReload(page, hard) {
  const shortcut = hard ? 'Ctrl+Shift+R' : 'Ctrl+R';
  const started = app.evaluate(async ({ BrowserWindow }, { hard }) => {
    const win = BrowserWindow.getAllWindows().find(w=>new URL(w.webContents.getURL()).searchParams.get('view')==='ask-dot');
    const contents = win.webContents;
    win.focus();
    contents.focus();
    return new Promise(resolve => {
      let started = false;
      const nav = ({ isMainFrame, isSameDocument }) => {
        if (isMainFrame && !isSameDocument) started = true;
      };
      function complete(result) {
        clearTimeout(timeout);
        contents.removeListener('did-start-navigation', nav);
        contents.removeListener('did-finish-load', finish);
        resolve(result);
      }
      const finish = () => { if (started) complete(true); };
      const timeout = setTimeout(() => complete(false), 7000);
      contents.on('did-start-navigation', nav);
      contents.on('did-finish-load', finish);
      const modifier = process.platform === 'darwin' ? 'meta' : 'ctrl';
      const modifiers = hard ? [modifier, 'shift'] : [modifier];
      contents.sendInputEvent({ type: 'keyDown', keyCode: 'R', modifiers });
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'R', modifiers });
    });
  }, { hard });
  assert.equal(await started, true, shortcut + ' should reload the main document.');
  await page.getByRole('textbox', { name: 'Question', exact: true }).waitFor();
  assert.match(page.url(), /[?&]view=ask-dot/);
}

try {
  let page = await launch();
  await checkReload(page, false);
  await checkReload(page, true);
  await checkFullscreen();
  const question = page.getByRole('textbox', { name: 'Question', exact: true });
  await question.fill('This is a local draft, not a Slack message.');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  let settings = page.getByRole('dialog', { name: 'Minima Settings' });
  await settings.waitFor();
  await settings.getByRole('heading', { name: 'Your study space.' }).waitFor();
  assert.equal(await settings.getByRole('button', { name: 'Both exams', exact: true }).getAttribute('aria-pressed'), 'true');
  for (const label of ['New conversations', 'Resume last conversation']) {
    const row = settings.locator('.sg-pref').filter({ hasText: label });
    assert.equal(await row.locator('svg[data-studio-conversation-icon]').count(), 1);
  }
  await checkFullscreen();
  await settings.waitFor();
  assert.equal(await settings.getByRole('button', { name: 'Automatic', exact: true }).isDisabled(), true);
  assert.equal(await settings.getByRole('switch', { name: 'Launch at startup', exact: true }).isDisabled(), true);
  await settings.getByRole('button', { name: 'Edit profile', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Edit profile', exact: true });
  await edit.getByLabel('Name', { exact: true }).fill('Local Test Student');
  await edit.getByLabel('Current class').selectOption('Class 12');
  await edit.getByLabel('JEE year').selectOption('2027');
  await edit.getByRole('radio', { name: 'Copper' }).check();
  await edit.getByRole('button', { name: 'Save profile' }).click();
  await settings.getByRole('button', { name: 'JEE Advanced', exact: true }).click();
  await settings.getByRole('switch', { name: 'Enter to send', exact: true }).uncheck();
  await settings.getByRole('switch', { name: 'Resume last conversation', exact: true }).check();
  await settings.getByRole('button', { name: 'Keyboard shortcuts', exact: true }).click();
  await page.getByRole('dialog', { name: 'Keyboard shortcuts', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Keyboard shortcuts', exact: true }).waitFor({ state: 'hidden' });
  await settings.waitFor();
  const original = await settings.getAttribute('data-theme');
  assert.match(original, /^(day|night)$/);
  const next = original === 'day' ? 'night' : 'day';
  if (process.env.MINIMA_GENERAL_SCREENSHOT) {
    await settings.locator('.studio-main').evaluate(pane => pane.scrollTo(0, 0));
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: process.env.MINIMA_GENERAL_SCREENSHOT });
  }
  await settings.getByRole('button', { name: 'Switch theme', exact: true }).click();
  await page.waitForFunction(theme => document.querySelector('.studio-settings')?.getAttribute('data-theme') === theme, next);
  await page.waitForFunction(async theme => (await window.minimaAskDot.StudioRead()).prefs?.boardTheme === (theme === 'day' ? 'paper' : 'chalk'), next);
  await settings.getByRole('button', { name: 'Return to board', exact: true }).click();
  assert.equal(await question.inputValue(), 'This is a local draft, not a Slack message.');

  await app.close();
  app = undefined;
  page = await launch();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  settings = page.getByRole('dialog', { name: 'Minima Settings' });
  await settings.waitFor();
  await page.waitForFunction(theme => document.querySelector('.studio-settings')?.getAttribute('data-theme') === theme, next);
  assert.equal((await page.evaluate(() => window.minimaAskDot.StudioRead())).prefs.boardTheme, next === 'day' ? 'paper' : 'chalk');
  const { prefs: persisted } = await page.evaluate(() => window.minimaAskDot.StudioRead());
  assert.equal(persisted.name, 'Local Test Student');
  assert.equal(persisted.grade, 'Class 12');
  assert.equal(persisted.examYear, '2027');
  assert.equal(persisted.avatarColor, 'Copper');
  assert.equal(persisted.exam, 'JEE Advanced');
  assert.equal(persisted.enterSends, false);
  assert.equal(persisted.resume, true);
  assert.equal(await settings.getByRole('button', { name: 'JEE Advanced', exact: true }).getAttribute('aria-pressed'), 'true');
  const memory = await page.evaluate(async () => ({
    status: await window.minimaAskDot.Status(),
    folders: await window.minimaAskDot.MemoryFolders(),
    saved: await window.minimaAskDot.MemorySearch({ limit: 40 }),
  }));
  assert.equal(memory.status, 'setup');
  assert.ok(memory.folders.some(folder => folder.id === 'global'));
  assert.ok(memory.folders.some(folder => folder.kind === 'chapter'));
  assert.equal(memory.saved.matches.length, 0);
  await settings.getByRole('button', { name: 'Memory', exact: true }).click();
  await settings.getByRole('heading', { name: 'No memories yet', exact: true }).waitFor();
  await settings.getByRole('button', { name: 'Chapters', exact: true }).click();
  await settings.getByRole('button', { name: 'All chapters', exact: true }).click();
  const chapterPicker = page.getByRole('dialog', { name: 'Find a chapter', exact: true });
  await chapterPicker.getByRole('searchbox', { name: 'Search by chapter or subject', exact: true }).fill('coordination');
  await chapterPicker.getByRole('button', { name: /coordination compounds/i }).first().click();
  await chapterPicker.waitFor({ state: 'hidden' });
  await settings.getByRole('button', { name: /coordination compounds/i }).first().waitFor();
  await settings.getByRole('button', { name: 'Global', exact: true }).click();
  await settings.getByRole('heading', { name: 'No memories yet', exact: true }).waitFor();
  assert.equal(await settings.getByRole('alert').count(), 0);
  await settings.getByRole('button', { name: 'General', exact: true }).click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w=>new URL(w.webContents.getURL()).searchParams.get('view')==='ask-dot').setSize(420, 620));
  await settings.locator('.sg-exams').waitFor();
  const overflows = await settings.locator('.studio-main').evaluate(pane => pane.scrollWidth > pane.clientWidth + 1);
  assert.equal(overflows, false, 'General settings must not scroll horizontally.');
  const goAppearance = async (view, studio) => {
    const appearance = studio.getByRole('button', { name: 'Appearance', exact: true });
    if (!(await appearance.isVisible())) await studio.getByRole('button', { name: 'Toggle settings navigation' }).click();
    await appearance.click();
    await studio.getByRole('heading', { name: 'Board & companion' }).waitFor();
    return view.getByRole('region', { name: 'Example lesson preview' });
  };
  let preview = await goAppearance(page, settings);
  await preview.getByRole('heading', { name: /Five electrons.*Five unpaired/ }).waitFor();
  await preview.getByRole('button', { name: 'Switch to d⁶' }).click();
  await preview.getByRole('img', { name: /Six electrons/ }).waitFor();
  await preview.getByRole('heading', { name: /Six electrons.*Four unpaired/ }).waitFor();
  assert.equal(await settings.getByRole('switch', { name: 'Show companion' }).isDisabled(), true);
  assert.equal(await settings.getByRole('button', { name: 'Nova', exact: true }).isDisabled(), true);
  const narrowOverflow = await settings.locator('.studio-main').evaluate(pane => pane.scrollWidth > pane.clientWidth + 1);
  assert.equal(narrowOverflow, false, 'Appearance must not scroll horizontally.');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w=>new URL(w.webContents.getURL()).searchParams.get('view')==='ask-dot').setSize(1280, 820));
  const themeChoices = settings.getByRole('group', { name: 'Theme', exact: true });
  assert.equal(await themeChoices.count(), 1);
  assert.equal(await settings.getByRole('switch', { name: 'Dark appearance' }).count(), 0);
  await themeChoices.getByRole('button', { name: 'Blackboard', exact: true }).click();
  assert.equal(await preview.getAttribute('data-board-theme'), 'chalk');
  assert.equal(await settings.getAttribute('data-theme'), 'night');
  assert.equal(await page.locator('.minima-pilot').getAttribute('data-theme'), 'chalk');
  await themeChoices.getByRole('button', { name: 'Whiteboard', exact: true }).click();
  await settings.getByLabel('Lesson text size', { exact: true }).selectOption('large');
  await settings.getByRole('switch', { name: 'Chalk sketches' }).uncheck();
  await settings.getByRole('switch', { name: 'Animations' }).uncheck();
  assert.equal(await preview.getAttribute('data-board-theme'), 'paper');
  assert.equal(await settings.getAttribute('data-theme'), 'day');
  assert.equal(await page.locator('.minima-pilot').getAttribute('data-theme'), 'paper');
  assert.equal(await preview.getByText('One pair in the lower set', { exact: true }).count(), 0);
  await page.waitForFunction(async () => {
    const { prefs } = await window.minimaAskDot.StudioRead();
    return prefs?.boardTheme === 'paper' && prefs.lessonSize === 'large' && !prefs.sketches && !prefs.motion;
  });
  await page.waitForFunction(() => window.innerWidth >= 1000);
  const plotBounds = await preview.getByRole('img', { name: /Six electrons/ }).boundingBox();
  assert.ok(plotBounds && plotBounds.width >= 240 && plotBounds.height >= 120, 'The orbital diagram must be legible.');
  const paletteBounds = await settings.locator('.sa-palette').boundingBox();
  assert.ok(paletteBounds && paletteBounds.width >= 125 && paletteBounds.height >= 65, 'The palette illustration must use its reference layout.');
  if (process.env.MINIMA_APPEARANCE_SCREENSHOT) {
    await settings.locator('.studio-main').evaluate(pane => pane.scrollTo(0, 0));
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: process.env.MINIMA_APPEARANCE_SCREENSHOT });
  }
  await app.close();
  app = undefined;
  page = await launch();
  assert.equal(await page.locator('.minima-pilot').getAttribute('data-theme'), 'paper');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  settings = page.getByRole('dialog', { name: 'Minima Settings' });
  preview = await goAppearance(page, settings);
  assert.equal(await settings.getAttribute('data-theme'), 'day');
  assert.equal(await preview.getAttribute('data-size'), 'large');
  assert.equal(await preview.getAttribute('data-motion'), 'off');
  assert.equal(await settings.getByRole('button', { name: 'Whiteboard', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await settings.getByRole('switch', { name: 'Chalk sketches' }).isChecked(), false);
  await settings.getByRole('button', { name: 'Voice & teaching', exact: true }).click();
  await settings.getByRole('heading', { name: 'Voice & teaching', exact: true }).waitFor();
  const mode = settings.getByRole('group', { name: 'Teaching mode', exact: true });
  assert.deepEqual(await mode.getByRole('button').allTextContents(), ['Static teaching', 'Live teaching']);
  assert.equal(await mode.getByRole('button', { name: 'Live teaching', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await settings.getByRole('button', { name: 'Preview Aarav', exact: true }).isDisabled(), true);
  assert.equal(await settings.getByRole('button', { name: 'Preview Mira', exact: true }).isDisabled(), true);
  await settings.getByRole('button', { name: 'Mira', exact: true }).click();
  const languages = settings.getByRole('combobox', { name: 'Spoken language', exact: true });
  assert.equal(await languages.inputValue(), 'hinglish');
  assert.deepEqual(await languages.getByRole('option').allTextContents(), ['Hinglish', 'English', 'Hindi']);
  await languages.selectOption('hi');
  const speed = settings.getByRole('slider', { name: 'Playback speed', exact: true });
  await speed.focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(async () => {
    const voice = await window.minimaAskDot.VoiceReadPreferences();
    return voice.voice === 'mira' && voice.language === 'hi' && voice.speed === 1.05;
  });
  await mode.getByRole('button', { name: 'Static teaching', exact: true }).click();
  await page.waitForFunction(async () => (await window.minimaAskDot.StudioRead()).prefs?.liveTeaching === false);
  await settings.getByRole('button', { name: 'Return to board', exact: true }).click();
  const boardMode=page.getByRole('button', { name: 'Live teaching', exact: true });
  assert.equal(await boardMode.getAttribute('aria-pressed'), 'false');
  await boardMode.click();
  const reveal=page.getByRole('checkbox', { name: 'Reveal answer', exact: true });
  await reveal.check();
  const boardSpeed = page.getByRole('combobox', { name: 'Playback speed', exact: true });
  for (const speed of ['0.5','2']) assert.equal(await boardSpeed.locator('option[value="'+speed+'"]').count(), 1);
  await page.waitForFunction(async () => (await window.minimaAskDot.StudioRead()).prefs?.liveTeaching === true);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settings.getByRole('button', { name: 'Voice & teaching', exact: true }).click();
  assert.equal(await mode.getByRole('button', { name: 'Live teaching', exact: true }).getAttribute('aria-pressed'), 'true');
  await mode.getByRole('button', { name: 'Static teaching', exact: true }).click();
  await settings.getByRole('button', { name: 'Return to board', exact: true }).click();
  assert.equal(await boardMode.getAttribute('aria-pressed'), 'false');
  await boardMode.click();
  assert.equal(await reveal.isChecked(), false, 'Reveal answer must not carry over when switching back to Live.');
  await boardMode.click();
  await page.waitForFunction(async () => (await window.minimaAskDot.StudioRead()).prefs?.liveTeaching === false);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settings.getByRole('button', { name: 'Voice & teaching', exact: true }).click();
  assert.equal(await mode.getByRole('button', { name: 'Static teaching', exact: true }).getAttribute('aria-pressed'), 'true');
  const wave = await settings.locator('.sv-wave').first().boundingBox();
  assert.ok(wave && wave.width > 120 && wave.height > 45, 'Voice trace should be visible at its reference scale.');
  if (process.env.MINIMA_VOICE_SCREENSHOT) {
    await settings.locator('.studio-main').evaluate(pane => pane.scrollTo(0, 0));
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: process.env.MINIMA_VOICE_SCREENSHOT });
  }
  await settings.getByRole('button', { name: 'Device voice typing', exact: true }).click();
  await settings.getByText(/^Managed by Windows\./).waitFor();
  await app.close();
  app = undefined;
  page = await launch();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  settings = page.getByRole('dialog', { name: 'Minima Settings' });
  await settings.getByRole('button', { name: 'Voice & teaching', exact: true }).click();
  await settings.getByRole('heading', { name: 'Voice & teaching', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('.sv-pick[aria-pressed="true"]')?.textContent?.trim() === 'Mira');
  assert.equal(await settings.getByRole('combobox', { name: 'Spoken language', exact: true }).inputValue(), 'hi');
  const savedSpeed = settings.getByRole('slider', { name: 'Playback speed', exact: true });
  assert.equal(await savedSpeed.inputValue(), '1.05');
  await savedSpeed.press('Home');
  await page.waitForFunction(async () => (await window.minimaAskDot.VoiceReadPreferences()).speed === 0.5);
  assert.equal(await savedSpeed.inputValue(), '0.5');
  await savedSpeed.press('End');
  await page.waitForFunction(async () => (await window.minimaAskDot.VoiceReadPreferences()).speed === 2);
  assert.equal(await savedSpeed.inputValue(), '2');
  assert.deepEqual(await page.evaluate(() => {
    const context = new OfflineAudioContext(1, 128, 24000);
    const source = context.createBufferSource();
    return [0.5, 2].map(rate => {
      source.playbackRate.value = rate;
      return source.playbackRate.value;
    });
  }), [0.5, 2]);
  assert.equal(await settings.getByRole('button', { name: 'Static teaching', exact: true }).getAttribute('aria-pressed'), 'true');
  const restored = [
    ['Memory', 'A mind for detail.'],
    ['Focus', 'Make room to focus.'],
    ['Activity', 'See where time went.'],
    ['Privacy & permissions', /^You decide what.s shared\.$/],
    ['Connections', 'Keep in touch.'],
    ['Storage & data', 'Keep what matters.'],
    ['About', 'A little about Minima.'],
  ];
  async function visit(section, title) {
    const entry = settings.getByRole('button', { name: section, exact: true });
    if (!(await entry.isVisible())) await settings.getByRole('button', { name: 'Toggle settings navigation' }).click();
    await entry.click();
    await settings.getByRole('heading', { name: title, exact: true }).waitFor();
    assert.equal(await settings.getByRole('heading', { name: section, exact: true }).first().isVisible(), true);
    const pane = settings.locator('.studio-main');
    assert.equal(await pane.evaluate(el => el.scrollWidth > el.clientWidth + 1), false, section + ' must not scroll horizontally.');
  }
  for (const [section, title] of restored) await visit(section, title);
  await visit('Focus', 'Make room to focus.');
  const monitor = settings.getByRole('switch', { name: 'Activity monitoring', exact: true });
  await monitor.waitFor();
  assert.equal(await monitor.isChecked(), false);
  assert.equal(await settings.getByRole('switch', { name: 'Distraction reminders' }).isChecked(), false);
  assert.equal(await settings.getByRole('switch', { name: 'Block distractions' }).isChecked(), false);
  assert.equal(await settings.getByText('Monitoring schedule', { exact: true }).count(), 0);
  await monitor.click();
  await settings.getByRole('group', { name: 'Choose what to track' }).waitFor();
  await settings.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(await monitor.isChecked(), false, 'Cancel must not enable monitoring');
  await settings.getByRole('button', { name: 'Add distraction' }).click();
  await settings.getByRole('textbox', { name: 'Distraction target' }).fill('youtube.com');
  await settings.getByRole('combobox', { name: 'Distraction mode' }).selectOption('smart');
  await settings.getByRole('button', { name: 'Save distraction' }).click();
  await settings.getByRole('button', { name: 'Remove youtube.com' }).waitFor();
  await visit('Privacy & permissions', /^You decide what.s shared\.$/);
  assert.equal(await settings.getByRole('combobox', { name: 'Share activity with Dot' }).count(),0);
  await settings.getByText('60 days', { exact: true }).waitFor();
  await settings.getByRole('button', { name: 'Edit never track list' }).click();
  await settings.getByRole('textbox', { name: 'Never track websites' }).fill('example.org');
  await settings.getByRole('button', { name: 'Save never track list' }).click();
  await settings.getByText('Never track list saved.', { exact: true }).waitFor();
  await settings.getByRole('button', { name: 'Revoke all activity access' }).click();
  await settings.getByRole('button', { name: 'Confirm revoke' }).click();
  await page.waitForFunction(async () => (await window.minimaAskDot.Activity()).settings.permissions.sharing==='never');
  const revoked = await page.evaluate(() => window.minimaAskDot.Activity());
  assert.equal(revoked.settings.enabled, false);
  assert.equal(revoked.settings.rules[0].mode, 'smart');
  assert.ok(revoked.settings.excludeSites.includes('example.org'));
  await settings.getByRole('button', { name: 'Website activity permission' }).click();
  await settings.getByRole('dialog',{name:'Choose your browsers'}).waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(async()=>{const s=(await window.minimaAskDot.Activity()).settings;await window.minimaAskDot.ActivitySave({...s,permissions:{...s.permissions,browser:true}});});
  await page.waitForFunction(async () => (await window.minimaAskDot.Activity()).settings.permissions.browser);
  assert.equal((await page.evaluate(() => window.minimaAskDot.Activity())).sensorOn, false);
  await visit('Connections', 'Keep in touch.');
  assert.equal(await settings.getByText('Browser extension',{exact:true}).count(),0);
  assert.equal(await settings.getByRole('textbox',{name:'Extension IDs'}).count(),0);
  await visit('Activity', 'See where time went.');
  await settings.locator('.activity-report[data-calendar-start]').first().waitFor();
  await settings.getByText('Apps & websites', { exact: true }).first().waitFor();
  await settings.getByRole('button', { name: 'Day', exact: true }).click();
  assert.equal(await settings.getByRole('button', { name: 'Previous day', exact: true }).isDisabled(), true);
  assert.equal(await settings.getByRole('button', { name: 'Next day', exact: true }).isDisabled(), true);
  await settings.getByRole('button', { name: 'Month', exact: true }).click();
  await settings.locator('.activity-bars[data-range=month]').first().waitFor();
  await settings.getByRole('heading', { name: 'Distraction insights', exact: true }).waitFor();
  assert.equal(await settings.getByRole('heading', { name: 'Productivity trends', exact: true }).count(),0);
  assert.equal(await settings.getByRole('button', { name: 'Focus settings', exact: true }).count(),0);
  console.log('Focus/Privacy and Day/Week/Month Studio smoke passed without enabling tracking.');
  await visit('Storage & data', 'Keep what matters.');
  await settings.getByRole('button', { name: 'Export memories', exact: true }).waitFor();
  await settings.getByRole('button', { name: 'Full backup', exact: true }).waitFor();
  assert.equal(await settings.getByRole('button', { name: 'Export preferences', exact: true }).count(),0);
  assert.equal(await settings.getByText('Conversation archive', { exact: true }).count(), 0);
  assert.equal(await settings.getByRole('region', { name: 'Measured local storage', exact: true }).count(), 0);
  await settings.getByRole('button', { name: 'Clear voice cache', exact: true }).waitFor();
  assert.equal(await settings.getByRole('button', { name: 'Clear voice cache', exact: true }).isDisabled(), true);
  await visit('Connections', 'Keep in touch.');
  const connection = await page.evaluate(() => window.minimaAskDot.Status());
  assert.equal(connection, 'setup');
  await visit('About', 'A little about Minima.');
  const credits = settings.getByRole('button', { name: 'Licences and credits', exact: true });
  assert.equal(await credits.count(), 1);
  assert.equal(await settings.getByLabel('Full licence texts', { exact: true }).isVisible(), false);
  await credits.click();
  const creditsDialog = page.getByRole('dialog', { name: 'Licences and credits', exact: true });
  await creditsDialog.getByText(/Original profile scenes/).waitFor();
  const licenceText = await creditsDialog.getByLabel('Full licence texts', { exact: true }).textContent();
  assert.match(licenceText, /SIL OPEN FONT LICENSE/i);
  assert.match(licenceText, /Lucide/i);
  await page.keyboard.press('Escape');
  await creditsDialog.waitFor({ state: 'hidden' });
  await credits.waitFor();
  assert.equal(await credits.evaluate(button => document.activeElement === button), true);
  const yourData=settings.getByRole('button', { name: 'Your data', exact: true });
  await yourData.click();
  const dataDialog=page.getByRole('dialog', { name: 'Your data', exact: true });
  await dataDialog.getByRole('heading', { name: 'Stored on this device', exact: true }).waitFor();
  for (const name of ['Tutoring and learning memory','Narration and dictation','Focus and activity tracking','Optional reminders, restrictions, and sharing']) {
    assert.equal(await dataDialog.getByRole('heading', { name, exact: true }).count(), 1);
  }
  assert.match(await dataDialog.innerText(), /Monitoring is off by default/);
  await dataDialog.getByRole('button', { name: 'Close data summary', exact: true }).click();
  await dataDialog.waitFor({state:'hidden'});
  await settings.getByRole('heading', { name: 'A little about Minima.', exact: true }).waitFor();
  assert.equal(await yourData.evaluate(button=>document.activeElement===button), true);
  async function checkArtwork(theme) {
    const artwork = settings.locator('.studio-system-landscape');
    const imageOf = await artwork.evaluate(async element => {
      const value = getComputedStyle(element).backgroundImage;
      const image = new Image();
      image.src = value.slice(5, -2);
      await image.decode();
      return { value, width: image.naturalWidth, height: image.naturalHeight };
    });
    assert.match(imageOf.value, new RegExp('about-landscape-' + theme));
    assert.deepEqual([imageOf.width, imageOf.height], [1520, 460]);
  }
  await checkArtwork('day');
  await settings.getByRole('button', { name: 'Switch theme', exact: true }).click();
  await checkArtwork('night');
  await settings.getByRole('button', { name: 'Switch theme', exact: true }).click();
  await settings.getByRole('button', { name: /Search settings/ }).click();
  let search = settings.getByRole('region', { name: 'Find a setting', exact: true });
  await search.getByRole('searchbox', { name: 'Search settings', exact: true }).fill('app activity permission');
  await search.getByRole('button', { name: /^App activity permission/ }).click();
  await settings.getByRole('switch', { name: 'App activity permission', exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'App activity permission');
  assert.equal(await settings.getByRole('switch', { name: 'App activity permission', exact: true }).evaluate(node => node.closest('[data-setting-highlight]')?.getAttribute('data-setting-highlight')), 'true');
  await settings.getByRole('button', { name: /Search settings/ }).click();
  search = settings.getByRole('region', { name: 'Find a setting', exact: true });
  const find = search.getByRole('searchbox', { name: 'Search settings', exact: true });
  await find.fill('playback speed');
  await search.getByRole('button', { name: /^Playback speed.*Voice & teaching/ }).waitFor();
  await find.press('Enter');
  const speedTarget = settings.getByRole('slider', { name: 'Playback speed', exact: true });
  await speedTarget.waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Playback speed');
  assert.equal(await speedTarget.inputValue(), '2', 'Searching must not change the setting.');
  const permissionsBefore = await page.evaluate(() => window.minimaAskDot.Activity());
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w=>new URL(w.webContents.getURL()).searchParams.get('view')==='ask-dot').setSize(420, 620));
  await page.waitForFunction(() => window.innerWidth < 650);
  for (const [section, title] of restored) await visit(section, title);
  const permissionsAfter = await page.evaluate(() => window.minimaAskDot.Activity());
  assert.deepEqual(permissionsAfter.settings.permissions, permissionsBefore.settings.permissions);
  assert.equal(permissionsAfter.sensorOn, false, 'Browsing settings must not turn on monitoring.');
  const historyFile=join(profile,'voice-chats-'+createHash('sha256').update('local-private-board').digest('hex').slice(0,24)+'.json');
  const fixtures=Array.from({length:13},(_,i)=>({id:randomUUID(),turns:[{id:randomUUID(),prompt:'Test chat '+(i+1)}]}));
  await writeFile(historyFile,JSON.stringify(fixtures));
  await page.reload();
  await page.getByRole('button',{name:'Conversation history',exact:true}).click();
  let history=page.getByRole('complementary',{name:'Conversation history',exact:true});
  await history.getByRole('button',{name:'Test chat 13',exact:true}).waitFor();
  assert.equal(await history.getByRole('button',{name:'Clear all chats',exact:true}).count(),0);
  await history.getByRole('button',{name:'Select',exact:true}).click();
  await history.getByRole('checkbox',{name:'Select Test chat 1',exact:true}).check();
  await history.getByRole('checkbox',{name:'Select Test chat 2',exact:true}).check();
  await history.getByRole('button',{name:'Move',exact:true}).click();
  await history.getByRole('button',{name:'Create folder',exact:true}).click();
  await history.getByRole('textbox',{name:'Folder name',exact:true}).fill('Practice');
  await history.getByRole('button',{name:'Create and move',exact:true}).click();
  await history.getByRole('button',{name:'Test chat 1',exact:true}).waitFor();
  assert.equal(await history.getByRole('button',{name:'Test chat 3',exact:true}).count(),0);
  await app.close();
  page=await launch();
  await page.getByRole('button',{name:'Conversation history',exact:true}).click();
  history=page.getByRole('complementary',{name:'Conversation history',exact:true});
  await history.getByRole('combobox',{name:'Filter chats by folder'}).selectOption({label:'Practice'});
  await history.getByRole('button',{name:'Test chat 2',exact:true}).waitFor();
  await history.getByRole('button',{name:'Select',exact:true}).click();
  await history.getByRole('checkbox',{name:'Select Test chat 1',exact:true}).check();
  await history.getByRole('button',{name:'Delete selected',exact:true}).click();
  await history.getByRole('button',{name:'Cancel',exact:true}).click();
  await history.getByRole('checkbox',{name:'Select Test chat 1',exact:true}).waitFor();
  await history.getByRole('button',{name:'Delete selected',exact:true}).click();
  await history.getByRole('button',{name:'Confirm delete',exact:true}).click();
  await history.getByRole('button',{name:'Test chat 1',exact:true}).waitFor({state:'hidden'});
  const remaining=await page.evaluate(()=>window.minimaAskDot.ReadVoiceChats());
  assert.equal(remaining.chats.length,12);
  assert.equal(remaining.chats.find(row=>row.turns[0].prompt==='Test chat 2').folderId,remaining.folders[0].id);
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  settings=page.getByRole('dialog',{name:'Minima Settings'});
  await visit('Storage & data','Keep what matters.');
  const kg=new DatabaseSync(join(profile,'board-knowledge.sqlite'));
  try {
    kg.exec('PRAGMA busy_timeout=3000');
    const add=kg.prepare('INSERT INTO minima_kg_entries VALUES (?,?,?,?,?,?,?,?,?)');
    add.run('local-private-board',randomUUID(),'global.goals','Review vectors','review vectors','["vectors"]','["Worked an example"]',new Date().toISOString(),'active');
    add.run('local-private-board',randomUUID(),'global.weak-points','Resolved example','resolved example','[]','[]',new Date().toISOString(),'resolved');
    add.run('other-owner',randomUUID(),'global.goals','Not this profile','not this profile','[]','[]',new Date().toISOString(),'active');
    kg.prepare('INSERT INTO minima_kg_aliases VALUES (?,?,?,?,?)').run('local-private-board','vectors','vector algebra','Vectors','Vector algebra');
    kg.prepare('INSERT INTO minima_kg_edges VALUES (?,?,?,?,?,?,?)').run('local-private-board','vectors','projection','related','Vectors','Projection','Related');
  } finally {kg.close();}
  async function routeSave(filePath) {
    await app.evaluate(({dialog},path)=>{
      dialog.showSaveDialog=async()=>({canceled:false,filePath:path});
    },filePath);
  }
  const memPath=join(exportsDir,'memories.json');
  await routeSave(memPath);
  await settings.getByRole('button',{name:'Export memories',exact:true}).click();
  await page.getByRole('dialog',{name:'Export learning memories?',exact:true}).getByRole('button',{name:'Save memory export'}).click();
  await settings.getByText('Memory export saved.',{exact:true}).waitFor();
  const mem=JSON.parse(await readFile(memPath,'utf8'));
  assert.equal(mem.format,'minima-memories');
  assert.deepEqual(Object.keys(mem).sort(),['exportedAt','format','memories','version']);
  assert.deepEqual(mem.memories.entries.map(row=>row.status).sort(),['active','resolved']);
  assert.equal(mem.memories.aliases[0].alias,'Vector algebra');
  assert.equal(mem.memories.relationships[0].to,'Projection');
  assert.doesNotMatch(JSON.stringify(mem),/Not this profile|Test chat 2|local-private-board/);
  const backupPath=join(exportsDir,'backup.minima');
  await routeSave(backupPath);
  await settings.getByRole('button',{name:'Full backup',exact:true}).click();
  const backupDialog=page.getByRole('dialog',{name:'Save encrypted backup',exact:true});
  const pass='an example backup password';
  await backupDialog.getByLabel('Backup passphrase',{exact:true}).fill(pass);
  await backupDialog.getByLabel('Repeat passphrase',{exact:true}).fill(pass+' typo');
  await backupDialog.getByRole('button',{name:'Save backup',exact:true}).click();
  await backupDialog.getByRole('alert').waitFor();
  await backupDialog.getByLabel('Repeat passphrase',{exact:true}).fill(pass);
  await backupDialog.getByRole('button',{name:'Save backup',exact:true}).click();
  await settings.getByText('Encrypted backup saved.',{exact:true}).waitFor();
  const encryptedText=await readFile(backupPath,'utf8');
  assert.doesNotMatch(encryptedText,/Review vectors|Test chat 2|example backup password/);
  const encrypted=JSON.parse(encryptedText);
  const key=scryptSync(pass,Buffer.from(encrypted.salt,'base64'),32,{N:131072,r:8,p:1,maxmem:256*1024*1024});
  const decrypt=createDecipheriv('aes-256-gcm',key,Buffer.from(encrypted.iv,'base64'));
  decrypt.setAAD(Buffer.from('Minima desktop backup v1'));
  decrypt.setAuthTag(Buffer.from(encrypted.tag,'base64'));
  const backup=JSON.parse(Buffer.concat([decrypt.update(Buffer.from(encrypted.data,'base64')),decrypt.final()]).toString('utf8'));
  assert.equal(backup.format,'minima-backup');
  assert.equal(backup.data.history.chats.length,12);
  assert.equal(backup.data.history.folders[0].name,'Practice');
  assert.equal(backup.memories.entries.length,2);
  assert.ok(backup.data.studio.boardTheme&&backup.data.voice.language&&backup.data.activity.permissions);
  assert.doesNotMatch(JSON.stringify(backup),/Not this profile|local-private-board|TTS_CACHE_ROUTER_API_KEY|browserPairing/);
  console.log('Native Settings memory export and encrypted backup contents verified with isolated fixtures.');
  const clearChats=settings.getByRole('button',{name:'Clear all chats',exact:true});
  await clearChats.click();
  let confirmation=page.getByRole('dialog',{name:'Delete all 12 local chats?',exact:true});
  await confirmation.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal((await page.evaluate(()=>window.minimaAskDot.ReadVoiceChats())).chats.length,12);
  await clearChats.click();
  confirmation=page.getByRole('dialog',{name:'Delete all 12 local chats?',exact:true});
  await confirmation.getByRole('button',{name:'Confirm clear all chats',exact:true}).click();
  await settings.getByText('Local chats cleared.',{exact:true}).waitFor();
  await app.close();
  page=await launch();
  const cleared=await page.evaluate(()=>window.minimaAskDot.ReadVoiceChats());
  assert.deepEqual(cleared.chats,[]);
  assert.equal(cleared.folders[0].name,'Practice');
  console.log('History legacy migration, folder move/restart, selected deletion and Settings clear/restart passed.');
  await page.evaluate(async () => {
    const api=window.minimaAskDot;
    const studio=await api.StudioRead();
    await api.StudioSave({...studio.prefs,boardTheme:studio.prefs.boardTheme==='paper'?'chalk':'paper'});
    await api.VoiceWritePreferences({voice:'mira',language:'en',speed:0.5});
    await api.MemoryClear({});
    const activity=await api.Activity();
    await api.ActivitySave({...activity.settings,dailyGoalMinutes:41});
  });
  await app.evaluate(({dialog},path)=>{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
  },backupPath);
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  settings=page.getByRole('dialog',{name:'Minima Settings'});
  await visit('Storage & data','Keep what matters.');
  async function openRestore() {
    await settings.getByRole('button',{name:'Restore backup',exact:true}).click();
    return page.getByRole('dialog',{name:'Restore encrypted backup',exact:true});
  }
  let restore=await openRestore();
  await restore.getByLabel('Backup passphrase',{exact:true}).fill('incorrect test passphrase');
  await restore.getByRole('button',{name:'Choose backup',exact:true}).click();
  await restore.getByRole('alert').getByText('Incorrect passphrase or damaged backup.').waitFor();
  await restore.getByLabel('Backup passphrase',{exact:true}).fill(pass);
  await restore.getByRole('button',{name:'Choose backup',exact:true}).click();
  let replace=page.getByRole('dialog',{name:'Replace local Minima data?',exact:true});
  await replace.getByText(/Chats: 12\. Folders: 1\. Memories: 2\./).waitFor();
  assert.equal((await page.evaluate(()=>window.minimaAskDot.ReadVoiceChats())).chats.length,0);
  await replace.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal((await page.evaluate(()=>window.minimaAskDot.ReadVoiceChats())).chats.length,0);
  restore=await openRestore();
  await restore.getByLabel('Backup passphrase',{exact:true}).fill(pass);
  await restore.getByRole('button',{name:'Choose backup',exact:true}).click();
  replace=page.getByRole('dialog',{name:'Replace local Minima data?',exact:true});
  await replace.getByRole('button',{name:'Replace local data',exact:true}).click();
  await page.getByText('Minima backup restored.',{exact:true}).waitFor();
  await app.close();
  page=await launch();
  const restoredBackup=await page.evaluate(async()=>{
    const api=window.minimaAskDot;
    return {history:await api.ReadVoiceChats(),memory:await api.MemorySearch({limit:30}),
      studio:(await api.StudioRead()).prefs,voice:await api.VoiceReadPreferences(),activity:(await api.Activity()).settings};
  });
  assert.deepEqual(restoredBackup.history,backup.data.history);
  assert.deepEqual(restoredBackup.studio,backup.data.studio);
  assert.deepEqual(restoredBackup.voice,backup.data.voice);
  assert.equal(restoredBackup.memory.matches[0].text,'Review vectors');
  assert.equal(restoredBackup.activity.dailyGoalMinutes,backup.data.activity.dailyGoalMinutes);
  assert.equal(restoredBackup.activity.enabled,false);
  console.log('Native encrypted restore: wrong password, preview/cancel, replacement and restart persistence passed.');
  console.log('Native private board launch, sandboxed IPC handshake, draft continuity, F11, reload shortcuts, General, Appearance and Voice preferences, offline Memory, all Settings pages, and restart persistence passed. No Slack or provider calls.');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
  await rm(exportsDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
}
