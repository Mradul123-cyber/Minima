import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const executablePath = [
  process.env.MINIMA_TEST_CHROME,
  String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
  String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
].find(file => file && existsSync(file));
if (!executablePath) throw Error('Set MINIMA_TEST_CHROME to a Chromium executable.');
const source = readFileSync(new URL('../browser-extension/background.js', import.meta.url), 'utf8');
const before = source.indexOf('function applyLease(');
const after = source.indexOf('function lease(', before);
assert.ok(before >= 0 && after > before);
const browser = await chromium.launch({ executablePath, headless:true });
try {
  const context = await browser.newContext({serviceWorkers:'block'});
  await context.route('**/*', async route => {
    if (route.request().url() === 'https://www.youtube.com/watch?v=abcdefG1234') {
      await route.fulfill({contentType:'text/html',body:'<!doctype html><button id="start">Original focus</button>'});
    } else await route.abort();
  });
  const page = await context.newPage();
  await page.goto('https://www.youtube.com/watch?v=abcdefG1234');
  await page.locator('#start').focus();
  await page.addScriptTag({content:`
    ${source.slice(before, after)}
    globalThis.actions = [];
    globalThis.chrome.runtime = { sendMessage: async message => { actions.push(message); return {ok:true}; } };
    globalThis.openLease = () => applyLease(location.hostname, 'watch', 'abcdefG1234', true, 'one-key', true);
    openLease();
  `});
  assert.equal(await page.evaluate(() => document.activeElement.id), '');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.evaluate(() => globalThis.openLease()); // heartbeat must preserve the expanded picker and focus
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => globalThis.actions.length === 1);
  assert.deepEqual(await page.evaluate(() => globalThis.actions[0]), {type:'minima-allow',key:'one-key',minutes:15});
  await page.waitForFunction(() => document.activeElement.id === 'start');
  await page.evaluate(() => globalThis.openLease());
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => globalThis.actions.length === 2);
  assert.deepEqual(await page.evaluate(() => globalThis.actions[1]), {type:'minima-correct',key:'one-key'});
  assert.equal(await page.evaluate(() => document.activeElement.id), 'start');
  console.log('Browser overlay keyboard flow and focus restoration passed against intercepted synthetic video.');
} finally { await browser.close(); }
