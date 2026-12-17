import { createHash,randomBytes } from 'node:crypto';
import { readFileSync,writeFileSync } from 'node:fs';
import { join,win32 } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { app,clipboard,ipcMain,Notification,powerMonitor } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { activityDisplayTarget,activityResource,activitySettingsSchema,smartActivitySite } from '../core/pilot-activity';
import type { ActivityObservation,ActivityPolicyDecision,ActivitySettings } from '../core/pilot-activity';
import type { ActivitySnapshot } from '../core/pilot-activity-bridge';
import { createPilotActivityStore } from './pilot-activity-store';
import { createNativeActivityMonitor,getForegroundActivityTarget } from './pilot-activity-native';
import type { NativeActivityEvent } from './pilot-activity-native';
import { FOCUS_BROWSER_PORT,startFocusBrowser } from './focus-browser';
import type { BrowserVisit } from './focus-browser';
import { restrictForegroundActivity } from './activity-restrictions';

export function installPilotActivity(enabled:boolean,authorize:(e:IpcMainInvokeEvent)=>void,owner:()=>string,boardVisible:()=>boolean,showIndicator:(active:boolean)=>void=()=>{}){
  let ownerKey:string|undefined;
  let db:DatabaseSync|undefined;
  let store:ReturnType<typeof createPilotActivityStore>|undefined;
  let timer:ReturnType<typeof setInterval>|undefined;
  let browser:Awaited<ReturnType<typeof startFocusBrowser>>|undefined;
  let browserStarting=false, revision=0, paused=false, quitting=false;
  let notice:string|undefined;
  let lastNative:NativeActivityEvent|undefined;
  let pairing:{secret:string;extensionIds:string[]}|undefined;
  let smartVideo:ActivityObservation|undefined;
  let intervention:{event:ActivityObservation;view:NonNullable<ActivitySnapshot['intervention']>}|undefined;
  let lastBlock:{key:string|undefined;at:number}|undefined;
  const loopbackPath=()=>join(app.getPath('userData'),'focus-browser-'+ownerKey+'.json');
  const unknown=(at=Date.now()):ActivityObservation=>({at,kind:'unknown'});
  const fresh=(at:number)=>Date.now()-at<45_000;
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
      const value=JSON.parse(readFileSync(loopbackPath(),'utf8')) as {secret?:unknown;extensionIds?:unknown};
      if(typeof value.secret==='string'&&/^[A-Za-z0-9_-]{32,80}$/.test(value.secret)&&Array.isArray(value.extensionIds)&&value.extensionIds.length<=2&&value.extensionIds.every(x=>typeof x==='string'&&/^[a-p]{32}$/.test(x)))pairing={secret:value.secret,extensionIds:value.extensionIds};
    }catch{/* Not paired. */}
    return store;
  }
  function savePairing(){if(pairing)writeFileSync(loopbackPath(),JSON.stringify(pairing),{mode:0o600});}
  function foregroundBrowser(){
    const executable=lastNative?.executable;
    return monitor.running()&&!lastNative?.idle&&(executable==='chrome.exe'||executable==='msedge.exe')?executable:undefined;
  }
  function closeBrowser(){
    if(browser||browserStarting)revision++;
    browser?.close();browser=undefined;smartVideo=undefined;
  }
  function show(event:ActivityObservation,action:'remind'|'block'){
    if(event.kind!=='app'&&event.kind!=='site')return;
    const target=activityDisplayTarget(event); if(!target)return;
    intervention={event,view:{target,kind:event.kind,action,at:event.at}};
    if(!boardVisible()&&Notification.isSupported()&&(action==='remind'||event.kind==='app'))new Notification({
      title:'Minima focus',body:action==='block'?'A restricted app was minimized. Open Minima for temporary access.':
        'You marked this activity as distracting. Ready to get back to studying?',silent:true,
    }).show();
  }
  function handle(event:ActivityObservation,verdict:ActivityPolicyDecision){
    if(!store||paused||!monitor.running())return;
    if(verdict.action==='remind'){show(event,'remind');return;}
    if(verdict.action!=='block')return;
    const key=activityResource(event,verdict.ruleId);
    if(lastBlock&&lastBlock.key===key&&event.at-lastBlock.at<2500)return;
    lastBlock={key,at:event.at};
    if(event.kind==='site'){show(event,'block');return;}
    if(event.kind!=='app'||!verdict.ruleId)return;
    const target=getForegroundActivityTarget();
    const rule=store.getSettings().rules.find(value=>value.id===verdict.ruleId);
    if(!target||!rule||win32.basename(target.exePath).toLowerCase()!==event.target)return;
    const result=restrictForegroundActivity(target,rule.target,()=>{
      if(!store||paused||!monitor.running())return false;
      const check=store.check({...event,at:Date.now()});
      return check.action==='block'&&check.ruleId===rule.id;
    });
    if(result==='requested')show(event,'block');
  }
  function nativeActivity(event:NativeActivityEvent){
    if(!store||paused)return;
    const changed=lastNative?.executable!==event.executable||lastNative?.idle!==event.idle;
    lastNative=event;
    if(!changed&&foregroundBrowser())return;
    const browserExe=event.executable==='chrome.exe'||event.executable==='msedge.exe';
    if((browserExe&&smartVideo?.app!==event.executable)||event.idle)smartVideo=undefined;
    const observation:ActivityObservation=event.idle?{at:event.timestamp,kind:'idle'}:
      event.executable&&!browserExe?{at:event.timestamp,kind:'app',target:event.executable}:unknown(event.timestamp);
    handle(observation,store.observe(observation));
  }
  const monitor=createNativeActivityMonitor({onActivity:nativeActivity,onError:reason=>{notice=reason;}});
  function eventFromVisit(visit:BrowserVisit):ActivityObservation {
    return {at:Date.now(),kind:'site',app:visit.browser==='chrome'?'chrome.exe':'msedge.exe',target:visit.target,resourceKey:visit.resourceKey,
      ...(visit.classification&&{classification:visit.classification})};
  }
  const currentBrowser=(visit:BrowserVisit)=>foregroundBrowser()===(visit.browser==='chrome'?'chrome.exe':'msedge.exe');
  async function syncBrowser(){
    const cfg=store?.getSettings();
    if(!pairing||!pairing.extensionIds.length||!cfg?.permissions.browser||!monitor.running()||paused){closeBrowser();return;}
    if(browserStarting||browser)return;
    browserStarting=true;
    const stamp=revision;
    try{
      const opened=await startFocusBrowser({secret:pairing.secret,extensionIds:pairing.extensionIds,getForegroundBrowser:foregroundBrowser,
        correction:key=>store?.correction(key),
        wantsYoutubeMetadata(visit){
          if(!store||paused||!monitor.running()||!currentBrowser(visit)||!smartActivitySite(visit.target))return false;
          const decision=store.check(eventFromVisit(visit));
          return decision.record&&store.getSettings().rules.some(rule=>rule.id===decision.ruleId&&rule.mode==='smart');
        },
        onVisit(visit){
          if(!store||paused||!monitor.running())return;
          if(!visit){if(foregroundBrowser()){smartVideo=undefined;store.observe(unknown());}return;}
          if(!currentBrowser(visit))return;
          const e=eventFromVisit(visit), verdict=store.observe(e);
          smartVideo=verdict.record&&smartActivitySite(e.target)&&/^youtube:[A-Za-z0-9_-]{11}$/.test(e.resourceKey??'')&&
            store.getSettings().rules.some(rule=>rule.id===verdict.ruleId&&rule.mode==='smart')?e:undefined;
          handle(e,verdict);
        },
        shouldBlock:visit=>!!store&&!paused&&monitor.running()&&currentBrowser(visit)&&store.check(eventFromVisit(visit)).action==='block',
        onCorrect(visit){
          if(!store||paused||!monitor.running()||!currentBrowser(visit))return false;
          const current=eventFromVisit(visit);
          const eligible=store.check(current);
          if(eligible.action!=='block'||!store.getSettings().rules.some(rule=>rule.id===eligible.ruleId&&rule.mode==='smart'))return false;
          const corrected=store.correct(current,'productive');
          if(corrected){smartVideo={...current,classification:'productive'};if(intervention?.event.resourceKey===visit.resourceKey)intervention=undefined;}
          return corrected;
        },
        onAllow(visit,minutes){
          if(!store||paused||!monitor.running()||!currentBrowser(visit))return false;
          const allowed=store.allow(eventFromVisit(visit),minutes);
          if(allowed&&intervention?.event.resourceKey===visit.resourceKey)intervention=undefined;
          return allowed;
        },
      });
      if(stamp===revision&&!quitting&&monitor.running()&&!paused)browser=opened;else opened.close();
    }catch{notice='Browser pairing could not start. Check whether the local pairing port is already in use.';}
    finally{browserStarting=false;}
  }
  function sync(){
    if(!store||quitting)return;
    const wasRunning=monitor.running();
    if(!paused&&store.status().monitoring&&process.platform==='win32'){
      if(!monitor.running())monitor.start();
      void syncBrowser();
    }else{
      if(monitor.running()){store.observe(unknown());monitor.stop();}
      lastNative=undefined;closeBrowser();
    }
    if(wasRunning!==monitor.running())showIndicator(monitor.running());
    if(timer&&!store.status().monitoring){clearInterval(timer);timer=undefined;}
  }
  function shutdown(permanent:boolean){
    if(permanent)quitting=true;
    if(timer){clearInterval(timer);timer=undefined;}
    monitor.stop();showIndicator(false);closeBrowser();lastNative=undefined;intervention=undefined;lastBlock=undefined;
    if(store){store.observe(unknown());store.flush();}
    db?.close();db=undefined;store=undefined;pairing=undefined;
  }
  function start(){
    if(!getStore())return;
    sync();
    if(!timer&&store?.status().monitoring){
      timer=setInterval(()=>{
        sync();
        if(monitor.running()&&store){const next=store.reassess();if(next)handle(next.event,next.verdict);store.flush();}
      },process.platform==='win32'?1000:5000);
      timer.unref();
    }
  }
  function snapshot():ActivitySnapshot|undefined{
    if(!getStore()||!store)return;
    return {settings:store.getSettings(),status:store.status(),analytics:store.analytics(),sensorOn:monitor.running(),
      ...(pairing&&store.getSettings().permissions.browser?{browserPairing:{port:FOCUS_BROWSER_PORT,extensionIds:[...pairing.extensionIds]}}:{}),
      ...(intervention?{intervention:intervention.view}:{}),
      ...(smartVideo&&fresh(smartVideo.at)?{smartYoutube:{classification:smartVideo.classification??'uncertain'}}:{}),
      ...(intervention?.view.action==='remind'?{advice:'This activity is marked distracting. Ready to get back to studying?'}:{}),
      ...(notice?{notice}:{}),
    };
  }
  function update(value:ActivitySettings){
    const current=getStore();if(!current)throw Error('Activity unavailable');
    current.setSettings(value);intervention=undefined;lastBlock=undefined;smartVideo=undefined;
    if(value.permissions.browser&&!pairing){pairing={secret:randomBytes(32).toString('base64url'),extensionIds:[]};savePairing();}
    if(!value.permissions.browser)closeBrowser();
    // A change always starts a fresh native observation instead of reusing information from before consent.
    if(monitor.running()){monitor.stop();lastNative=undefined;showIndicator(false);}
    start();
  }
  function disableBlocking(){const current=getStore()?.getSettings();if(current)update({...current,blocking:false});}
  ipcMain.handle('ask-dot:activity',e=>{authorize(e);return enabled?snapshot():undefined;});
  ipcMain.handle('ask-dot:activity-save',(e,value:unknown)=>{
    authorize(e);
    const settings=activitySettingsSchema.parse(value);
    if(settings.rules.some(rule=>rule.mode==='smart'&&(rule.kind!=='site'||!smartActivitySite(rule.target))))throw Error('Smart monitoring only supports YouTube');
    update(settings);return snapshot();
  });
  ipcMain.handle('ask-dot:activity-pair',(e,value:unknown)=>{
    authorize(e);
    if(!getStore()?.getSettings().permissions.browser||!pairing||typeof value!=='string'||value.length>70)throw Error('Browser permission required');
    const ids=[...new Set(value.trim().split(/[\s,]+/).filter(Boolean))];
    if(ids.length>2||ids.some(id=>!/^[a-p]{32}$/.test(id)))throw Error('Invalid browser extension ID');
    pairing={secret:ids.length?pairing.secret:randomBytes(32).toString('base64url'),extensionIds:ids};
    closeBrowser();savePairing();start();return snapshot();
  });
  ipcMain.handle('ask-dot:activity-copy-pairing',e=>{
    authorize(e);
    if(!boardVisible()||!getStore()?.getSettings().permissions.browser||!pairing?.extensionIds.length)throw Error('No active pairing code to copy.');
    clipboard.writeText('MINIMA-FOCUS-V1:'+pairing.secret);
  });
  ipcMain.handle('ask-dot:activity-action',(e,value:unknown)=>{
    authorize(e);
    const current=getStore();if(!current)throw Error('Activity unavailable');
    if(value==='clear'){
      current.clear();db?.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      intervention=undefined;smartVideo=undefined;lastBlock=undefined;
    }else if(value==='revoke'){
      update({...current.getSettings(),enabled:false,reminders:false,blocking:false,permissions:{applications:false,browser:false,sharing:'never'}});
    }else if(value==='resume'){
      intervention=undefined;
    }else if(value&&typeof value==='object'&&'kind' in value&&value.kind==='override'&&'minutes' in value&&typeof value.minutes==='number'){
      const block=intervention;
      if(!block||block.view.action!=='block'||!current.allow(block.event,value.minutes))throw Error('No current blocked resource can be allowed');
      intervention=undefined;
    }else if(value&&typeof value==='object'&&'kind' in value&&value.kind==='correct'&&'classification' in value&&
      (value.classification==='productive'||value.classification==='distracting')){
      if(!smartVideo||!fresh(smartVideo.at)||!current.correct(smartVideo,value.classification))throw Error('No active YouTube video to correct');
      smartVideo={...smartVideo,classification:value.classification};
      if(intervention?.event.resourceKey===smartVideo.resourceKey)intervention=undefined;
    }else{throw Error('Invalid Activity command');}
    return snapshot();
  });
  app.whenReady().then(()=>{
    if(!enabled)return;
    const pause=()=>{paused=true;store?.clearOverrides();intervention=undefined;sync();};
    const resume=()=>{paused=false;sync();};
    powerMonitor.on('suspend',pause);powerMonitor.on('resume',resume);
    powerMonitor.on('lock-screen',pause);powerMonitor.on('unlock-screen',resume);
  }).catch(()=>{});
  app.once('before-quit',()=>{try{shutdown(true);}catch{/* Quit stays available. */}});
  function restoreSettings(next:ActivitySettings|null){
    if(!next)return ()=>{};
    const rows=getStore();if(!rows)throw Error('Activity settings unavailable.');
    const before=rows.getSettings();
    rows.replaceSettingsWithoutPruning({...next,enabled:false,reminders:false,blocking:false,permissions:before.permissions});
    return ()=>rows.replaceSettingsWithoutPruning(before);
  }
  return {start,disableBlocking,backupSettings:()=>getStore()?.getSettings()??null,restoreSettings,sensorOn:monitor.running,
    shareAllowed:(explicit=false)=>{const mode=getStore()?.getSettings().permissions.sharing;return mode==='always'||mode==='ask'&&explicit;},
    summary:(period:'today'|'week',explicit=false)=>{const mode=getStore()?.getSettings().permissions.sharing;
      return mode==='always'||mode==='ask'&&explicit?store?.summary(period):undefined;},
  };
}
