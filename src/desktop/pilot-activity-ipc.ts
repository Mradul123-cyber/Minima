import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { app, ipcMain, Notification, powerMonitor } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { activitySettingsSchema, decideActivity } from '../core/pilot-activity';
import type { ActivityObservation } from '../core/pilot-activity';
import type { ActivityAction, ActivitySnapshot } from '../core/pilot-activity-bridge';
import { createPilotActivityStore } from './pilot-activity-store';
import { createNativeActivityMonitor, getForegroundActivityTarget } from './pilot-activity-native';
import type { NativeActivityEvent } from './pilot-activity-native';
import { FOCUS_BROWSER_PORT, startFocusBrowser } from './focus-browser';
import type { BrowserVisit } from './focus-browser';
import { restrictForegroundActivity } from './activity-restrictions';

export function installPilotActivity(enabled: boolean, authorize: (e:IpcMainInvokeEvent)=>void, owner:()=>string, boardVisible:()=>boolean, showIndicator:(active:boolean)=>void=()=>{}){
  let ownerKey:string|undefined;
  let db:DatabaseSync|undefined;
  let store:ReturnType<typeof createPilotActivityStore>|undefined;
  let timer:ReturnType<typeof setInterval>|undefined;
  let browser:Awaited<ReturnType<typeof startFocusBrowser>>|undefined;
  let browserStarting=false;
  let revision=0;
  let notice:string|undefined;
  let advice:string|undefined;
  let noteAt=0;
  let minimizedAt=0;
  let attemptedApp:string|undefined;
  let previousBreak:number|null=null;
  let previousFocusId:string|undefined;
  let paused=false;
  let quitting=false;
  let lastNative:NativeActivityEvent|undefined;
  let pairing:{secret:string;extensionIds:string[]}|undefined;
  const loopbackPath=()=>join(app.getPath('userData'),'focus-browser-'+ownerKey+'.json');
  const unknown=(at=Date.now()):ActivityObservation=>({at,kind:'unknown'});
  function getStore(){
    if(!enabled||quitting)return;
    const key=createHash('sha256').update(owner()).digest('hex').slice(0,24);
    if(store&&key===ownerKey)return store;
    if(store)shutdown(false);
    ownerKey=key;
    db=new DatabaseSync(join(app.getPath('userData'),'activity-'+key+'.sqlite'));
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=750; PRAGMA secure_delete=ON;');
    store=createPilotActivityStore(db);
    try{
      const raw=JSON.parse(readFileSync(loopbackPath(),'utf8')) as {secret?:unknown;extensionIds?:unknown};
      if(typeof raw.secret==='string'&&/^[A-Za-z0-9_-]{32,80}$/.test(raw.secret)&&Array.isArray(raw.extensionIds)&&raw.extensionIds.length<=2&&raw.extensionIds.every(x=>typeof x==='string'&&/^[a-p]{32}$/.test(x)))pairing={secret:raw.secret,extensionIds:raw.extensionIds};
    }catch{/* Not paired yet. */}
    return store;
  }
  function savePairing(){
    if(pairing)writeFileSync(loopbackPath(),JSON.stringify(pairing),{mode:0o600});
  }
  function foregroundBrowser(){
    if(!monitor.running()||lastNative?.idle)return;
    const exe=lastNative?.executable;
    if(exe==='chrome.exe'||exe==='msedge.exe')return exe;
  }
  function siteEvent(visit:BrowserVisit):ActivityObservation{
    return {at:Date.now(),kind:'site',app:visit.browser==='chrome'?'chrome.exe':'msedge.exe',target:visit.target};
  }
  function closeBrowser(){
    if(browser||browserStarting)revision++;
    browser?.close();browser=undefined;
  }
  function reminder(message:string,now:number){
    if(!store)return;
    const settings=store.getSettings();
    if(!settings.permissions.reminders||now-noteAt<settings.reminderCooldownMinutes*60_000)return;
    noteAt=now;advice=message;
    if(!boardVisible()&&Notification.isSupported())new Notification({title:'Minima focus',body:message,silent:true}).show();
  }
  function nativeActivity(ev:NativeActivityEvent){
    if(!store||paused)return;
    if(lastNative?.executable!==ev.executable)attemptedApp=undefined;
    lastNative=ev;
    const activeBrowser=foregroundBrowser();
    const browserExe=ev.executable==='chrome.exe'||ev.executable==='msedge.exe';
    const e:ActivityObservation=ev.idle?{at:ev.timestamp,kind:'idle'}
      : ev.executable&&!browserExe?{at:ev.timestamp,kind:'app',target:ev.executable}:unknown(ev.timestamp);
    const verdict=store.observe(e);
    if(browserExe||activeBrowser||!ev.executable||ev.idle)return;
    if(verdict.action==='remind')reminder('That app is marked distracting. Return to your study task when you’re ready.',ev.timestamp);
    if(verdict.action==='block'&&attemptedApp!==ev.executable&&ev.timestamp-minimizedAt>=2500){
      const expected=getForegroundActivityTarget();
      if(expected&&win32.basename(expected.exePath).toLowerCase()===ev.executable){
        attemptedApp=ev.executable;minimizedAt=ev.timestamp;
        const selected=store.getSettings().rules.find(r=>r.id===verdict.ruleId&&r.restriction==='restrict');
        if(selected&&restrictForegroundActivity(expected,selected.target,()=>{
          if(!store||paused||!monitor.running())return false;
          const at=Date.now(), current=decideActivity(store.getSettings(),{...e,at},store.status(at));
          return current.action==='block'&&current.ruleId===selected.id;
        })==='requested'){
          reminder('Minima minimized an app you restricted for this focus session.',ev.timestamp);
        }
      }
    }
  }
  const monitor=createNativeActivityMonitor({onActivity:nativeActivity,onError:reason=>{notice=reason;}});
  async function syncBrowser(){
    const cfg=store?.getSettings();
    if(!pairing||!pairing.extensionIds.length||!cfg?.permissions.browser||!monitor.running()||paused){closeBrowser();return;}
    if(browserStarting||browser)return;
    browserStarting=true;
    const stamp=revision;
    try{
      const started=await startFocusBrowser({
        secret:pairing.secret,extensionIds:pairing.extensionIds,getForegroundBrowser:foregroundBrowser,
        onVisit:visit=>{
          if(!store||paused||!monitor.running())return;
          if(visit){
            const active=foregroundBrowser();
            if((visit.browser==='chrome'&&active!=='chrome.exe')||(visit.browser==='edge'&&active!=='msedge.exe'))return;
            const event=siteEvent(visit);const verdict=store.observe(event);
            if(verdict.action==='remind')reminder('This site is marked distracting. Ready to get back to study?',event.at);
          } else if(foregroundBrowser()) store.observe(unknown());
        },
        shouldBlock:visit=>{
          if(!store||paused||!monitor.running())return false;
          const active=foregroundBrowser();
          if((visit.browser==='chrome'&&active!=='chrome.exe')||(visit.browser==='edge'&&active!=='msedge.exe'))return false;
          const now=Date.now();
          return decideActivity(store.getSettings(),siteEvent(visit),store.status(now)).action==='block';
        },
      });
      if(stamp===revision&&!quitting&&monitor.running()&&!paused)browser=started;else started.close();
    }catch{notice='Browser pairing could not start. Check whether the local pairing port is already in use.';}
    finally{browserStarting=false;}
  }
  function sync(){
    if(!store||quitting)return;
    const cfg=store.getSettings();
    const status=store.status();
    const wasRunning=monitor.running();
    if(!paused&&status.focus&&previousBreak&&!status.breakUntil)reminder('Your break is over. Return to the problem you paused.',Date.now());
    if(!paused&&previousFocusId&&!status.focus&&cfg.intervention!=='passive')reminder('Your focus session is complete. Take a short break before starting again.',Date.now());
    previousBreak=status.breakUntil;
    previousFocusId=status.focus?.id;
    if(!paused&&status.monitoring&&process.platform==='win32'){
      if(!monitor.running())monitor.start();
      void syncBrowser();
    }else{
      if(monitor.running()){store.observe(unknown());monitor.stop();lastNative=undefined;}
      closeBrowser();
    }
    if(wasRunning!==monitor.running())showIndicator(monitor.running());
    if(timer&&cfg.mode==='disabled'&&!status.focus){clearInterval(timer);timer=undefined;}
  }
  function shutdown(permanent:boolean){
    if(permanent)quitting=true;
    if(timer){clearInterval(timer);timer=undefined;}
    monitor.stop();showIndicator(false);closeBrowser();lastNative=undefined;
    if(store){
      store.observe(unknown());
      store.flush();
    }
    db?.close();db=undefined;store=undefined;pairing=undefined;
  }
  function start(){
    if(!getStore())return;
    sync();
    if(!timer&&(store?.getSettings().mode!=='disabled'||store?.status().focus)){
      timer=setInterval(()=>{
        sync();
        const current=lastNative;
        if(current?.executable&&current.executable!=='chrome.exe'&&current.executable!=='msedge.exe'&&!current.idle&&attemptedApp!==current.executable&&monitor.running()&&store?.getSettings().permissions.restrictions&&store.status().focus){
          nativeActivity({...current,timestamp:Date.now()});
        }
        store?.flush();
      },5000);
      timer.unref();
    }
  }
  function snapshot():ActivitySnapshot|undefined{
    if(!getStore()||!store)return;
    return {settings:store.getSettings(),status:store.status(),analytics:store.analytics(),sensorOn:monitor.running(),
      ...(pairing&&store.getSettings().permissions.browser?{browserPairing:{secret:pairing.secret,port:FOCUS_BROWSER_PORT,extensionIds:[...pairing.extensionIds]}}:{}),
      ...(notice?{notice}:{}),...(advice?{advice}:{})};
  }
  function stopFocus(){
    previousFocusId=undefined;previousBreak=null;
    store?.endFocus('emergency');
    sync();
  }
  const actionList:readonly ActivityAction[]=['start','stop','break','resume','override','emergency','clear'];
  ipcMain.handle('ask-dot:activity',e=>{authorize(e);return enabled?snapshot():undefined;});
  ipcMain.handle('ask-dot:activity-save',(e,input:unknown)=>{
    authorize(e);
    const dbStore=getStore();if(!dbStore)throw Error('Activity unavailable');
    const settings=activitySettingsSchema.parse(input);
    dbStore.setSettings(settings);
    if(settings.permissions.browser&&!pairing){pairing={secret:randomBytes(32).toString('base64url'),extensionIds:[]};savePairing();}
    if(!settings.permissions.reminders||settings.mode==='disabled')advice=undefined;
    if(!settings.permissions.browser)closeBrowser();
    start();return snapshot();
  });
  ipcMain.handle('ask-dot:activity-pair',(e,input:unknown)=>{
    authorize(e);
    if(!getStore()?.getSettings().permissions.browser||!pairing||typeof input!=='string'||input.length>70)throw Error('Browser permission required');
    const ids=[...new Set(input.trim().split(/[\s,]+/).filter(Boolean))];
    if(ids.length>2||ids.some(id=>!/^[a-p]{32}$/.test(id)))throw Error('Invalid browser extension ID');
    pairing={secret:ids.length?pairing.secret:randomBytes(32).toString('base64url'),extensionIds:ids};
    closeBrowser();savePairing();start();return snapshot();
  });
  ipcMain.handle('ask-dot:activity-action',(e,input:unknown)=>{
    authorize(e);
    const dbStore=getStore();
    if(!dbStore||typeof input!=='string'||!actionList.includes(input as ActivityAction))throw Error('Invalid Activity command');
    switch(input){
      case 'start': dbStore.startFocus();break;
      case 'stop': dbStore.endFocus('stopped');break;
      case 'emergency':stopFocus();break;
      case 'break':dbStore.startBreak();break;
      case 'resume':dbStore.endBreak();break;
      case 'override':dbStore.override();break;
      case 'clear':dbStore.clear();db?.exec('PRAGMA wal_checkpoint(TRUNCATE)');advice=undefined;break;
    }
    start();return snapshot();
  });
  app.whenReady().then(()=>{
    if(!enabled)return;
    const pause=()=>{paused=true;sync();};
    const resume=()=>{paused=false;sync();};
    powerMonitor.on('suspend',pause);
    powerMonitor.on('resume',resume);
    powerMonitor.on('lock-screen',pause);
    powerMonitor.on('unlock-screen',resume);
  }).catch(()=>{});
  app.once('before-quit',()=>{try{shutdown(true);}catch{/* Close must stay available. */}});
  return {start,stopFocus,status:()=>store?.status(),sensorOn:monitor.running,
    shareAllowed:()=>{const p=store?.getSettings().permissions;return p?.personalization===true&&p.shareSummary;},
    summary:(period:'today'|'week')=>getStore()?.summary(period)};
}
