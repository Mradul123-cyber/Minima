importScripts('native-transport.js');
const INTERVAL_MS = 1800;
let running = false;
let pending = false;

let priorTab;
let activeBlock;
let lastMetadataAttempt;
const FAVICON_PERMISSION = {permissions:['favicon']};
const FAVICON_RETRY_MS = 30_000;
const FAVICON_SUCCESS_MS = 10 * 60_000;
const MAX_FAVICON_BYTES = 6126; // Base64 plus its type marker stays below 8,192 characters.
const faviconAttempts = new Map();
let faviconDefault;
let tabEpoch = 0;
const failedSiteLeases = new Map();
const SITE_LEASE_RETRY_MS = 30_000;

function faviconReady(info) {
  return info && (faviconAttempts.get((info.private?'private:':'')+info.domain) ?? 0) <= Date.now();
}

function setFaviconCooldown(info, timeout) {
  const domain=(info.private?'private:':'')+info.domain;
  faviconAttempts.delete(domain);
  faviconAttempts.set(domain, Date.now() + timeout);
  if (faviconAttempts.size > 128) faviconAttempts.delete(faviconAttempts.keys().next().value);
}

async function readCachedFavicon(pageUrl) {
  // This Chromium-owned endpoint reads its local favicon cache only. Never fetch tab.favIconUrl.
  const url = new URL(chrome.runtime.getURL('/_favicon/'));
  if (url.protocol !== 'chrome-extension:' || url.hostname !== chrome.runtime.id) return;
  url.searchParams.set('pageUrl', pageUrl);
  url.searchParams.set('size', '32');
  const response = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(600)});
  const mime = response.headers.get('Content-Type');
  if (!response.ok || mime && !/^image\/png(?:\s*;|$)/i.test(mime)
    || Number(response.headers.get('Content-Length')) > MAX_FAVICON_BYTES || !response.body) return;
  const output = new Uint8Array(MAX_FAVICON_BYTES);
  const reader = response.body.getReader();
  let length = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (length + value.length > output.length) { await reader.cancel(); return; }
      output.set(value, length);
      length += value.length;
    }
  } finally { reader.releaseLock(); }
  if (length < 45 || ![137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((byte,i)=>output[i]===byte)) return;
  const header = new DataView(output.buffer);
  const width = header.getUint32(16), height = header.getUint32(20);
  if (!width || !height || width > 64 || height > 64) return;
  return 'data:image/png;base64,' + btoa(String.fromCharCode(...output.subarray(0,length)));
}

function sameActiveTab(previous, current) {
  return previous && current && current.active && (previous.incognito===true)===(current.incognito===true)
    && previous.id === current.id && previous.windowId === current.windowId && previous.url === current.url;
}

async function submitFavicon(tab, info, credentials, key, epoch) {
  if (!faviconReady(info) || typeof key !== 'string' || !/^[A-Za-z0-9_-]{16,96}$/.test(key)
    || typeof tab.url !== 'string' || tab.url.length > 8192) return;
  const isPrivate=info.private===true;
  setFaviconCooldown(info,FAVICON_RETRY_MS);
  try {
    if (!await chrome.permissions.contains(FAVICON_PERMISSION)
      || !sameActiveTab(tab, await focusedTab(isPrivate)) || tabEpoch !== epoch) return;
    const pageUrl = new URL(tab.url);
    if (pageUrl.username || pageUrl.password) return;
    // Chromium returns its generic image for a cache miss; compare it against a reserved
    // never-visited domain, using the same internal endpoint and requested pixel size.
    const generic = faviconDefault ??= readCachedFavicon('https://minima-favicon-probe.invalid/').catch(()=>undefined);
    const [png, fallback] = await Promise.all([readCachedFavicon(pageUrl.href), generic]);
    if (!fallback && faviconDefault === generic) faviconDefault = undefined;
    if (!png || !fallback || png === fallback) return;
    const latest = await connection(isPrivate);
    if (latest?.session !== credentials.session || !latest?.monitoring || (isPrivate&&!latest.privateMonitoring)
      || !await chrome.permissions.contains(FAVICON_PERMISSION)
      || !sameActiveTab(tab, await focusedTab(isPrivate)) || tabEpoch !== epoch) return;
    const result = await send('favicon', latest, {key, domain:info.domain, png,...(isPrivate&&{private:true})});
    if(result.ok&&tabEpoch===epoch)setFaviconCooldown(info,FAVICON_SUCCESS_MS);
  } catch { /* Favicons are optional; missing or expired artwork is not an error. */ }
}


function isYoutube(domain) {
  return domain === 'youtube.com' || domain === 'www.youtube.com' || domain === 'm.youtube.com';
}

function classify(tab, allowPrivate=false) {
  if (!tab || (tab.incognito&&!allowPrivate) || !tab.url) return null;
  let url;
  try { url = new URL(tab.url); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol)) return null;
  const domain = url.hostname.toLowerCase().replace(/\.$/u,'');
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
  return {domain,category,videoId:/^[A-Za-z0-9_-]{11}$/.test(id??'')?id:undefined,...(tab.incognito===true&&{private:true})};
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

function applyLease(domain, category, videoId, block, overrideKey, canCorrect, dailyLimit) {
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
      old.renew(overrideKey, canCorrect, dailyLimit);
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
  // A cover alone doesn't stop site shortcuts or autofocus from reaching the page.
  // A native modal keeps the underlying document inert without changing the site's DOM.
  const host = document.createElement('dialog');
  host.setAttribute('aria-label','Back to study?');
  host.style.cssText = 'position:fixed!important;inset:0!important;box-sizing:border-box!important;width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;background:#101d1a!important;color:#faf7e9!important;pointer-events:auto!important;';
  host.addEventListener('cancel', event => event.preventDefault());
  const shell = document.createElement('div');
  shell.style.cssText = 'height:100%!important;width:100%!important;';
  host.append(shell);
  const shadow = shell.attachShadow({ mode:'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('*{box-sizing:border-box} .cover{display:grid;place-items:center;min-height:100%;padding:20px;overflow:auto;font:15px/1.5 system-ui,sans-serif}.panel{width:min(100%,430px);padding:clamp(18px,4vw,32px);background:#18322b;border:1px solid #456a5e;border-radius:18px} h1{font:36px/1.1 Georgia,serif;margin:0 0 12px}.controls{display:flex;gap:9px;flex-wrap:wrap;margin-top:12px} button{font:inherit} button{cursor:pointer;background:#25463d;color:#fffdf2;border:1px solid #628578;border-radius:8px;padding:7px 11px}  button:focus-visible{outline:2px solid #ffe4a5;outline-offset:3px} .back{background:#a7e1ca;color:#122820} p{color:#c4ddd2}');
  shadow.adoptedStyleSheets = [sheet];
  const cover = document.createElement('div');
  cover.className = 'cover';
  const panel = document.createElement('section');
  panel.className = 'panel';
  const heading = document.createElement('h1');
  heading.textContent = 'Back to study?';
  const message = document.createElement('p');
  message.textContent = 'Minima paused this page using your focus settings.';
  const controls = document.createElement('div');
  controls.className = 'controls';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'back';
  back.textContent = 'Back to study';
  const correct = document.createElement('button');
  correct.type = 'button';
  correct.textContent = 'Mark educational';
  correct.hidden = !canCorrect;
  const status = document.createElement('p');
  status.setAttribute('role','status');
  let token = overrideKey;
  let timer;
  let inFlight = false;
  function dispose() {
    clearTimeout(timer);
    const wasFocused = document.activeElement === shell || document.activeElement === host;
    host.close();
    host.remove();
    if (wasFocused && lastFocus instanceof HTMLElement && lastFocus.isConnected) lastFocus.focus({ preventScroll:true });
    delete globalThis[stateKey];
  }
  function renew(key, showCorrection, limitReached) {
    token = key;
    back.hidden = !token;
    message.textContent = limitReached ? 'Your shared 30-minute limit is reached. It resets at midnight.' : 'Minima paused this page using your focus settings.';
    correct.hidden = !showCorrection;
    clearTimeout(timer);
    timer = setTimeout(dispose, 4000);
  }
  async function action(type) {
    if (!token || inFlight) return;
    inFlight = true;
    try {
      const result = await chrome.runtime.sendMessage({ type, key:token });
      if (result?.ok) dispose();
      else status.textContent = 'This request expired. Try again or switch tabs.';
    } catch { status.textContent = 'Minima is unavailable. This pause will expire.'; }
    finally { inFlight = false; }
  }
  back.onclick = event => {
    if (!event.isTrusted) return;
    if (token) void action('minima-back');
  };
  correct.onclick = event => { if (event.isTrusted) void action('minima-correct'); };
  cover.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key !== 'Tab') return;
    const stops = [...panel.querySelectorAll('button')].filter(element => element.getClientRects().length > 0);
    if (event.shiftKey && shadow.activeElement === stops[0]) {event.preventDefault(); stops.at(-1)?.focus();}
    else if (!event.shiftKey && shadow.activeElement === stops.at(-1)) {event.preventDefault(); stops[0]?.focus();}
  });
  cover.addEventListener('keyup', event => event.stopPropagation());
  controls.append(back, correct);
  panel.append(heading, message, controls, status);
  cover.append(panel);
  shadow.append(cover);
  document.documentElement.append(host);
  try { host.showModal(); } catch { host.remove(); return; }
  globalThis[stateKey] = { host, domain, category, videoId, dispose, renew };
  renew(overrideKey, canCorrect, dailyLimit);
  back.focus({ preventScroll:true });
}

async function lease(tabId, info, block, key, canCorrect = false, dailyLimit = false) {
  try {
    if (typeof chrome.scripting?.executeScript !== 'function') return Promise.resolve(false);
    return chrome.scripting.executeScript({
      target:{tabId}, func:applyLease, args:[info?.domain ?? '', info?.category ?? '', info?.videoId ?? null, block, key ?? null, canCorrect, dailyLimit],
    }).then(()=>true,()=>false);
  } catch { return Promise.resolve(false); }
}

function rememberFailedSiteLease(tab) {
  failedSiteLeases.delete(tab.id);
  failedSiteLeases.set(tab.id, {url:tab.url, until:Date.now()+SITE_LEASE_RETRY_MS});
  if (failedSiteLeases.size > 32) failedSiteLeases.delete(failedSiteLeases.keys().next().value);
}


async function canBlockSite(tab, info) {
  if (!info || !tab?.active || typeof chrome.scripting?.executeScript !== 'function') return false;
  const failure = failedSiteLeases.get(tab.id);
  if (failure?.url === tab.url && failure.until > Date.now()) return false;
  if (failure) failedSiteLeases.delete(tab.id);
  try {
    const url = new URL(tab.url);
    // Test the permission already granted for this exact origin. Never request
    // more access automatically or infer scripting access from tab access.
    return await chrome.permissions.contains({permissions:['scripting'], origins:[url.origin+'/*']});
  } catch { return false; }
}
let lastConnection;
let helloPending;
let privateSettingsBlocked=false;
async function privateAccess(){
  try{return await chrome.extension.isAllowedIncognitoAccess()===true;}catch{return undefined;}
}
async function connection(fresh=false) {
  const privateGranted=await privateAccess();
  if (!fresh&&lastConnection?.session&&lastConnection.session===minimaNative.session&&
      lastConnection.privateGranted===privateGranted&&Date.now()-lastConnection.at<1000) {
    return lastConnection;
  }
  if (helloPending) return helloPending;
  helloPending = (async () => {
    const tabsGranted = await chrome.permissions.contains({permissions:['tabs']});
    const response = await minimaNative.request('hello', {tabsGranted,privateGranted,privateSettingsSupported:true,tabAccessSetupSupported:true,browserRevocationSupported:true});
    const session = minimaNative.session;
    if (response.status !== 200 || !session || typeof response.body?.enabled !== 'boolean') return;
    const revoke=typeof response.body.browserRevocationRequest==='string'&&siteApprovalId.test(response.body.browserRevocationRequest);
    revocationLocked=!!revoke||!response.body.enabled;
    privateSettingsBlocked=!!revoke;
    if(revoke)void revokeBrowserActivity(response.body.browserRevocationRequest,session);
    if(!privateSettingsBlocked&&response.body.privateSettingsRequest)void openPrivateSettings(response.body.privateSettingsRequest,session);
    if(!revocationLocked&&!tabsGranted&&response.body.tabAccessRequest)void openPrivateSettings(response.body.tabAccessRequest,session,true);
    return (lastConnection={session,tabsGranted,privateGranted,enabled:!revocationLocked,
      monitoring:!revocationLocked&&response.body.monitoring===true,privateMonitoring:privateGranted&&response.body.privateMonitoring===true,at:Date.now()});
  })();
  try { return await helloPending; } finally { helloPending = undefined; }
}

function focusedWindow(){
  return chrome.windows.getLastFocused({windowTypes:['normal']}).catch(()=>undefined);
}
async function focusedTab(allowPrivate=false, knownWindow){
  const focused=knownWindow??await focusedWindow();
  if(!focused?.focused||(focused.incognito&&(!allowPrivate||!await privateAccess())))return;
  const tab=(await chrome.tabs.query({active:true,windowId:focused.id}))[0];
  if(tab&&(tab.incognito===true)===(focused.incognito===true))return tab;
}

function sameTarget(a, b) {
  return a && b && a.domain===b.domain&&a.category===b.category&&a.videoId===b.videoId&&a.private===b.private;
}

async function send(path, credentials, payload) {
  const response = await minimaNative.request(path, payload, credentials.session);
  return {ok:response.status >= 200 && response.status < 300, json:async()=>response.body};
}


// Poll in the extension worker's existing heartbeat, even when the active app is
// the Minima desktop board. A pending request can only open our own review page.
let siteApprovalPolling = false;
let nextSiteApprovalPoll = 0;
const openedSiteApprovals = new Set();
const siteApprovalTabs = new Map();
chrome.tabs.onRemoved?.addListener(tabId=>{
  const id=siteApprovalTabs.get(tabId);
  if(!id)return;
  siteApprovalTabs.delete(tabId);
  void connection(true).then(state=>{
    if(state?.enabled&&state.tabsGranted)return send('site-permissions',state,{action:'cancel',id});
  }).catch(()=>{});
});
const siteApprovalId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

const handledPrivateSettings=new Map();
let revocationLocked=false;
const browserRevocations=new Map();
const ownedOptionalPermissions=['tabs','scripting','favicon'];
function websiteGrants(granted){
  return {
    permissions:(granted.permissions??[]).filter(name=>ownedOptionalPermissions.includes(name)),
    origins:(granted.origins??[]).filter(origin=>/^(?:https?|\*):\/\//i.test(origin)),
  };
}
async function cancelBrowserReviews(){
  for(const request of handledPrivateSettings.values())request.expires=0;
  const targets=['site-review.html','tab-access.html'].map(page=>chrome.runtime.getURL(page)+'?');
  const approvals=await chrome.tabs.query({url:targets.map(prefix=>prefix.slice(0,-1)+'*')}).catch(()=>[]);
  const ids=new Set(approvals.filter(tab=>!tab.incognito&&Number.isInteger(tab.id)&&
    targets.some(prefix=>tab.url?.startsWith(prefix)||tab.pendingUrl?.startsWith(prefix))).map(tab=>tab.id));
  for(const request of handledPrivateSettings.values())if(request.tabAccess&&Number.isInteger(request.tabId)){
    const tab=await chrome.tabs.get(request.tabId).catch(()=>undefined);
    if(tab&&!tab.incognito&&targets.some(prefix=>tab.url?.startsWith(prefix)||tab.pendingUrl?.startsWith(prefix)))ids.add(request.tabId);
  }
  await Promise.all([...ids].map(id=>chrome.tabs.remove(id).catch(()=>{})));
}
async function revokeBrowserActivity(id,session){
  if(typeof id!=='string'||!siteApprovalId.test(id))return;
  let state=browserRevocations.get(id);
  const now=Date.now();
  if(state&&(state.running||state.acknowledged||now-state.lastAttempt<2500))return;
  if(!state){
    state={running:false,acknowledged:false,lastAttempt:0};
    if(browserRevocations.size>=16)browserRevocations.delete(browserRevocations.keys().next().value);
    browserRevocations.set(id,state);
  }
  state.running=true;state.lastAttempt=now;
  let removed=false;
  try{
    activeBlock=undefined;lastMetadataAttempt=undefined;tabEpoch++;
    const old=priorTab;priorTab=undefined;
    await Promise.all([cancelBrowserReviews(),Number.isInteger(old)?lease(old,null,false):null]);
    if(minimaNative.session!==session)return;
    // Only remove this extension's optional grants, never the browser's private-window preference.
    const grants=websiteGrants(await chrome.permissions.getAll());
    if(grants.permissions.length||grants.origins.length)await chrome.permissions.remove(grants);
    const remaining=websiteGrants(await chrome.permissions.getAll());
    removed=!remaining.permissions.length&&!remaining.origins.length;
  }catch{/* Desktop retries; a partial removal must not be acknowledged as complete. */}
  finally{
    try{
      const reply=await minimaNative.request('private-settings',{id,opened:removed},session);
      state.acknowledged=removed&&reply.status>=200&&reply.status<300;
    }catch{/* Native session gone; the queued request can be retried after reload. */}
    state.running=false;lastConnection=undefined;
    if(removed)void pulse();
  }
}

let privateSettingsTab;
async function openPrivateSettings(id,session,tabAccess=false){
  if(typeof id!=='string'||!siteApprovalId.test(id))return;
  let result=handledPrivateSettings.get(id);
  if(!result){
    result={inFlight:true,opened:false,acknowledged:false,tabAccess,session,expires:Date.now()+120000};
    handledPrivateSettings.set(id,result);
    if(handledPrivateSettings.size>32)handledPrivateSettings.delete(handledPrivateSettings.keys().next().value);
    const deadline=Date.now()+4500;
    const valid=()=>!(tabAccess?revocationLocked:privateSettingsBlocked)&&minimaNative.session===session&&Date.now()<deadline;
    try{
      const ownId=chrome.runtime.id;
      if(!/^[a-p]{32}$/.test(ownId))return;
      const scheme=navigator.userAgent.includes('Edg/')?'edge':'chrome';
      const url=tabAccess?chrome.runtime.getURL('tab-access.html')+'?request='+id:scheme+'://extensions/?id='+ownId;
      const normal=await focusedWindow();
      if(!valid())return;
      let tab;
      if(!tabAccess&&privateSettingsTab!==undefined&&typeof chrome.tabs.get==='function'){
        const cached=await chrome.tabs.get(privateSettingsTab).catch(()=>undefined);
        if(!valid())return;
        if(cached&&!cached.incognito&&(cached.url===url||cached.pendingUrl===url)){
          tab=await chrome.tabs.update(cached.id,{active:true});
        }
      }
      if(!valid())return;
      if(!tab){
        if(normal&&!normal.incognito&&Number.isInteger(normal.id)){
          tab=await chrome.tabs.create({windowId:normal.id,url,active:true});
        }else{
          const window=await chrome.windows.create({url,type:'normal',incognito:false,focused:true});
          tab=window?.tabs?.[0];
          // Some browser builds omit window.tabs from windows.create.
          if(!tab&&window&&!window.incognito&&Number.isInteger(window.id))tab={windowId:window.id};
        }
      }
      if(!tab||tab.incognito||!Number.isInteger(tab.windowId)||!valid())return;
      await chrome.windows.update(tab.windowId,{focused:true});
      if(tabAccess)result.tabId=tab.id;else privateSettingsTab=tab.id;
      result.opened=true;
    }catch{/* Browser rejected the internal destination or could not open a normal window. */}
    finally{
      result.inFlight=false;
      await acknowledgePrivateSettings(id,result,session);
    }
    return;
  }
  await acknowledgePrivateSettings(id,result,session);
}
async function acknowledgePrivateSettings(id,result,session){
  if(result.inFlight||result.acknowledged||minimaNative.session!==session)return;
  result.inFlight=true;
  try{
    const reply=await minimaNative.request('private-settings',{id,opened:result.opened},session);
    result.acknowledged=reply.status>=200&&reply.status<300;
  }finally{result.inFlight=false;}
}

async function pollSiteApprovals(credentials) {
  if (revocationLocked || siteApprovalPolling || Date.now() < nextSiteApprovalPoll || typeof chrome.tabs.create !== 'function') return;
  siteApprovalPolling = true;
  nextSiteApprovalPoll = Date.now() + 1600;
  try {
    const result = await send('site-permissions', credentials, {action:'poll'});
    if (!result.ok) return;
    const data = await result.json();
    const id = data?.request?.id;
    if (typeof id !== 'string' || !siteApprovalId.test(id) || openedSiteApprovals.has(id)) return;
    const latest = await connection();
    if (latest?.session !== credentials.session || !latest?.enabled || !latest?.tabsGranted) return;
    const sites=data.request.sites;
    // Check existing grants in the worker before creating or focusing any tab.
    const validSites=Array.isArray(sites)&&sites.length>0&&sites.length<=400&&JSON.stringify(sites).length<=12000&&
      sites.every(host=>typeof host==='string'&&host.length<=253&&
        /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host));
    if(!validSites)return;
    const canReuse=await chrome.permissions.contains({permissions:['scripting'],
      origins:sites.flatMap(host=>['https://'+host+'/*','http://'+host+'/*'])}).catch(()=>false);
    if(revocationLocked||minimaNative.session!==latest.session)return;
    if(canReuse){
      // If the relay is interrupted, its next poll retries the proof without opening a tab.
      await send('site-permissions',latest,{action:'reuse',id,granted:sites});
      return;
    }
    const page = new URL(chrome.runtime.getURL('site-review.html'));
    page.searchParams.set('siteApproval', id);
    const existing = (await chrome.tabs.query({url:chrome.runtime.getURL('site-review.html')+'*'}).catch(()=>[]))
      .find(tab=>!tab.incognito && tab.url === page.href);
    const normal = await chrome.windows.getLastFocused({windowTypes:['normal']}).catch(()=>undefined);
    if(revocationLocked)return;
    if (existing) {
      await chrome.tabs.update(existing.id, {active:true});
      await chrome.windows.update(existing.windowId, {focused:true}).catch(()=>{});
    } else if (normal && !normal.incognito) {
      await chrome.tabs.create({url:page.href, active:true, windowId:normal.id});
      await chrome.windows.update(normal.id, {focused:true}).catch(()=>{});
    } else {
      await chrome.windows.create({url:page.href, type:'normal', incognito:false, focused:true});
    }
    openedSiteApprovals.add(id);
    if (openedSiteApprovals.size > 32) openedSiteApprovals.delete(openedSiteApprovals.values().next().value);
  } catch { /* A failed or unavailable paired review never changes browser permissions. */ }
  finally { siteApprovalPolling = false; }
}

async function pulse() {
  if (running) { pending = true; return; }
  running = true;
  try {
    const focused=await focusedWindow();
    const privateWindow=focused?.focused&&focused.incognito===true;
    const credentials=await connection(privateWindow);
    if(credentials?.enabled&&credentials.tabsGranted&&!privateWindow)void pollSiteApprovals(credentials);
    if (!credentials?.enabled || !credentials.tabsGranted || !credentials.monitoring) {
      activeBlock = undefined; lastMetadataAttempt = undefined;
      if (priorTab !== undefined) await lease(priorTab, null, false);
      priorTab = undefined;
      return;
    }
    const epoch = tabEpoch;
    const tab = await focusedTab(credentials.privateMonitoring,focused);
    const info = classify(tab,credentials.privateMonitoring);
    const isPrivate=info?.private===true;
    const old = priorTab;
    priorTab = info ? tab.id : undefined;
    if (old !== undefined && old !== priorTab) {
      activeBlock = undefined;
      await lease(old, null, false);
    }
    let payload=info?{domain:info.domain,category:info.category,...(isPrivate&&{private:true})}:{};
    if (info?.videoId) payload.youtube = {videoId:info.videoId};
    const [canBlock, wantsFavicon] = await Promise.all([
      canBlockSite(tab, info),
      !!faviconReady(info) && chrome.permissions.contains(FAVICON_PERMISSION).catch(() => false),
    ]);
    // Missing canBlock is intentionally false for older peers, invalid tabs,
    // and tabs whose permissions or navigation changed while being checked.
    if (canBlock && tabEpoch === epoch) payload.canBlock = true;
    if (wantsFavicon && tabEpoch === epoch) payload.wantFavicon = true;
    if(isPrivate){
      const current=await focusedTab(true);
      if(pending||tabEpoch!==epoch||!sameActiveTab(tab,current))payload={};
    }
    let verdict;
    try {
      const response = await send('tab', credentials, payload);
      if (response.ok) verdict = await response.json();
      if (payload.youtube && typeof verdict?.metadataKey === 'string' &&
        (lastMetadataAttempt?.tabId !== tab.id || lastMetadataAttempt?.videoId !== info.videoId ||
          Date.now() - lastMetadataAttempt.at >= 8000)) {
        const current = await focusedTab(isPrivate);
        if (!pending && tabEpoch===epoch&&sameActiveTab(tab,current)&&sameTarget(info,classify(current,isPrivate))) {
          lastMetadataAttempt = {tabId:tab.id, videoId:info.videoId, at:Date.now()};
          const source = await chrome.scripting?.executeScript({target:{tabId:tab.id}, func:readYoutubeMetadata, args:[info.videoId]}).catch(() => undefined);
          const metadata = source?.[0]?.result;
          const active = await focusedTab(isPrivate);
          if (metadata?.title && !pending && tabEpoch===epoch&&sameActiveTab(tab,active)&&sameTarget(info,classify(active,isPrivate))) {
            const classified = await send('tab', credentials, {...payload, youtube:{videoId:info.videoId,
              metadataKey:verdict.metadataKey, title:metadata.title, ...(metadata.channel && {channel:metadata.channel})}});
            if (classified.ok) verdict = await classified.json();
          }
        }
      }
    } catch { /* Local support is unavailable: fail open. */ }
    if (!info) return;
    const now=await focusedTab(isPrivate);
    if(now?.id!==tab.id||!sameTarget(info,classify(now,isPrivate))||pending)return;
    if (wantsFavicon && verdict?.block === false && tabEpoch === epoch) {
      void submitFavicon(tab, info, credentials, verdict.faviconKey, epoch);
    }
    const key = typeof verdict?.overrideKey === 'string' ? verdict.overrideKey : undefined;
    const shouldBlock = payload.canBlock === true && verdict?.block === true
      && tabEpoch === epoch && sameActiveTab(tab, now);
    activeBlock = shouldBlock && key ? { tabId:tab.id, windowId:tab.windowId, url:tab.url, info, key } : undefined;
    if (shouldBlock || old === tab.id) {
      const applied = await lease(tab.id, info, shouldBlock, key, verdict?.canCorrect === true, verdict?.dailyLimit === true);
      if (shouldBlock && !applied) {
        activeBlock = undefined;
        if (tabEpoch === epoch) {
          rememberFailedSiteLease(tab);
          // Report the lack of a working overlay promptly so desktop reminders can take over.
          pending = true;
        }
      }
    }
  } catch { /* Any existing restraint expires without a new lease. */ }
  finally {
    running = false;
    if (pending) { pending = false; void pulse(); }
  }
}

async function onAction(message, sender) {
  const block = activeBlock;
  const isPrivate=block?.info.private===true;
  if(!block||sender.tab?.id!==block.tabId||(sender.tab.incognito===true)!==isPrivate||sender.frameId!==0||message.key!==block.key)return false;
  if(isPrivate){
    const credentials=await connection(true);
    if(!credentials?.privateMonitoring||!credentials.tabsGranted)return false;
  }
  const now=await focusedTab(isPrivate);
  if(now?.id!==block.tabId||!sameTarget(block.info,classify(now,isPrivate)))return false;
  if (message.type === 'minima-back') {
    // Close only the tab that issued this action while it still shows the blocked page.
    if (activeBlock !== block || now.windowId !== block.windowId || now.url !== block.url || sender.url !== block.url) return false;
    await chrome.tabs.remove(block.tabId);
    if (activeBlock === block) activeBlock = undefined;
    return true;
  }
  if (message.type !== 'minima-correct') return false;
  const credentials=await connection(isPrivate);
  if(!credentials?.enabled||!credentials.tabsGranted||!credentials.monitoring||(isPrivate&&!credentials.privateMonitoring))return false;
  const response=await send('correct',credentials,{key:block.key,...(isPrivate&&{private:true})});
  if (response.ok) { activeBlock = undefined; void pulse(); }
  return response.ok;
}

chrome.tabs.onActivated.addListener(() => { tabEpoch++; void pulse(); });
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (change.url || change.status === 'loading') {
    failedSiteLeases.delete(id);
    if (tab.active) tabEpoch++;
  }
  if (tab.active && (change.url || change.title || change.status === 'complete')) void pulse();
});
chrome.windows.onFocusChanged.addListener(() => { tabEpoch++; void pulse(); });
chrome.permissions.onAdded.addListener(change => {
  lastConnection=undefined;
  if (change.origins?.length || change.permissions?.includes('scripting')) { tabEpoch++; failedSiteLeases.clear(); }
  if (change.permissions?.includes('favicon')) { tabEpoch++; faviconAttempts.clear(); faviconDefault = undefined; }
  void pulse();
});
chrome.permissions.onRemoved.addListener(change => {
  lastConnection=undefined;
  tabEpoch++;
  if (change.origins?.length || change.permissions?.includes('scripting')) failedSiteLeases.clear();
  if (change.permissions?.includes('favicon')) { faviconAttempts.clear(); faviconDefault = undefined; }
  void pulse();
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if(sender.id!==chrome.runtime.id)return;
  if(sender.tab?.incognito&&!['minima-back','minima-correct'].includes(message?.type))return;
  if (message === 'refresh') { lastConnection=undefined; void pulse(); return; }
  if(revocationLocked&&message?.type!=='minima-focus-status')return;
  if(message?.type==='minima-tab-access-status'||message?.type==='minima-tab-access-finished'){
    const {id}=message,tab=sender.tab;
    const request=typeof id==='string'&&siteApprovalId.test(id)?handledPrivateSettings.get(id):undefined;
    if(!request?.tabAccess||request.session!==minimaNative.session||Date.now()>=request.expires||
      !lastConnection?.enabled||!tab||tab.incognito||!Number.isInteger(tab.id)||
      (request.tabId!==undefined&&request.tabId!==tab.id)||sender.url!==chrome.runtime.getURL('tab-access.html')+'?request='+id)return;
    request.tabId=tab.id;
    if(message.type==='minima-tab-access-finished'){
      request.expires=0;lastConnection=undefined;void pulse();reply({ok:true});
      void chrome.tabs.remove(tab.id).catch(()=>{});return;
    }
    reply({ok:true});return;
  }
  if(message?.type==='minima-focus-status'&&sender.url===chrome.runtime.getURL('popup.html')){
    void connection().then(state=>reply({connected:!!state,enabled:state?.enabled===true})).catch(()=>reply({connected:false,enabled:false}));
    return true;
  }
  if(message?.type==='minima-focus-review'){
    const {action,id,granted}=message;
    if(typeof id!=='string'||!siteApprovalId.test(id)||!['read','present','complete','cancel'].includes(action)||sender.tab?.incognito===true
      ||sender.url!==chrome.runtime.getURL('site-review.html')+'?siteApproval='+id
      ||(action==='complete'&&(!Array.isArray(granted)||granted.length>400||JSON.stringify(granted).length>12000||!granted.every(host=>typeof host==='string'&&host.length<=253))))return;
    const tabId=sender.tab?.id;
    if(action==='read'&&Number.isInteger(tabId))siteApprovalTabs.set(tabId,id);
    void connection(true).then(async state=>{
      if(!state?.enabled||!state.tabsGranted)return reply({ok:false});
      const result=await send('site-permissions',state,{action,id,...(action==='complete'&&{granted})});
      if(result.ok&&(action==='complete'||action==='cancel')&&siteApprovalTabs.get(tabId)===id)siteApprovalTabs.delete(tabId);
      reply({ok:result.ok,body:await result.json()});
    }).catch(()=>reply({ok:false}));
    return true;
  }
  if (message?.type === 'minima-focus-approval') {
    const tab=sender.tab;
    if (!tab || !Number.isInteger(tab.id) || !Number.isInteger(tab.windowId) ||
      typeof message.id!=='string' || !siteApprovalId.test(message.id) ||
      sender.url!==chrome.runtime.getURL('site-review.html')+'?siteApproval='+message.id) return;
    void chrome.tabs.update(tab.id,{active:true}).then(()=>chrome.windows.update(tab.windowId,{focused:true})).catch(()=>{});
    return;
  }
  if (message?.type !== 'minima-back' && message?.type !== 'minima-correct') return;
  void onAction(message, sender).then(ok => reply({ok})).catch(() => reply({ok:false}));
  return true;
});
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'minima-focus-watchdog') void pulse(); });
chrome.alarms.create('minima-focus-watchdog', {periodInMinutes:0.5}).catch(() => {});
setInterval(() => void pulse(), INTERVAL_MS);
void pulse();
// Erase legacy credentials after updating an already installed copy.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  .then(()=>chrome.storage.local.remove(['secret','browser'])).catch(() => {});
