const endpoint = 'http://127.0.0.1:48613/v1/';
const INTERVAL_MS = 1800;
let running = false;
let pending = false;
let beat;
let priorTab;
let previousSafeTab;
let activeBlock;
let lastMetadataAttempt;

function isYoutube(domain) {
  return domain === 'youtube.com' || domain.endsWith('.youtube.com');
}

function classify(tab) {
  if (!tab || tab.incognito || !tab.url) return null;
  let url;
  try { url = new URL(tab.url); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol)) return null;
  const domain = url.hostname;
  if (!domain.includes('.') || !/^[a-z0-9.-]+$/.test(domain)) return null;
  let category = url.pathname === '/' ? 'home' : 'other';
  let id;
  if (isYoutube(domain)) {
    if (url.pathname.startsWith('/shorts/')) {
      category = 'shorts';
      id = url.pathname.split('/')[2];
    } else if (url.pathname === '/watch' || url.pathname.startsWith('/live/')) {
      category = 'watch';
      id = url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.split('/')[2];
    }
  }
  return { domain, category, videoId: /^[A-Za-z0-9_-]{11}$/.test(id ?? '') ? id : undefined };
}

function readYoutubeMetadata(expectedVideoId) {
  const url = new URL(location.href);
  const id = url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.split('/')[2];
  if (expectedVideoId !== id) return;
  const watch = document.querySelector('ytd-watch-flexy');
  const short = document.querySelector('ytd-reel-video-renderer[is-active]');
  const exactWatch = watch?.getAttribute('video-id') === id;
  const exactShort = short?.getAttribute('video-id') === id
    || (short && [...short.querySelectorAll('a[href]')].some(a => a.getAttribute('href') === '/shorts/' + id));
  if (!exactWatch && !exactShort) return;
  const scope = exactWatch ? watch : short;
  const title = scope.querySelector(exactWatch
    ? '#title h1, h1.ytd-watch-metadata'
    : 'ytd-reel-player-header-renderer #title, ytd-reel-player-header-renderer h2, yt-shorts-video-title-view-model')?.textContent?.trim();
  const channel = scope.querySelector(exactWatch
    ? '#owner ytd-channel-name a, #owner #channel-name a'
    : '#channel-name a, ytd-channel-name a, a[href^="/@"]')?.textContent?.trim();
  if (title) return { title: title.slice(0, 200), ...(channel && { channel: channel.slice(0, 120) }) };
}

function applyLease(domain, category, videoId, block, overrideKey, canCorrect) {
  const stateKey = Symbol.for('minima.focus.short-lease');
  const old = globalThis[stateKey];
  const url = new URL(location.href);
  const youtube = domain === 'youtube.com' || domain.endsWith('.youtube.com');
  const currentCategory = youtube && url.pathname.startsWith('/shorts/') ? 'shorts'
    : youtube && (url.pathname === '/watch' || url.pathname.startsWith('/live/')) ? 'watch'
      : url.pathname === '/' ? 'home' : 'other';
  const currentVideoId = url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.split('/')[2];
  const matches = block && location.hostname === domain && currentCategory === category
    && (!videoId || currentVideoId === videoId) && document.documentElement;
  if (old) {
    if (matches && old.domain === domain && old.category === category && old.videoId === videoId && old.host.isConnected) {
      old.renew(overrideKey, canCorrect);
      return;
    }
    old.dispose();
  }
  if (!matches) return;
  if (youtube && videoId) {
    const video = document.querySelector(category === 'shorts'
      ? 'ytd-reel-video-renderer[is-active] video'
      : 'video.html5-main-video');
    if (video instanceof HTMLVideoElement) video.pause();
  }
  const lastFocus = document.activeElement;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed!important;inset:0!important;display:block!important;background:#101d1a!important;color:#faf7e9!important;z-index:2147483647!important;pointer-events:auto!important;';
  const shadow = host.attachShadow({ mode:'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('*{box-sizing:border-box} .cover{display:grid;place-items:center;min-height:100%;padding:20px;overflow:auto;font:15px/1.5 system-ui,sans-serif}.panel{width:min(100%,430px);padding:clamp(18px,4vw,32px);background:#18322b;border:1px solid #456a5e;border-radius:18px} h1{font:36px/1.1 Georgia,serif;margin:0 0 12px}.controls{display:flex;gap:9px;flex-wrap:wrap;margin-top:12px} button,input{font:inherit} button{cursor:pointer;background:#25463d;color:#fffdf2;border:1px solid #628578;border-radius:8px;padding:7px 11px} input{width:76px;border:1px solid #628578;border-radius:8px;padding:6px;color:#fffdf2;background:#142821} button:focus-visible,input:focus-visible{outline:2px solid #ffe4a5;outline-offset:3px} .back{background:#a7e1ca;color:#122820} form[hidden]{display:none} form{margin-top:14px} p{color:#c4ddd2}');
  shadow.adoptedStyleSheets = [sheet];
  const cover = document.createElement('div');
  cover.className = 'cover';
  const panel = document.createElement('section');
  panel.className = 'panel';
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-modal','true');
  panel.setAttribute('aria-labelledby','heading');
  const heading = document.createElement('h1');
  heading.id = 'heading';
  heading.textContent = 'Back to study?';
  const message = document.createElement('p');
  message.textContent = 'Minima paused this page using your focus settings.';
  const controls = document.createElement('div');
  controls.className = 'controls';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'back';
  back.textContent = 'Back to study';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.textContent = 'Allow temporarily';
  toggle.setAttribute('aria-expanded','false');
  toggle.setAttribute('aria-controls','allow-time');
  toggle.hidden = !overrideKey;
  const correct = document.createElement('button');
  correct.type = 'button';
  correct.textContent = 'Mark educational';
  correct.hidden = !canCorrect;
  const form = document.createElement('form');
  form.id = 'allow-time';
  form.hidden = true;
  const presets = document.createElement('div');
  presets.className = 'controls';
  const label = document.createElement('label');
  label.textContent = 'Custom minutes (1–30) ';
  const custom = document.createElement('input');
  custom.type = 'number'; custom.min = '1'; custom.max = '30'; custom.step = '1'; custom.required = true;
  label.append(custom);
  const confirm = document.createElement('button');
  confirm.type = 'submit';
  confirm.textContent = 'Allow';
  const status = document.createElement('p');
  status.setAttribute('role','status');
  let token = overrideKey;
  let timer;
  let inFlight = false;
  function dispose() {
    clearTimeout(timer);
    const wasFocused = document.activeElement === host;
    host.remove();
    if (wasFocused && lastFocus instanceof HTMLElement && lastFocus.isConnected) lastFocus.focus({ preventScroll:true });
    delete globalThis[stateKey];
  }
  function renew(key, showCorrection) {
    token = key;
    toggle.hidden = !token;
    correct.hidden = !showCorrection;
    clearTimeout(timer);
    timer = setTimeout(dispose, 4000);
  }
  async function action(type, minutes) {
    if (!token || inFlight) return;
    inFlight = true;
    try {
      const result = await chrome.runtime.sendMessage({ type, key:token, ...(minutes !== undefined && {minutes}) });
      if (result?.ok) dispose();
      else status.textContent = 'This request expired. Try again or switch tabs.';
    } catch { status.textContent = 'Minima is unavailable. This pause will expire.'; }
    finally { inFlight = false; }
  }
  back.onclick = event => {
    if (!event.isTrusted) return;
    if (token) void action('minima-back');
    else window.history.back();
  };
  correct.onclick = event => { if (event.isTrusted) void action('minima-correct'); };
  toggle.onclick = event => {
    if (!event.isTrusted) return;
    form.hidden = !form.hidden;
    toggle.setAttribute('aria-expanded', String(!form.hidden));
    if (!form.hidden) presets.querySelector('button')?.focus();
  };
  for (const minutes of [5, 15, 30]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = minutes + ' min';
    button.onclick = event => { if (event.isTrusted) void action('minima-allow', minutes); };
    presets.append(button);
  }
  form.onsubmit = event => {
    event.preventDefault();
    if (event.isTrusted && form.reportValidity()) void action('minima-allow', Number(custom.value));
  };
  cover.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !form.hidden) { event.stopPropagation(); form.hidden = true; toggle.setAttribute('aria-expanded','false'); toggle.focus(); }
    if (event.key !== 'Tab') return;
    const stops = [...panel.querySelectorAll('button,input')].filter(element => element.getClientRects().length > 0);
    if (event.shiftKey && shadow.activeElement === stops[0]) {event.preventDefault(); stops.at(-1)?.focus();}
    else if (!event.shiftKey && shadow.activeElement === stops.at(-1)) {event.preventDefault(); stops[0]?.focus();}
  });
  form.append(presets, label, confirm);
  controls.append(back, toggle, correct);
  panel.append(heading, message, controls, form, status);
  cover.append(panel);
  shadow.append(cover);
  document.documentElement.append(host);
  globalThis[stateKey] = { host, domain, category, videoId, dispose, renew };
  renew(overrideKey, canCorrect);
  back.focus({ preventScroll:true });
}

function lease(tabId, info, block, key, canCorrect = false) {
  return chrome.scripting?.executeScript({
    target:{tabId}, func:applyLease, args:[info?.domain ?? '', info?.category ?? '', info?.videoId ?? null, block, key ?? null, canCorrect],
  }).catch(() => {});
}

async function connection() {
  const {secret, browser} = await chrome.storage.local.get(['secret','browser']);
  if (!secret || !['chrome','edge'].includes(browser) || await chrome.extension.isAllowedIncognitoAccess()
    || !await chrome.permissions.contains({permissions:['tabs']})) return;
  return {secret, browser};
}

async function focusedTab() {
  const focused = await chrome.windows.getLastFocused({windowTypes:['normal']}).catch(() => undefined);
  return focused?.focused && !focused.incognito
    ? (await chrome.tabs.query({active:true, windowId:focused.id}))[0]
    : undefined;
}

function sameTarget(a, b) {
  return a && b && a.domain === b.domain && a.category === b.category && a.videoId === b.videoId;
}

async function send(path, credentials, payload) {
  return fetch(endpoint + path, {
    method:'POST', headers:{Authorization:'Bearer ' + credentials.secret, 'Content-Type':'application/json'},
    body:JSON.stringify({browser:credentials.browser, ...payload}), signal:AbortSignal.timeout(900),
  });
}

async function pulse() {
  if (running) { pending = true; return; }
  running = true;
  try {
    const credentials = await connection();
    if (!credentials) {
      clearInterval(beat); beat = undefined; activeBlock = undefined; previousSafeTab = undefined; lastMetadataAttempt = undefined;
      if (priorTab !== undefined) await lease(priorTab, null, false);
      priorTab = undefined;
      return;
    }
    beat ??= setInterval(() => void pulse(), INTERVAL_MS);
    const tab = await focusedTab();
    const info = classify(tab);
    const old = priorTab;
    priorTab = info ? tab.id : undefined;
    if (old !== undefined && old !== priorTab) {
      activeBlock = undefined;
      await lease(old, null, false);
    }
    const payload = info ? { domain:info.domain, category:info.category } : {};
    if (info?.videoId) payload.youtube = {videoId:info.videoId};
    let verdict;
    try {
      const response = await send('tab', credentials, payload);
      if (response.ok) verdict = await response.json();
      if (info?.videoId && typeof verdict?.metadataKey === 'string' &&
        (lastMetadataAttempt?.tabId !== tab.id || lastMetadataAttempt?.videoId !== info.videoId ||
          Date.now() - lastMetadataAttempt.at >= 8000)) {
        const current = await focusedTab();
        if (!pending && current?.id === tab.id && sameTarget(info, classify(current))) {
          lastMetadataAttempt = {tabId:tab.id, videoId:info.videoId, at:Date.now()};
          const source = await chrome.scripting?.executeScript({target:{tabId:tab.id}, func:readYoutubeMetadata, args:[info.videoId]}).catch(() => undefined);
          const metadata = source?.[0]?.result;
          const active = await focusedTab();
          if (metadata?.title && !pending && active?.id === tab.id && sameTarget(info, classify(active))) {
            const classified = await send('tab', credentials, {...payload, youtube:{videoId:info.videoId,
              metadataKey:verdict.metadataKey, title:metadata.title, ...(metadata.channel && {channel:metadata.channel})}});
            if (classified.ok) verdict = await classified.json();
          }
        }
      }
    } catch { /* Local support is unavailable: fail open. */ }
    if (!info) return;
    const now = await focusedTab();
    if (now?.id !== tab.id || !sameTarget(info, classify(now)) || pending) return;
    const key = typeof verdict?.overrideKey === 'string' ? verdict.overrideKey : undefined;
    activeBlock = verdict?.block === true && key ? { tabId:tab.id, info, key } : undefined;
    if (verdict && verdict.block === false) previousSafeTab = tab.id;
    if (verdict?.block === true || old === tab.id) await lease(tab.id, info, verdict?.block === true, key, verdict?.canCorrect === true);
  } catch { /* Any existing restraint expires without a new lease. */ }
  finally {
    running = false;
    if (pending) { pending = false; void pulse(); }
  }
}

async function onAction(message, sender) {
  const block = activeBlock;
  if (!block || sender.tab?.id !== block.tabId || sender.tab.incognito || sender.frameId !== 0 || message.key !== block.key) return false;
  const now = await focusedTab();
  if (now?.id !== block.tabId || !sameTarget(block.info, classify(now))) return false;
  if (message.type === 'minima-back') {
    if (previousSafeTab !== undefined && previousSafeTab !== now.id) {
      const previous = await chrome.tabs.get(previousSafeTab).catch(() => undefined);
      if (previous && !previous.incognito) {
        await chrome.tabs.update(previous.id, {active:true});
        await chrome.windows.update(previous.windowId, {focused:true});
        return true;
      }
    }
    await chrome.tabs.goBack(now.id);
    return true;
  }
  const correction = message.type === 'minima-correct';
  if (!correction && (message.type !== 'minima-allow' || !Number.isInteger(message.minutes) || message.minutes < 1 || message.minutes > 30)) return false;
  const credentials = await connection();
  if (!credentials) return false;
  const response = await send(correction ? 'correct' : 'allow', credentials, {key:block.key, ...(!correction && {minutes:message.minutes})});
  if (response.ok) { activeBlock = undefined; void pulse(); }
  return response.ok;
}

chrome.tabs.onActivated.addListener(() => void pulse());
chrome.tabs.onUpdated.addListener((_id, change, tab) => { if (tab.active && (change.url || change.title || change.status === 'complete')) void pulse(); });
chrome.windows.onFocusChanged.addListener(() => void pulse());
chrome.permissions.onRemoved.addListener(() => void pulse());
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.tab?.incognito) return;
  if (message === 'refresh') { void pulse(); return; }
  if (message?.type !== 'minima-back' && message?.type !== 'minima-allow' && message?.type !== 'minima-correct') return;
  void onAction(message, sender).then(ok => reply({ok})).catch(() => reply({ok:false}));
  return true;
});
chrome.action.onClicked.addListener(() => void chrome.runtime.openOptionsPage());
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'minima-focus-watchdog') void pulse(); });
chrome.alarms.create('minima-focus-watchdog', {periodInMinutes:0.5}).catch(() => {});
void pulse();
