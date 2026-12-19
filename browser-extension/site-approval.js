// Only the extension-owned site review can show the review or invoke Chrome's prompt.
async function showSiteApproval() {
  const params = new URL(location.href).searchParams;
  const id = params.get('siteApproval');
  const el = name=>document.getElementById(name);
  const list = el('site-approval-list');
  const status = el('site-approval-status'), allow = el('site-approval-allow'), cancel = el('site-approval-cancel');
  status.textContent = 'Checking the request from Minima…';
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) {
    status.textContent = 'Invalid request. Start a new site access request in Minima.';
    return;
  }

  let accessRemoved = false;
  chrome.permissions.onRemoved.addListener(change=>{
    if(!change.permissions?.includes('tabs'))return;
    accessRemoved = true;
    allow.disabled = true;
    cancel.disabled = true;
    status.textContent = 'Tab access was removed. Start a new request in Minima.';
  });
  async function sendReview(action, granted) {
    if(accessRemoved)throw Error('Tab access was removed');
    const response = await chrome.runtime.sendMessage({type:'minima-focus-review', action, id,
      ...(granted !== undefined && {granted})});
    if(!response?.ok)throw Error('Request is no longer active');
    return action === 'read' ? response.body : undefined;
  }

  const validHost = host => {
    if (typeof host !== 'string' || host.length > 253
      || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)) return false;
    try { return new URL('https://'+host).hostname === host; } catch { return false; }
  };
  const scope = hosts=>({permissions:['scripting'],origins:hosts.flatMap(host=>['https://'+host+'/*','http://'+host+'/*'])});
  let hosts;
  try {
    const result = await sendReview('read');
    const request = result?.request;
    if (request?.id !== id || !Array.isArray(request.sites) || !request.sites.length || request.sites.length > 400 || JSON.stringify(request.sites).length > 12000
      || !request.sites.every(validHost)) throw Error('Invalid site access request');
    hosts = [...new Set(request.sites)];
  } catch {
    status.textContent = 'Minima could not open this request. Return to Minima and start a new review.';
    void sendReview('cancel').catch(()=>{});
    return;
  }
  list.replaceChildren(...hosts.map(host=>{
    const item=document.createElement('li');
    item.textContent=host;
    return item;
  }));
  async function grantedSites() {
    return (await Promise.all(hosts.map(async host=>
      await chrome.permissions.contains(scope([host])).catch(()=>false)?host:undefined
    ))).filter(Boolean);
  }

  let busy = false;
  let pendingResult;
  async function finish(granted, outcome) {
    busy = true;
    allow.disabled = true;
    cancel.disabled = true;
    pendingResult = {granted,outcome};
    try {
      if(outcome==='cancelled')await sendReview('cancel');
    else await sendReview('complete',granted);
      pendingResult = undefined;
      if (outcome==='cancelled') status.textContent = 'Cancelled. No site access was changed.';
      else if (granted.length === hosts.length) status.textContent = 'Site access approved. You can return to Minima.';
      else if (granted.length) status.textContent = 'Approved '+granted.length+' of '+hosts.length+' sites. You can return to Minima.';
      else status.textContent = 'No site access was granted.';
      void chrome.runtime.sendMessage('refresh').catch(()=>{});
    } catch {
        if(accessRemoved)return;
      status.textContent = 'Minima did not receive this result. Retry here, or cancel the review in Minima and start again.';
      allow.textContent = 'Retry sending result';
      allow.disabled = false;
    } finally { busy = false; }
  }

  const already = await grantedSites();
  const missing=hosts.filter(host=>!already.includes(host));
  allow.onclick = event => {
    if (!event.isTrusted || busy || accessRemoved) return;
    if (pendingResult) { void finish(pendingResult.granted,pendingResult.outcome); return; }
    busy = true;
    allow.disabled = true;
    cancel.disabled = true;
    status.textContent = 'Waiting for browser approval…';
    // Call directly in this click handler, before any async lookup. Chromium
    // requires a fresh user gesture for optional permissions.
    let prompt;
    try { prompt=chrome.permissions.request(scope(missing)); }
    catch { prompt=Promise.resolve(false); }
    void Promise.resolve(prompt).catch(()=>false).then(grantedSites).then(granted=>finish(granted,'reviewed'));
  };
  cancel.onclick = event => {
    if (event.isTrusted && !busy && !accessRemoved) void finish([],'cancelled');
  };

  if(accessRemoved)return;
  if (already.length === hosts.length) { await finish(already,'reviewed'); return; }
  status.textContent = '';
  // Tell Minima to give up the foreground, then activate this exact review tab.
  void sendReview('present').then(()=>chrome.runtime.sendMessage({type:'minima-focus-approval',id})).catch(()=>{});
  allow.disabled = false;
  cancel.disabled = false;
}
void showSiteApproval().catch(()=>{
  document.getElementById('site-approval-status').textContent='Could not load this request. Start a new request in Minima.';
});
