const endpoint = 'http://127.0.0.1:48613/v1/tab';
const INTERVAL_MS = 1800;
let running = false;
let pending = false;
let beat;
let priorTab;

function applyLease(domain, category, block) {
  const key = Symbol.for('minima.focus.short-lease');
  const prev = globalThis[key];
  const currentCategory = (() => {
    const host = location.hostname;
    if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      if (location.pathname === '/shorts' || location.pathname.startsWith('/shorts/')) return 'shorts';
      if (location.pathname === '/watch' || location.pathname.startsWith('/live/')) return 'watch';
    }
    return location.pathname === '/' ? 'home' : 'other';
  })();
  if (prev) { clearTimeout(prev.timer); prev.host.remove(); delete globalThis[key]; }
  if (!block || location.hostname !== domain || currentCategory !== category || !document.documentElement) return;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed!important;inset:0!important;display:block!important;background:#101514!important;color:white!important;z-index:2147483647!important;pointer-events:auto!important;';
  const shadow = host.attachShadow({ mode:'closed' });
  const cover = document.createElement('div');
  cover.style.cssText = 'display:grid;place-items:center;height:100%;font:600 20px system-ui;padding:18px;text-align:center;';
  cover.textContent = 'Paused by your Minima focus rule. You can switch tabs or end focus in Minima.';
  shadow.append(cover);
  document.documentElement.append(host);
  globalThis[key] = { host, timer: setTimeout(() => { host.remove(); delete globalThis[key]; }, 4000) };
}
function lease(tabId, domain, category, block) {
  return chrome.scripting?.executeScript({ target:{tabId}, func:applyLease, args:[domain, category, block] }).catch(() => {});
}
function classify(tab) {
  if (!tab || tab.incognito || !tab.url) return null;
  let url;
  try { url = new URL(tab.url); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol)) return null;
  const domain = url.hostname;
  if (!domain.includes('.') || !/^[a-z0-9.-]+$/.test(domain)) return null;
  let category = url.pathname === '/' ? 'home' : 'other';
  if (domain === 'youtube.com' || domain.endsWith('.youtube.com')) {
    if (url.pathname === '/shorts' || url.pathname.startsWith('/shorts/')) category = 'shorts';
    else if (url.pathname === '/watch' || url.pathname.startsWith('/live/')) category = 'watch';
  }
  return { domain, category };
}
async function pulse() {
  if (running) { pending = true; return; }
  running = true;
  try {
    const {secret, browser} = await chrome.storage.local.get(['secret', 'browser']);
    if (!secret || !['chrome', 'edge'].includes(browser) || await chrome.extension.isAllowedIncognitoAccess() ||
        !await chrome.permissions.contains({ permissions:['tabs'] })) {
      clearInterval(beat);
      beat = undefined;
      if (priorTab !== undefined) await lease(priorTab, '', '', false);
      priorTab = undefined;
      return;
    }
    beat ??= setInterval(() => void pulse(), INTERVAL_MS);
    const focused = await chrome.windows.getLastFocused({ windowTypes:['normal'] }).catch(() => undefined);
    const [tab] = focused?.focused && !focused.incognito
      ? await chrome.tabs.query({active:true, windowId:focused.id})
      : [];
    const info = classify(tab);
    const old = priorTab;
    priorTab = info ? tab.id : undefined;
    if (old !== undefined && old !== priorTab) await lease(old, '', '', false);
    let blocked = false;
    try {
      const response = await fetch(endpoint, {
        method:'POST', headers:{Authorization:'Bearer '+secret, 'Content-Type':'application/json'},
        body:JSON.stringify({browser, ...info}), signal:AbortSignal.timeout(900),
      });
      blocked = response.ok && (await response.json()).block === true;
    } catch { /* Loopback unavailable: fail open. */ }
    if (info) {
      const now = await chrome.tabs.get(tab.id).catch(() => undefined);
      const again = classify(now);
      if (now?.active && again?.domain === info.domain && again.category === info.category && !pending) {
        if (blocked || old === tab.id) await lease(tab.id, info.domain, info.category, blocked);
      }
    }
  } catch { /* Any existing restraint expires without a new lease. */ }
  finally {
    running = false;
    if (pending) { pending = false; void pulse(); }
  }
}
chrome.tabs.onActivated.addListener(() => void pulse());
chrome.tabs.onUpdated.addListener((_id, change, tab) => { if (tab.active && (change.url || change.status === 'complete')) void pulse(); });
chrome.windows.onFocusChanged.addListener(() => void pulse());
chrome.permissions.onRemoved.addListener(() => void pulse());
chrome.runtime.onMessage.addListener((message, sender) => { if (message === 'refresh' && sender.id === chrome.runtime.id && !sender.tab?.incognito) void pulse(); });
chrome.action.onClicked.addListener(() => void chrome.runtime.openOptionsPage());
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'minima-focus-watchdog') void pulse(); });
chrome.alarms.create('minima-focus-watchdog', {periodInMinutes:0.5}).catch(() => {});
void pulse();
