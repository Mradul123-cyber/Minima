import { z } from 'zod';
import { createFocusClassificationApps } from './focus-classification-apps';
import { activityAppKey } from '../core/activity-identity';
import { activityClassification,activityAppName,conflictingActivityExclusion } from '../core/pilot-activity';
import { createFocusSiteApprovals,hostsForSiteApproval,SITE_APPROVAL_MS } from './focus-site-permissions';
import { checkedActivityFavicon } from './activity-favicon';
import { activityPng } from '../core/activity-identity';
import { windowsActivityHostLabel,windowsActivityKey } from './activity-app-key';
import { resolveWindowsRegisteredIcon } from './windows-registered-icon';
import { prefersInstalledArtwork, readInstalledActivityArtwork, readWindowsActivityIcon, standardWindowsActivityIconPath } from './activity-app-icon';
import { createHash,randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join,win32 } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { app,BrowserWindow,dialog,ipcMain,nativeImage,Notification,powerMonitor } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { activityListConflict,activityDisplayTarget,activityResource,activitySettingsSchema,activitySite,privateWebsiteAllowed,smartActivitySite,strictPreservesRules } from '../core/pilot-activity';
import type { ActivityObservation,ActivityPolicyDecision,ActivitySettings } from '../core/pilot-activity';
import type { ActivitySnapshot } from '../core/pilot-activity-bridge';
import { createStrictUnlock,strictPasswordMatches,strictPasswordVerifier,validStrictPassword } from './focus-strict-lock';
import { createPilotActivityStore } from './pilot-activity-store';
import { createNativeActivityMonitor,getForegroundActivityTarget,getWindowsActivityAppId } from './pilot-activity-native';
import type { ForegroundActivityTarget,NativeActivityEvent } from './pilot-activity-native';
import { createFocusBrowser } from './focus-browser';
import {createPrivateSettingsHandoff} from './focus-private-settings';
import {openNativeFocus} from './focus-native-pipe';
import {focusBrowserRelease,installedFocusBrowser,openFocusBrowserPage} from './focus-browser-release';
import type { BrowserVisit,FocusBrowser } from './focus-browser';
import { normalizeRestrictableExe,restrictForegroundActivity } from './activity-restrictions';
import { appChoices,discoverFocusApps,pickerAppPath } from './focus-app-picker';
import { focusAppIcons,withFocusAppIcons } from './focus-app-icons';
import { createFocusClockWindow } from './focus-clock-window';

export function installPilotActivity(enabled:boolean,authorize:(e:IpcMainInvokeEvent)=>void,owner:()=>string,boardVisible:()=>boolean,showIndicator:(active:boolean)=>void=()=>{},yieldToBrowser:()=>void=()=>{},onRevokeAll:()=>void=()=>{}){
  const release=focusBrowserRelease(app.isPackaged,process.resourcesPath);
  const privateSettings=createPrivateSettingsHandoff();
  const tabAccess=createPrivateSettingsHandoff();
  let tabApprovalIntentUntil=0;
  const classificationApps=createFocusClassificationApps();
  const knownClassificationApps=new Map<string,{path:string;target:string}>();
  let nextAppCatalogScan=0;
  const browserKinds=['chrome','edge'] as const;
  const selectedBrowserIntents=new Map<FocusBrowser,number>();
  const privateBrowserState=new Map<FocusBrowser,boolean>(); // false suppresses an otherwise valid browser grant until explicitly re-added
  const approvedBrowsers=new Set<FocusBrowser>();
  const removedBrowsers=new Map<FocusBrowser,{id:string;pending:boolean}>();
  const retryRevocationAt=new Map<FocusBrowser,number>();
  const endpoint=join(app.getPath('userData'),'focus-native-endpoint.json');
  const links=new Map<FocusBrowser,{seen:number;tabsGranted:boolean;privateGranted:boolean;privateSettingsSupported:boolean;tabAccessSetupSupported:boolean}>();
  const connected=(browser?:FocusBrowser)=>[...links].some(([key,value])=>!removedBrowsers.has(key)&&(!browser||browser===key)&&Date.now()-value.seen<7500&&value.tabsGranted);
  const privateReady=(type:FocusBrowser)=>privateBrowserState.get(type)!==false&&connected(type)&&links.get(type)?.privateGranted===true;
  let ownerKey:string|undefined;
  let iconRevision=0;
  const attemptedIcons=new Map<string,number>();
  const knownWindowsIds=new Map<string,{appId?:string;at:number}>();
  function windowAppId(window:ForegroundActivityTarget){
    const key=window.handle+':'+window.pid+':'+window.exePath;
    const at=Date.now(),cached=knownWindowsIds.get(key);
    if(cached&&at-cached.at<60_000)return cached.appId;
    const appId=getWindowsActivityAppId(window);
    if(knownWindowsIds.size>=256)knownWindowsIds.delete(knownWindowsIds.keys().next().value!);
    knownWindowsIds.set(key,{appId,at});return appId;
  }
  function cacheAppIcon(target:string,path?:string,window?:ForegroundActivityTarget,appId?:string,appKey?:string){
    const current=store,stamp=iconRevision,at=Date.now(),key=appKey??target;
    if(!current||at<(attemptedIcons.get(key)??0))return;
    if(attemptedIcons.size>=256&&!attemptedIcons.has(key))attemptedIcons.delete(attemptedIcons.keys().next().value!);
    attemptedIcons.set(key,at+60_000);
    const cached=current.appIcon(key);
    if(cached&&(appKey||!prefersInstalledArtwork(target))){attemptedIcons.set(key,at+86_400_000);current.saveAppIcon(key,cached,at);return;}
    void (async()=>{
      const discovered=window?await resolveWindowsRegisteredIcon({appId,handle:window.handle,pid:window.pid}):undefined;
      return discovered??await readInstalledActivityArtwork(target)??cached??
        (path?await readWindowsActivityIcon(target,path,!!appKey):undefined);
    })().then(png=>{
      if(png&&store===current&&iconRevision===stamp){attemptedIcons.set(key,Date.now()+86_400_000);current.saveAppIcon(key,png,at);}
    }).catch(()=>{/* Icon lookups must not interrupt activity monitoring. */});
  }
  let db:DatabaseSync|undefined;
  let store:ReturnType<typeof createPilotActivityStore>|undefined;
  let timer:ReturnType<typeof setInterval>|undefined;
  let browser:Awaited<ReturnType<typeof openNativeFocus>>|undefined;
  let browserStarting=false, revision=0, paused=false, quitting=false;
  type Rule=ActivitySettings['rules'][number];
  let stagedRules:Rule[]=[];
  const ruleKey=(rule:Rule)=>{
    const site=activitySite(rule.target);
    return site?site.host+site.route:undefined;
  };
  const siteApprovals=createFocusSiteApprovals(()=>{
    const current=store?.getSettings();
    if(!current)return;
    const ids=new Set(current.rules.map(rule=>rule.id));
    if(stagedRules.some(rule=>ids.has(rule.id))||current.rules.length+stagedRules.length>200)return;
    return {...current,rules:[...current.rules,...stagedRules]};
  },Date.now,{
    onPresent:yieldToBrowser,
    onApproved(ids,grants){
      const current=store?.getSettings();
      if(!current)return 0;
      const withDraft={...current,rules:[...current.rules,...stagedRules]};
      const existing=new Set(current.rules.filter(rule=>rule.kind==='site').map(ruleKey));
      const eligibleIds=new Set(store?.pendingClassificationSites().map(rule=>rule.id));
      const approved=stagedRules.filter(rule=>{
        if(!ids.includes(rule.id)||existing.has(ruleKey(rule))||(rule.id.startsWith('seedsite:')&&!eligibleIds.has(rule.id)))return false;
        const hosts=hostsForSiteApproval(withDraft,[rule.id]);
        return !!hosts&&hosts.every(host=>grants.includes(host));
      });
      // Commit without restarting the relay while the browser is awaiting this response.
      if(approved.length){
        store?.setClassifications(approved.filter(rule=>!rule.id.startsWith('seedsite:')).map(rule=>({kind:'site',target:rule.target,classification:'default'})),{...current,rules:[...current.rules,...approved]});
        intervention=undefined;lastBlock=undefined;smartVideo=undefined;
      }
      stagedRules=[];
      return approved.length;
    },
  });
  let siteApprovalTimer:ReturnType<typeof setTimeout>|undefined;
  function browserNeeded(){
    return !quitting&&!paused&&enabled&&process.platform==='win32'&&release.origins.size>0&&!!store;
  }
  function stopApprovalTimer(){
    if(siteApprovalTimer)clearTimeout(siteApprovalTimer);
    siteApprovalTimer=undefined;
  }
  let notice:string|undefined;
  let lastNative:NativeActivityEvent|undefined;
  let lastBrowserAt=0;
  let activePrivateBrowser:FocusBrowser|undefined;
  const strictUnlock=createStrictUnlock();
  const focusClock=createFocusClockWindow();
  let smartVideo:ActivityObservation|undefined;
  let intervention:{event:ActivityObservation;view:NonNullable<ActivitySnapshot['intervention']>}|undefined;
  let lastBlock:{key:string|undefined;at:number}|undefined;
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
    db.exec("CREATE TABLE IF NOT EXISTS pilot_activity_browser_grants (browser TEXT PRIMARY KEY CHECK(browser IN ('chrome','edge')))");
    db.exec("CREATE TABLE IF NOT EXISTS pilot_activity_browser_removed (browser TEXT PRIMARY KEY CHECK(browser IN ('chrome','edge')), id TEXT NOT NULL, pending INTEGER NOT NULL)");
    db.exec("CREATE TABLE IF NOT EXISTS pilot_activity_private_browser (browser TEXT PRIMARY KEY CHECK(browser IN ('chrome','edge')), saved INTEGER NOT NULL CHECK(saved IN (0,1)))");
    for(const row of db.prepare('SELECT browser,saved FROM pilot_activity_private_browser').all()){
      if(row.browser==='chrome'||row.browser==='edge')privateBrowserState.set(row.browser,row.saved===1);
    }
    for(const row of db.prepare('SELECT browser,id,pending FROM pilot_activity_browser_removed').all()){
      if((row.browser==='chrome'||row.browser==='edge')&&typeof row.id==='string')removedBrowsers.set(row.browser,{id:row.id,pending:row.pending===1});
    }
    for(const row of db.prepare('SELECT browser FROM pilot_activity_browser_grants').all()){
      if(row.browser==='chrome'||row.browser==='edge')approvedBrowsers.add(row.browser);
    }
    try{rmSync(join(app.getPath('userData'),'focus-browser-'+key+'.json'),{force:true});}catch{/* Obsolete pairing is never read. */}
    return store;
  }
  function savePrivateBrowser(type:FocusBrowser,saved:boolean){
    db?.prepare('INSERT INTO pilot_activity_private_browser(browser,saved) VALUES (?,?) ON CONFLICT(browser) DO UPDATE SET saved=excluded.saved').run(type,saved?1:0);
    privateBrowserState.set(type,saved);
  }
  function stopPrivateVisit(type?:FocusBrowser){
    if(!activePrivateBrowser||(type&&activePrivateBrowser!==type))return;
    activePrivateBrowser=undefined;lastBrowserAt=0;smartVideo=undefined;intervention=undefined;
    store?.observe(unknown());focusClock.show();
  }
  function foregroundBrowser(){
    const executable=lastNative?.executable;
    return monitor.running()&&!lastNative?.idle&&(executable==='chrome.exe'||executable==='msedge.exe')?executable:undefined;
  }
  function closeBrowser(){
    if(browser||browserStarting)revision++;
    browser?.close();browser=undefined;smartVideo=undefined;activePrivateBrowser=undefined;links.clear();privateSettings.cancel();tabAccess.cancel();tabApprovalIntentUntil=0;selectedBrowserIntents.clear();
  }
  function show(event:ActivityObservation,action:'remind'|'block'){
    if(event.kind!=='app'&&event.kind!=='site')return;
    const target=activityDisplayTarget(event); if(!target)return;
    intervention={event,view:{target,kind:event.kind,action,at:event.at}};
    if(!boardVisible()&&Notification.isSupported()&&(action==='remind'||event.kind==='app'))new Notification({
      title:'Minima focus',body:action==='block'?'A distracting app was minimized.':
        'You marked this activity as distracting. Ready to get back to studying?',silent:true,
    }).show();
  }
  function handle(event:ActivityObservation,verdict:ActivityPolicyDecision){
    if(!store||paused||!monitor.running()){focusClock.show();return;}
    const freshSite=event.kind!=='site'||Date.now()-lastBrowserAt<=5500;
    focusClock.show(freshSite&&verdict.classification==='distracting'
      ?store.dailyClock(event,verdict)??store.reminderClock(event.at):undefined);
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
    const window=event.window;
    let appId:string|undefined;
    if(observation.kind==='app'){
      if(window&&store.getSettings().permissions.applications){
        appId=windowAppId(window);
        const match=classificationApps.get(window.exePath,appId);
        observation.catalogId=window.pid===process.pid?'minima':match?.id;
        observation.appKey=windowsActivityKey(appId,window.exePath);
        observation.appLabel=match?.name??windowsActivityHostLabel(observation.target!,appId);
        const observed=pickerAppPath(window.exePath);
        if(observed&&observation.appKey){
          if(knownClassificationApps.size>=512&&!knownClassificationApps.has(observation.appKey))knownClassificationApps.delete(knownClassificationApps.keys().next().value!);
          knownClassificationApps.set(observation.appKey,{path:observed,target:observation.target!});
        }
      }
      const path=window&&normalizeRestrictableExe(window.exePath);
      observation.appPath=path&&path.length<=250?path:'';
      const {ruleId}=store.check(observation);
      const rule=store.getSettings().rules.find(item=>item.id===ruleId);
      const expected=normalizeRestrictableExe(rule?.target??'');
      observation.canBlockApp=!!window&&!!expected&&normalizeRestrictableExe(window.exePath)===expected;
    }
    if(window&&observation.kind==='app'&&observation.target!=='minima.exe'&&store.check(observation).record){
      appId??=windowAppId(window);
    }
    const verdict=store.observe(observation);
    if(verdict.record&&observation.kind==='app'&&observation.target&&observation.target!=='minima.exe'&&(window||prefersInstalledArtwork(observation.target))){
      cacheAppIcon(observation.target,window?.exePath,window,appId,observation.appKey);
    }
    handle(observation,verdict);
  }
  const monitor=createNativeActivityMonitor({onActivity:nativeActivity,onError:reason=>{notice=reason;}});
  function eventFromVisit(visit:BrowserVisit):ActivityObservation {
    return {at:Date.now(),kind:'site',app:visit.browser==='chrome'?'chrome.exe':'msedge.exe',target:visit.target,resourceKey:visit.resourceKey,canBlockSite:visit.canBlock===true,
      ...(visit.classification&&{classification:visit.classification})};
  }
  const currentBrowser=(visit:BrowserVisit)=>foregroundBrowser()===(visit.browser==='chrome'?'chrome.exe':'msedge.exe');
  async function syncBrowser(){

    if(!browserNeeded()){closeBrowser();return;}
    if(browserStarting||browser)return;
    browserStarting=true;
    const stamp=revision;let retry=false;
    try{
      const handler=createFocusBrowser({getForegroundBrowser:foregroundBrowser,
        correction:key=>store?.correction(key),
        sitePermissions(browserType,origin,body){
          if(paused||quitting||!store?.getSettings().permissions.browser)return;
          const result=siteApprovals.handle(browserType,origin,body);
          if(siteApprovalTimer&&!siteApprovals.isActive()){
            stopApprovalTimer();
            // Let the authenticated response flush before closing an approval-only listener.
            const finish=setTimeout(()=>void syncBrowser(),500);
            finish.unref();
          }
          return result;
        },
        wantsFavicon(visit){
          const event=eventFromVisit(visit),host=activityDisplayTarget(event);
          return !!host&&!!store&&!paused&&monitor.running()&&currentBrowser(visit)&&store.check(event).record&&store.wantsFavicon(host);
        },
        onFavicon(visit,png){
          const event=eventFromVisit(visit),host=activityDisplayTarget(event),safe=checkedActivityFavicon(png);
          if(!safe||!host||!store||paused||!monitor.running()||!currentBrowser(visit)||!store.check(event).record)return false;
          const decoded=nativeImage.createFromBuffer(safe.bytes);
          if(decoded.isEmpty())return false;
          const data=activityPng(decoded.resize({width:32,height:32}).toDataURL());
          return !!data&&store.saveFavicon(host,data);
        },
        wantsYoutubeMetadata(visit){
          if(!store||paused||!monitor.running()||!currentBrowser(visit)||!smartActivitySite(visit.target))return false;
          const decision=store.check(eventFromVisit(visit));
          return decision.record&&store.getSettings().rules.some(rule=>rule.id===decision.ruleId&&rule.mode==='smart');
        },
        onVisit(visit){
          if(!store||paused||!monitor.running())return;
          if(!visit){activePrivateBrowser=undefined;if(foregroundBrowser()){lastBrowserAt=0;smartVideo=undefined;store.observe(unknown());focusClock.show();}return;}
          if(!currentBrowser(visit))return;
          const e=eventFromVisit(visit);lastBrowserAt=e.at;
          activePrivateBrowser=visit.private?visit.browser:undefined;
          const verdict=store.observe(e);
          smartVideo=verdict.record&&smartActivitySite(e.target)&&/^youtube:[A-Za-z0-9_-]{11}$/.test(e.resourceKey??'')&&
            store.getSettings().rules.some(rule=>rule.id===verdict.ruleId&&rule.mode==='smart')?e:undefined;
          handle(e,verdict);
        },
        shouldBlock:visit=>!!store&&!paused&&monitor.running()&&currentBrowser(visit)&&store.check(eventFromVisit(visit)).action==='block',
        dailyLimitReached:visit=>store?.check(eventFromVisit(visit)).reason==='daily-limit',
        onCorrect(visit){
          if(!store||paused||!monitor.running()||!currentBrowser(visit))return false;
          const current=eventFromVisit(visit);
          const eligible=store.check(current);
          if(eligible.action!=='block'||!store.getSettings().rules.some(rule=>rule.id===eligible.ruleId&&rule.mode==='smart'))return false;
          const corrected=store.correct(current,'productive');
          if(corrected){smartVideo={...current,classification:'productive'};if(intervention?.event.resourceKey===visit.resourceKey)intervention=undefined;}
          return corrected;
        },
      });
      try{
        const connection=await openNativeFocus(endpoint,release.origins,(origin,{path,report})=>{
          const type=report.browser as FocusBrowser;
          const removed=removedBrowsers.get(type);
          const allowed=!removed&&!paused&&!quitting&&store?.getSettings().permissions.browser===true;
          if(path==='hello'){
            const privateSettingsSupported=report.privateSettingsSupported===true;
            const tabAccessSetupSupported=report.tabAccessSetupSupported===true;
            const tabsGranted=report.tabsGranted===true;
            links.set(type,{seen:Date.now(),tabsGranted,privateGranted:report.privateGranted===true,privateSettingsSupported,tabAccessSetupSupported});
            if(allowed&&tabsGranted)tabApprovalIntentUntil=0;
            if(allowed){
              if(tabsGranted!==approvedBrowsers.has(type)){
                if(tabsGranted){db?.prepare('INSERT OR IGNORE INTO pilot_activity_browser_grants(browser) VALUES (?)').run(type);approvedBrowsers.add(type);}
                else{db?.prepare('DELETE FROM pilot_activity_browser_grants WHERE browser=?').run(type);approvedBrowsers.delete(type);}
              }
              const intent=selectedBrowserIntents.get(type);
              if(intent&&(tabsGranted||Date.now()>=intent))selectedBrowserIntents.delete(type);
              else if(intent&&tabAccessSetupSupported&&!tabAccess.has(type)){
                selectedBrowserIntents.delete(type);void tabAccess.request(type);
              }
            }
            if(allowed&&!tabsGranted&&tabAccessSetupSupported&&tabApprovalIntentUntil>Date.now()){
              tabApprovalIntentUntil=0;
              if(!tabAccess.has(type))void tabAccess.request(type);
            }
            if(allowed&&tabsGranted&&report.privateGranted===true&&!privateBrowserState.has(type))savePrivateBrowser(type,true);
            if(report.privateGranted===false){
              stopPrivateVisit(type);
              if(privateBrowserState.has(type)){
                db?.prepare('DELETE FROM pilot_activity_private_browser WHERE browser=?').run(type);
                privateBrowserState.delete(type);
              }
            }
            const monitoring=allowed&&monitor.running();
            const privateMonitoring=privateWebsiteAllowed(store?.getSettings(),privateReady(type),monitoring);
            const privateSettingsRequest=!removed&&!paused&&!quitting&&approvedBrowsers.has(type)&&tabsGranted&&privateSettingsSupported?privateSettings.pending(type):undefined;
            const tabAccessRequest=allowed&&tabAccessSetupSupported?tabAccess.pending(type):undefined;
            const browserRevocationRequest=removed?.pending&&report.browserRevocationSupported===true&&!quitting&&Date.now()>=(retryRevocationAt.get(type)??0)?removed.id:undefined;
            return {status:200,body:{enabled:allowed,monitoring,...(typeof report.privateGranted==='boolean'&&{privateMonitoring}),...(privateSettingsRequest&&{privateSettingsRequest}),...(tabAccessRequest&&{tabAccessRequest}),...(browserRevocationRequest&&{browserRevocationRequest})}};
          }
          if(path==='private-settings'){
            if(removed?.pending&&!quitting&&report.private!==true&&report.id===removed.id&&typeof report.opened==='boolean'){
              if(report.opened){
                db?.prepare('UPDATE pilot_activity_browser_removed SET pending=0 WHERE browser=?').run(type);
                removed.pending=false;retryRevocationAt.delete(type);
              }else retryRevocationAt.set(type,Date.now()+8000);
              return {status:200,body:{ok:true}};
            }
            const tabOpened=allowed&&report.private!==true&&tabAccess.confirm(type,report.id,report.opened);
            const confirmed=tabOpened||!removed&&!paused&&!quitting&&approvedBrowsers.has(type)&&report.private!==true&&privateSettings.confirm(type,report.id,report.opened);
            if(tabOpened&&report.opened===true)yieldToBrowser();
            return confirmed?{status:200,body:{ok:true}}:{status:403,body:{ok:false}};
          }
          if(!allowed||!connected(type)||(path!=='site-permissions'&&!monitor.running()))return {status:403,body:{block:false}};
          if(report.private===true&&(path==='site-permissions'||!privateWebsiteAllowed(store?.getSettings(),privateReady(type),monitor.running()))){
            if(path==='tab')handler.handle(origin,'tab',{browser:type});
            return {status:403,body:{block:false}};
          }
          return handler.handle(origin,path,report);
        });
        const opened={close(){connection.close();handler.close();}};
        if(stamp===revision&&browserNeeded())browser=opened;else{opened.close();retry=browserNeeded();}
      }catch(error){handler.close();throw error;}
    }catch{notice='The local browser connection could not start.';}
    finally{browserStarting=false;if(retry)void syncBrowser();}
  }
  function sync(){
    if(!store||quitting)return;
    const wasRunning=monitor.running();
    if(!paused&&store.status().monitoring&&process.platform==='win32'){
      if(!monitor.running())monitor.start();
    }else{
      if(monitor.running()){store.observe(unknown());monitor.stop();}
      lastNative=undefined;lastBrowserAt=0;focusClock.show();
    }
    void syncBrowser();
    if(wasRunning!==monitor.running())showIndicator(monitor.running());
    if(timer&&!store.status().monitoring){clearInterval(timer);timer=undefined;}
  }
  function shutdown(permanent:boolean){
    if(permanent)quitting=true;
    focusClock.destroy();lastBrowserAt=0;strictUnlock.reset();
    stopApprovalTimer();siteApprovals.reset();stagedRules=[];
    iconRevision++;attemptedIcons.clear();knownWindowsIds.clear();
    if(timer){clearInterval(timer);timer=undefined;}
    monitor.stop();showIndicator(false);closeBrowser();lastNative=undefined;intervention=undefined;lastBlock=undefined;
    if(store){store.observe(unknown());store.flush();}
    classificationApps.clear();knownClassificationApps.clear();nextAppCatalogScan=0;
    db?.close();db=undefined;store=undefined;approvedBrowsers.clear();privateBrowserState.clear();activePrivateBrowser=undefined;removedBrowsers.clear();retryRevocationAt.clear();
  }
  function refreshClassificationApps(){
    const active=store;
    if(!active?.getSettings().permissions.applications)return;
    const now=Date.now();
    if(now<nextAppCatalogScan)return;
    nextAppCatalogScan=now+60_000;
    void classificationApps.refresh().then(()=>{
      if(store!==active||!active.getSettings().permissions.applications)return;
      const settings=active.getSettings(),rules=[...settings.rules];
      for(const item of classificationApps.entries()){
        if(item.classification!=='distracting'||rules.length>=200||item.path.length>250)continue;
        const key=windowsActivityKey(undefined,item.path);
        if(!key||active.classificationChoice('app',item.path,key)||settings.excludeApps.some(target=>activityAppName(target)===activityAppName(item.path))||
          rules.some(rule=>rule.kind==='app'&&(rule.target===item.path||(!pickerAppPath(rule.target)&&activityAppName(rule.target)===activityAppName(item.path)))))continue;
        rules.push({id:'seedapp:'+item.id+':'+key.slice(4,20),mode:'always',kind:'app',target:item.path,label:item.name});
      }
      if(rules.length!==settings.rules.length)active.setSettings({...settings,rules});
    }).catch(()=>{/* No verified catalog match until the next successful scan. */});
  }
  function start(){
    if(!getStore())return;
    sync();refreshClassificationApps();
    if(!timer&&store?.status().monitoring){
      timer=setInterval(()=>{
        sync();refreshClassificationApps();
        if(monitor.running()&&store){const next=store.reassess();if(next)handle(next.event,next.verdict);else focusClock.show();store.flush();}
      },process.platform==='win32'?1000:5000);
      timer.unref();
    }
  }
  function snapshot():ActivitySnapshot|undefined{
    if(!getStore()||!store)return;
    const analytics=store.analytics(),sitePermissionRequest=siteApprovals.status();
    if(process.platform==='win32'){
      for(const {kind,target} of Object.values(analytics.usageByDay).flat()){
        if(kind!=='app'||Date.now()<(attemptedIcons.get(target)??0))continue;
        const localPath=standardWindowsActivityIconPath(target);
        if(localPath||prefersInstalledArtwork(target))cacheAppIcon(target,localPath);
      }
    }
    return {settings:store.getSettings(),status:store.status(),analytics,classificationLabels:store.classificationLabels(analytics),pendingClassificationSites:store.pendingClassificationSites(),appIcons:store.appIcons(),siteIcons:store.siteIcons(),sensorOn:monitor.running(),
      ...(sitePermissionRequest&&{sitePermissionRequest}),
      ...(store.getSettings().strictBlock&&{strictBudget:{remainingMs:store.strictRemaining(),passwordSet:!!store.getStrictVerifier(),unlockAt:strictUnlock.wallDeadline()}}),
      browserConnection:{privateSetup:Object.keys(release.extensionDetails) as FocusBrowser[],available:release.origins.size>0,development:!app.isPackaged,installable:Object.keys(release.storeLinks) as FocusBrowser[],
        installedBrowsers:browserKinds.filter(type=>!!installedFocusBrowser(type)),
        approvedBrowsers:browserKinds.filter(type=>approvedBrowsers.has(type)),
        pendingRemovals:browserKinds.filter(type=>removedBrowsers.get(type)?.pending===true),
        privateBrowsers:browserKinds.filter(privateReady),
        savedPrivateBrowsers:browserKinds.filter(type=>privateBrowserState.get(type)===true&&approvedBrowsers.has(type)),
        chrome:connected('chrome')?'connected':!removedBrowsers.has('chrome')&&Date.now()-(links.get('chrome')?.seen??0)<7500?'needs-access':'offline',
        edge:connected('edge')?'connected':!removedBrowsers.has('edge')&&Date.now()-(links.get('edge')?.seen??0)<7500?'needs-access':'offline'},
      ...(intervention?{intervention:intervention.view}:{}),
      ...(smartVideo&&fresh(smartVideo.at)?{smartYoutube:{classification:smartVideo.classification??'uncertain'}}:{}),
      ...(intervention?.view.action==='remind'?{advice:'This activity is marked distracting. Ready to get back to studying?'}:{}),
      ...(notice?{notice}:{}),
    };
  }
  function update(value:ActivitySettings){
    const current=getStore();if(!current)throw Error('Activity unavailable');
    // Do not persist an in-flight preview or keep window metadata across a permission change.
    iconRevision++;attemptedIcons.clear();knownWindowsIds.clear();
    focusClock.show();lastBrowserAt=0;
    if(value.permissions.privateWeb===false)stopPrivateVisit();
    if(!value.permissions.applications){classificationApps.clear();knownClassificationApps.clear();nextAppCatalogScan=0;}
    current.setSettings(value);intervention=undefined;lastBlock=undefined;smartVideo=undefined;
    if(!value.permissions.browser){siteApprovals.cancel();stagedRules=[];stopApprovalTimer();closeBrowser();}
    // A change always starts a fresh native observation instead of reusing information from before consent.
    if(monitor.running()){monitor.stop();lastNative=undefined;showIndicator(false);}
    start();
  }
  function disableBlocking(){const current=getStore()?.getSettings();if(current)update({...current,blocking:false});}
  ipcMain.handle('ask-dot:activity',e=>{authorize(e);return enabled?snapshot():undefined;});
  ipcMain.handle('ask-dot:activity-rule-icons',async e=>{
    authorize(e);
    if(!enabled||!boardVisible())return {};
    const rules=getStore()?.getSettings().rules.filter(rule=>rule.kind==='app')??[];
    const icons=await focusAppIcons(rules.map(rule=>rule.target));
    return Object.fromEntries(rules.flatMap((rule,index)=>icons[index]?[[rule.id,icons[index]]]:[]));
  });
  ipcMain.handle('ask-dot:activity-apps',e=>{
    authorize(e);
    if(!enabled||!boardVisible())return [];
    return discoverFocusApps().then(withFocusAppIcons);
  });
  ipcMain.handle('ask-dot:activity-browse-apps',async e=>{
    authorize(e);
    const parent=BrowserWindow.fromWebContents(e.sender);
    if(!enabled||!boardVisible()||process.platform!=='win32'||!parent)return [];
    const selection=await dialog.showOpenDialog(parent,{title:'Choose desktop apps',properties:['openFile','multiSelections'],filters:[{name:'Windows apps',extensions:['exe']}]});
    if(selection.canceled||!selection.filePaths.length)return [];
    if(selection.filePaths.some(path=>!pickerAppPath(path)))throw Error('Choose supported desktop apps.');
    return withFocusAppIcons(appChoices(selection.filePaths.map(path=>({path}))));
  });
  function startSiteApprovalRelay(){
    stopApprovalTimer();
    siteApprovalTimer=setTimeout(()=>{siteApprovalTimer=undefined;if(!siteApprovals.isActive())stagedRules=[];void syncBrowser();},SITE_APPROVAL_MS+250);
    siteApprovalTimer.unref();
    void syncBrowser();
  }
  function stageClassifiedSites(rules:Rule[]){
    const current=store?.getSettings();
    if(!rules.length||!boardVisible()||paused||quitting||!current?.permissions.browser||!connected()||siteApprovals.isActive())return false;
    if(current.rules.length+rules.length>200)return false;
    stagedRules=rules;
    if(!siteApprovals.request(undefined,rules.map(rule=>rule.id))){stagedRules=[];return false;}
    startSiteApprovalRelay();
    return true;
  }
  ipcMain.handle('ask-dot:activity-review-classification-sites',(e,value:unknown)=>{
    authorize(e);const current=getStore();
    if(!current||!Array.isArray(value)||!value.length||value.length>200||!value.every(id=>typeof id==='string'&&id.length<=64))
      throw Error('Choose websites to review.');
    const pending=current.pendingClassificationSites().filter(rule=>value.includes(rule.id));
    if(!pending.length||pending.length!==new Set(value).size)throw Error('The website suggestions changed. Reopen the review and try again.');
    if(current.getSettings().rules.length+pending.length>200)throw Error('There is not room for all these rules. Review fewer websites.');
    if(siteApprovals.isActive())throw Error('Finish the current browser approval first.');
    if(!current.getSettings().permissions.browser||!connected())throw Error('Connect a browser with Website activity enabled, then try again.');
    if(!stageClassifiedSites(pending))throw Error('Could not start browser approval for these sites.');
    return snapshot();
  });
  ipcMain.handle('ask-dot:activity-dismiss-classification-site',(e,value:unknown)=>{
    authorize(e);const current=getStore();
    if(!boardVisible()||!current)throw Error('Activity unavailable.');
    if(current.getSettings().strictBlock)throw Error('Turn off Strict block first.');
    const ids=typeof value==='string'?[value]:value;
    if(!Array.isArray(ids)||!ids.length||ids.length>200||!ids.every(id=>typeof id==='string'&&id.length<=64))
      throw Error('Choose websites to dismiss.');
    const removed=current.pendingClassificationSites().filter(rule=>ids.includes(rule.id));
    if(removed.length)current.setClassifications(removed.map(rule=>({kind:'site',target:rule.target,classification:'removed'})));
    return snapshot();
  });
  const classificationEdits=z.array(z.strictObject({kind:z.enum(['app','site']),target:z.string().min(1).max(250),
    appKey:z.string().regex(/^win-[a-f0-9]{32}$/u).optional(),classification:activityClassification})).min(1).max(200);
  ipcMain.handle('ask-dot:activity-classify',(e,value:unknown)=>{
    authorize(e);const current=getStore();
    if(!boardVisible()||!current)throw Error('Activity unavailable.');
    const parsed=classificationEdits.parse(value),settings=current.getSettings(),rules=[...settings.rules];
    const known=new Set(Object.values(current.analytics().calendar?.months??{}).flatMap(period=>period.usageGroups).flatMap(group=>group.sources)
      .map(source=>source.kind+'|'+source.target+'|'+(source.appKey??'')));
    const changes=new Map<string,(typeof parsed)[number]>();
    for(const row of parsed){
      const target=row.kind==='site'?activitySite(row.target)?.host:activityAppName(row.target);
      if(!target||target!==row.target||!known.has(row.kind+'|'+target+'|'+(row.appKey??''))||(row.kind==='site'&&row.appKey))
        throw Error('Choose a resource from Activity.');
      if(row.kind==='app'&&!row.appKey)throw Error('Open this app with App activity on so Minima can identify it.');
      if(settings.strictBlock&&row.classification!=='distracting')throw Error('Turn off Strict block before loosening a classification.');
      const app=row.appKey&&knownClassificationApps.get(row.appKey);
      const path=app&&app.target===target?app.path:classificationApps.entries().find(entry=>row.appKey&&activityAppName(entry.path)===target&&windowsActivityKey(undefined,entry.path)===row.appKey)?.path;
      const matches=(rule:Rule)=>rule.kind===row.kind&&(row.kind==='site'?activitySite(rule.target)?.host===target&&activitySite(rule.target)?.route==='/':
        !!path&&rule.target===path);
      if(row.classification==='distracting'){
        if(row.kind==='site'&&settings.excludeSites.some(excluded=>conflictingActivityExclusion({id:'classification',mode:'always',kind:'site',target},excluded))||
           row.kind==='app'&&settings.excludeApps.some(excluded=>activityAppName(excluded)===target))
          throw Error('Remove this resource from Never track first.');
        if(row.kind==='app'){
          if(path&&!rules.some(matches))rules.push({id:'choiceapp:'+row.appKey,kind:'app',target:path,mode:'always'});
        }else{
          const i=rules.findIndex(matches),rule=rules[i];
          if(rule?.mode==='smart')rules[i]={...rule,mode:'always'};
        }
      }else{
        for(let i=rules.length-1;i>=0;i--)if(matches(rules[i]!))rules.splice(i,1);
      }
      changes.set(row.kind+'|'+(row.appKey??target),row);
      const pathKey=path&&windowsActivityKey(undefined,path);
      if(pathKey&&row.classification!=='distracting')changes.set('app|'+pathKey,{...row,appKey:pathKey});
    }
    current.setClassifications([...changes.values()],{...settings,rules});
    intervention=undefined;lastBlock=undefined;smartVideo=undefined;focusClock.show();
    const wanted=new Set(parsed.filter(row=>row.kind==='site'&&row.classification==='distracting').map(row=>row.target));
    stageClassifiedSites(current.pendingClassificationSites().filter(rule=>wanted.has(rule.target)));
    return snapshot();
  });
  ipcMain.handle('ask-dot:activity-save',(e,value:unknown)=>{
    authorize(e);
    const settings=activitySettingsSchema.parse(value);
    if(settings.rules.some(rule=>rule.mode==='smart'&&(rule.kind!=='site'||!smartActivitySite(rule.target))))throw Error('Smart monitoring only supports YouTube');
    const previous=getStore()?.getSettings();
    if(!previous)throw Error('Activity unavailable');
    const conflict=activityListConflict(previous,settings);if(conflict)throw Error(conflict);
    if(previous.strictBlock&&(!settings.strictBlock||!settings.enabled||(previous.permissions.browser&&!settings.permissions.browser)||
      (previous.permissions.applications&&!settings.permissions.applications)||(previous.permissions.privateWeb!==false&&settings.permissions.privateWeb===false)||!strictPreservesRules(previous,settings)))
      throw Error('Turn off Strict block before pausing monitoring or loosening distraction rules.');
    if(previous.strictBlock&&settings.reminders!==previous.reminders)throw Error('Distraction reminders are paused while Strict block is on.');
    if(settings.strictBlock&&!previous.strictBlock)throw Error('Set a password to enable Strict block.');
    const previousById=new Map(previous.rules.map(rule=>[rule.id,rule]));
    const removedChoices=previous.rules.filter(rule=>!settings.rules.some(next=>next.kind===rule.kind&&next.id===rule.id&&next.target===rule.target)).flatMap<{kind:'site'|'app';target:string;appKey?:string;classification:'removed'}>(rule=>{
      if(rule.kind==='site'){
        const site=activitySite(rule.target);
        return site?.route==='/'?[{kind:'site' as const,target:site.host,classification:'removed' as const}]:[];
      }
      const path=pickerAppPath(rule.target),key=path&&windowsActivityKey(undefined,path);
      if(!key)return [];
      const keys=[key,...[...knownClassificationApps].filter(([,app])=>app.path===path).map(([id])=>id)];
      if(rule.id.startsWith('choiceapp:')){const id=activityAppKey(rule.id.slice(10));if(id)keys.push(id);}
      return [...new Set(keys)].map(appKey=>({kind:'app' as const,target:activityAppName(rule.target),appKey,classification:'removed' as const}));
    });
    const addedAppChoices=settings.rules.filter(rule=>rule.kind==='app'&&!previousById.has(rule.id)).flatMap(rule=>{
      const path=pickerAppPath(rule.target),key=path&&windowsActivityKey(undefined,path);
      if(!key)return [];
      return [key,...[...knownClassificationApps].filter(([,app])=>app.path===path).map(([id])=>id)].map(appKey=>({kind:'app' as const,target:activityAppName(rule.target),appKey,classification:'default' as const}));
    });
    const added=settings.rules.filter(rule=>{
      if(rule.kind!=='site')return false;
      const old=previousById.get(rule.id);
      return old?.kind!=='site'||old.target!==rule.target;
    });
    if(added.length){
      if(!boardVisible()||paused||quitting||!previous.permissions.browser||!settings.permissions.browser||!connected()){
        throw Error('Connect the browser extension and allow website activity before adding sites.');
      }
      if(siteApprovals.isActive())throw Error('Finish the current browser approval first.');
      const keys=added.map(ruleKey);
      if(added.length>20||keys.includes(undefined)||new Set(keys).size!==keys.length||
        previous.rules.some(rule=>rule.kind==='site'&&keys.includes(ruleKey(rule)))||
        !hostsForSiteApproval(settings,added.map(rule=>rule.id))||
        added.some(rule=>previousById.has(rule.id))||previous.rules.length+added.length>200){
        throw Error('Use up to 20 new public website domains that are not on the Never track list.');
      }
      stagedRules=added;
      if(!siteApprovals.request(undefined,added.map(rule=>rule.id))){
        stagedRules=[];
        throw Error('Could not start browser approval.');
      }
      startSiteApprovalRelay();
    }else{
      const startsWebsiteFlow=settings.permissions.browser&&(!previous.permissions.browser||(!previous.enabled&&settings.enabled));
      if(removedChoices.length||addedAppChoices.length)getStore()?.setClassifications([...removedChoices,...addedAppChoices]);
      update(settings);
      if(startsWebsiteFlow&&!connected())tabApprovalIntentUntil=Date.now()+120_000;
    }
    return snapshot();
  });
  ipcMain.handle('ask-dot:activity-cancel-site-review',e=>{
    authorize(e);if(!boardVisible())throw Error('Open Focus in Minima first.');
    siteApprovals.cancel();stagedRules=[];stopApprovalTimer();
    return snapshot();
  });
  ipcMain.handle('ask-dot:activity-review-site',(e,ruleId:unknown)=>{
    authorize(e);
    const current=getStore()?.getSettings();
    if(!boardVisible()||paused||quitting||!current?.permissions.browser||!connected()||
      !current.rules.some(rule=>rule.kind==='site'&&rule.id===ruleId)||typeof ruleId!=='string'||siteApprovals.isActive())
      throw Error('Could not start browser approval.');
    stagedRules=[];
    if(!siteApprovals.request(undefined,[ruleId]))throw Error('Could not start browser approval.');
    startSiteApprovalRelay();
    return snapshot();
  });
  function removeBrowser(type:FocusBrowser){
    if(!approvedBrowsers.has(type))return;
    const entry={id:randomUUID(),pending:true};
    db?.prepare('INSERT INTO pilot_activity_browser_removed(browser,id,pending) VALUES (?,?,1) ON CONFLICT(browser) DO UPDATE SET id=excluded.id,pending=1').run(type,entry.id);
    db?.prepare('DELETE FROM pilot_activity_browser_grants WHERE browser=?').run(type);
    if(privateBrowserState.get(type)===true)savePrivateBrowser(type,false);
    stopPrivateVisit(type);
    approvedBrowsers.delete(type);removedBrowsers.set(type,entry);selectedBrowserIntents.delete(type);
    if(foregroundBrowser()===(type==='chrome'?'chrome.exe':'msedge.exe')){
      lastBrowserAt=0;smartVideo=undefined;intervention=undefined;store?.observe(unknown());focusClock.show();
    }
  }
  ipcMain.handle('ask-dot:activity-remove-website-browser',(e,value:unknown)=>{
    authorize(e);
    if(!boardVisible()||(value!=='chrome'&&value!=='edge'))throw Error('Browser unavailable.');
    const current=getStore()?.getSettings();if(!current)throw Error('Activity unavailable');
    if(current.strictBlock)throw Error('Turn off Strict block first.');
    if(!approvedBrowsers.has(value))return snapshot();
    removeBrowser(value);
    if(!approvedBrowsers.size&&current.permissions.browser)update({...current,permissions:{...current.permissions,browser:false}});
    return snapshot();
  });
  ipcMain.handle('ask-dot:activity-choose-website-browser',async(e,value:unknown)=>{
    authorize(e);
    if(!boardVisible()||(value!=='chrome'&&value!=='edge')||!installedFocusBrowser(value))throw Error('This browser is not installed.');
    const current=getStore()?.getSettings();if(!current)throw Error('Activity unavailable');
    if(!release.extensionDetails[value])throw Error('Minima Focus Link is not available for this browser in this build.');
    if(removedBrowsers.get(value)?.pending)throw Error('Browser access is still being removed. Open the browser with Minima Focus Link updated and try again.');
    if(removedBrowsers.delete(value))db?.prepare('DELETE FROM pilot_activity_browser_removed WHERE browser=?').run(value);
    if(!current.permissions.browser)update({...current,permissions:{...current.permissions,browser:true}});
    const link=links.get(value);
    if(link&&Date.now()-link.seen<7500){
      if(link.tabsGranted)return snapshot();
      if(!link.tabAccessSetupSupported)throw Error('Reload Minima Focus Link and try again.');
      if(!tabAccess.has(value)&&!await tabAccess.request(value))throw Error('Could not open the browser permission. Try again.');
    }else{
      selectedBrowserIntents.set(value,Date.now()+120_000);
      // A formerly approved browser can reconnect directly; a new published browser needs the store.
      await openFocusBrowserPage(value,approvedBrowsers.has(value)?undefined:release.storeLinks[value]);
    }
    return snapshot();
  });
  ipcMain.handle('ask-dot:activity-request-tab-access',async(e,value:unknown)=>{
    authorize(e);
    if(!boardVisible()||!getStore()?.getSettings().permissions.browser||(value!=='chrome'&&value!=='edge'))throw Error('Website activity permission required');
    const connection=links.get(value);
    if(!connection||Date.now()-connection.seen>=7500)throw Error('Open the browser with Minima Focus Link installed first.');
    if(!connection.tabAccessSetupSupported)throw Error('Reload Minima Focus Link to finish this update.');
    if(connection.tabsGranted)return;
    tabApprovalIntentUntil=0;
    if(!await tabAccess.request(value))throw Error('The browser did not confirm opening its permission prompt.');
  });
  async function openPrivateControls(type:FocusBrowser){
    if(!release.extensionDetails[type])throw Error('Minima Focus Link is unavailable for this browser.');
    if(!installedFocusBrowser(type)||!approvedBrowsers.has(type))throw Error('Grant Website activity access for this browser first.');
    const connection=links.get(type);
    const online=connection&&Date.now()-connection.seen<7500;
    if(online&&!connection.privateSettingsSupported)throw Error('Reload Minima Focus Link to finish this update.');
    const result=privateSettings.request(type);
    if(!online)await openFocusBrowserPage(type);
    if(!await result)throw Error('The browser did not open extension settings. Reload Minima Focus Link and try again.');
    yieldToBrowser();
  }
  ipcMain.handle('ask-dot:activity-remove-private-browser',async(e,value:unknown)=>{
    authorize(e);
    if(!boardVisible()||(value!=='chrome'&&value!=='edge'))throw Error('Browser unavailable.');
    const current=getStore()?.getSettings();if(!current)throw Error('Activity unavailable');
    if(current.strictBlock)throw Error('Turn off Strict block first.');
    if(privateBrowserState.get(value)===true)await openPrivateControls(value);
    // Opening Details is not a permission change. The browser's next report owns the badge.
    return snapshot();
  });
  ipcMain.handle('ask-dot:activity-private-settings',async(e,value:unknown)=>{
    authorize(e);
    if(!boardVisible()||!getStore()?.getSettings().permissions.browser||(value!=='chrome'&&value!=='edge'))throw Error('Website activity permission required');
    const connection=links.get(value);
    if(connected(value)&&connection?.privateGranted&&privateBrowserState.get(value)!==true){savePrivateBrowser(value,true);return;}
    await openPrivateControls(value);
    if(privateBrowserState.get(value)===false){db?.prepare('DELETE FROM pilot_activity_private_browser WHERE browser=?').run(value);privateBrowserState.delete(value);}
  });
  ipcMain.handle('ask-dot:activity-install-extension',async(e,value:unknown)=>{
    authorize(e);
    if(!boardVisible()||!getStore()?.getSettings().permissions.browser||(value!=='chrome'&&value!=='edge'))throw Error('Website activity permission required');
    const url=release.storeLinks[value];if(!url)throw Error('The extension is not published for this browser.');
    await openFocusBrowserPage(value,url);
  });
  ipcMain.handle('ask-dot:activity-action',(e,value:unknown)=>{
    authorize(e);
    const current=getStore();if(!current)throw Error('Activity unavailable');
    if(value==='clear'){
      iconRevision++;attemptedIcons.clear();knownWindowsIds.clear();
      focusClock.show();closeBrowser();current.clear();db?.exec('PRAGMA wal_checkpoint(TRUNCATE)');void syncBrowser();
      intervention=undefined;smartVideo=undefined;lastBlock=undefined;
    }else if(value==='strict-unlock-start'&&current.getSettings().strictBlock&&current.getStrictVerifier()){
      strictUnlock.start();
    }else if(value==='strict-unlock-cancel'){
      strictUnlock.reset();
    }else if(value&&typeof value==='object'&&'kind' in value&&'password' in value&&
      (value.kind==='strict-enable'||value.kind==='strict-set-password'||value.kind==='strict-unlock-confirm')){
      const settings=current.getSettings();
      if(!validStrictPassword(value.password))throw Error('Use 8 to 128 characters for the Strict block password.');
      if(value.kind==='strict-enable'){
        if(settings.strictBlock)throw Error('Strict block is already enabled.');
        if(!settings.enabled||(!settings.permissions.applications&&(!settings.permissions.browser||!connected())))
          throw Error('Turn on app monitoring or connect the browser extension before enabling Strict block.');
        current.setStrictVerifier(strictPasswordVerifier(value.password));
        strictUnlock.reset();update({...settings,strictBlock:true});
      }else if(value.kind==='strict-set-password'){
        if(!settings.strictBlock||current.getStrictVerifier())throw Error('The Strict block password is already set.');
        current.setStrictVerifier(strictPasswordVerifier(value.password));
      }else{
        if(!settings.strictBlock||!strictUnlock.canTry())throw Error('Wait before trying the Strict block password again.');
        strictUnlock.delayAttempt();
        if(!strictPasswordMatches(value.password,current.getStrictVerifier()??''))throw Error('That password is incorrect.');
        update({...settings,strictBlock:false});
        current.clearStrictVerifier();strictUnlock.reset();
      }
    }else if(value==='revoke'){
      if(current.getSettings().strictBlock)throw Error('Turn off Strict block first.');
      onRevokeAll();
      strictUnlock.reset();iconRevision++;
      for(const type of [...approvedBrowsers])removeBrowser(type);
      update({...current.getSettings(),strictBlock:false,enabled:false,reminders:false,blocking:false,clockSound:false,permissions:{applications:false,browser:false,sharing:'never'}});
      current.clearStrictVerifier();
    }else if(value==='resume'){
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
    const pause=()=>{paused=true;siteApprovals.cancel();stagedRules=[];stopApprovalTimer();intervention=undefined;sync();};
    const resume=()=>{paused=false;sync();};
    powerMonitor.on('suspend',pause);powerMonitor.on('resume',resume);
    powerMonitor.on('lock-screen',pause);powerMonitor.on('unlock-screen',resume);
  }).catch(()=>{});
  app.once('before-quit',()=>{try{shutdown(true);}catch{/* Quit stays available. */}});
  function restoreSettings(next:ActivitySettings|null){
    if(!next)return ()=>{};
    const rows=getStore();if(!rows)throw Error('Activity settings unavailable.');
    const before=rows.getSettings();
    if(before.strictBlock)return ()=>{};
    rows.replaceSettingsWithoutPruning({...next,strictBlock:false,enabled:false,reminders:false,blocking:false,permissions:before.permissions});
    return ()=>rows.replaceSettingsWithoutPruning(before);
  }
  return {start,disableBlocking,backupSettings:()=>getStore()?.getSettings()??null,restoreSettings,sensorOn:monitor.running,
    dailyReportData:(date:string)=>getStore()?.dailyReportData(date),
  };
}
