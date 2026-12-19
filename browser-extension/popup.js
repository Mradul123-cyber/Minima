const el=id=>document.getElementById(id);
const report=message=>{el('status').textContent=message;};
const tabsPermission={permissions:['tabs']};
const iconPermission={permissions:['favicon']};
let normalWindow=false;
let faviconEnabled=false;
let desktopEnabled=false;

async function updatePopup(){
  if(!normalWindow)return;
  const [tabs,icons,status]=await Promise.all([
    chrome.permissions.contains(tabsPermission),chrome.permissions.contains(iconPermission),
    chrome.runtime.sendMessage({type:'minima-focus-status'}).catch(()=>undefined),
  ]);
  faviconEnabled=icons;desktopEnabled=status?.connected===true&&status.enabled===true;
  el('enable-tabs').hidden=!desktopEnabled||tabs;
  el('favicon').hidden=!desktopEnabled||!tabs&&!icons;
  el('favicon').textContent=icons?'Disable website icons':'Enable website icons';
  el('connection-status').textContent=status?.connected
    ? !status.enabled?'Website activity is off in Minima.':tabs?'Connected to Minima.':'Allow tab access to start.'
    : 'Waiting for Minima Desktop.';
}

el('enable-tabs').onclick=async event=>{
  if(!event.isTrusted||!normalWindow||!desktopEnabled)return;
  // Optional permissions must be requested directly from the user's click.
  try{
    const granted=await chrome.permissions.request(tabsPermission);
    report(granted?'Tab access granted.':'Tab access was not granted.');
    if(granted)void chrome.runtime.sendMessage('refresh').catch(()=>{});
    await updatePopup();
  }catch{report('Tab access is unavailable in this browser.');}
};
el('favicon').onclick=async event=>{
  if(!event.isTrusted||!normalWindow||!desktopEnabled)return;
  try{
    const changed=await(faviconEnabled?chrome.permissions.remove(iconPermission):chrome.permissions.request(iconPermission));
    if(!changed){report('Website icon access was not changed.');return;}
    await updatePopup();
    void chrome.runtime.sendMessage('refresh').catch(()=>{});
    report(faviconEnabled?'Website icons enabled.':'Website icons disabled.');
  }catch{report('Website icons are unavailable in this browser.');}
};
chrome.permissions.onAdded.addListener(()=>void updatePopup().catch(()=>{}));
chrome.permissions.onRemoved.addListener(()=>void updatePopup().catch(()=>{}));
void chrome.windows.getCurrent().then(win=>{
  if(!win||win.incognito){
    el('connection-status').textContent='Open this popup in a regular window to manage access.';
    return;
  }
  normalWindow=true;
  void updatePopup().catch(()=>{});
  setInterval(()=>void updatePopup().catch(()=>{}),2500);
}).catch(()=>{el('connection-status').textContent='Could not check browser access.';});
