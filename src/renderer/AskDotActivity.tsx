import { Activity, Bell, LockKeyhole, Plus, ShieldCheck, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ActivityAction, ActivitySnapshot } from '../core/pilot-activity-bridge';
import { activityListConflict,smartActivitySite as supportsSmart } from '../core/pilot-activity';
import type { ActivitySettings } from '../core/pilot-activity';
import ActivityIdentityIcon from './ActivityIdentityIcon';
import {BrowserConnectionActions} from './BrowserConnectionActions';
import FocusAppPicker from './FocusAppPicker';
import FocusClassificationSites from './FocusClassificationSites';
import { activityIdentity,type ActivityPng } from '../core/activity-identity';
import StudioActivityReport from './StudioActivityReport';
import './ask-dot-activity.css';

type Props = {
  snapshot?: ActivitySnapshot;
  refresh: (snapshot: ActivitySnapshot) => void;
  settingsMode: boolean;
  onOpenWebsiteAccess?: () => void;
};

export function supportsActivitySettings(settings?: ActivitySettings) {
  return typeof settings?.enabled==='boolean' && typeof settings?.reminders==='boolean' &&
    typeof settings?.blocking==='boolean' &&
    ['never','ask','always'].includes(settings.permissions?.sharing);
}

export function ActivityRestartNotice() {
  return <div className="studio-note" role="status">
    <p>This window is connected to an older Minima process. Quit Minima Board from the Windows system tray, then reopen Minima Private Board. Closing the window or refreshing it does not quit Minima.</p>
  </div>;
}

type Rule = ActivitySettings['rules'][number];

function Row({label, detail, icon, children}: {label: string; detail: string; icon: ReactNode; children: ReactNode}) {
  return <div className="activity-setting-row"><div className="activity-setting-label">{icon}<div><strong>{label}</strong><small>{detail}</small></div></div>
    <div className="activity-setting-control">{children}</div></div>;
}
function Switch({label, value, busy, change}: {label: string; value: boolean; busy: boolean; change: (value: boolean) => void}) {
  return <label className="studio-switch"><input type="checkbox" role="switch" aria-label={label} checked={value} disabled={busy}
    onChange={event=>change(event.currentTarget.checked)}/><span aria-hidden="true"/></label>;
}

export default function ActivityPanel({snapshot,refresh,settingsMode,onOpenWebsiteAccess}: Props) {
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [now,setNow]=useState(Date.now);
  const [strictSetup,setStrictSetup]=useState(false);
  const unlockAt=snapshot?.strictBudget?.unlockAt;
  const approval=snapshot?.sitePermissionRequest;
  const expiresAt=approval?.state==='pending'||approval?.state==='confirm'?approval.expiresAt:undefined;
  useEffect(()=>{
    if(!unlockAt&&!expiresAt)return;
    const tick=()=>setNow(Date.now());tick();
    const timer=window.setInterval(tick,unlockAt?250:1000);
    return ()=>window.clearInterval(timer);
  },[unlockAt,expiresAt]);
  async function unlock(action:ActivityAction){
    setBusy(true);setError('');
    try{refresh(await window.minimaAskDot.ActivityAction(action));return true;}
    catch(error){
      const message=error instanceof Error?error.message:'';
      const expected=['That password is incorrect.','Wait before trying the Strict block password again.','Use 8 to 128 characters for the Strict block password.','Turn on app monitoring or connect the browser extension before enabling Strict block.'];
      setError(expected.find(value=>message.endsWith(value))??'Could not change Strict block. Please try again.');
      return false;
    }
    finally{setBusy(false);}
  }
  const [permissionsOpen,setPermissionsOpen]=useState(false);
  const [monitoringLockedHint,setMonitoringLockedHint]=useState(false);
  const [allowApps,setAllowApps]=useState(false);
  const [allowSites,setAllowSites]=useState(false);
  const [editing,setEditing]=useState(false);
  const [appPicker,setAppPicker]=useState(false);
  const addDistraction=useRef<HTMLButtonElement>(null);
  const distractionTarget=useRef<HTMLInputElement>(null);
  const batchTarget=useRef<HTMLTextAreaElement>(null);
  const [batch,setBatch]=useState(false);
  useLayoutEffect(()=>{if(editing)(batch?batchTarget.current:distractionTarget.current)?.focus();},[editing,batch]);
  const [entry,setEntry]=useState<{kind:Rule['kind'];target:string;mode:Rule['mode']}>({kind:'site',target:'',mode:'always'});
  const settings=snapshot?.settings;
  const [ruleIcons,setRuleIcons]=useState<Record<string,ActivityPng>>({});
  const iconKey=JSON.stringify(settings?.rules.filter(rule=>rule.kind==='app').map(rule=>[rule.id,rule.target])??[]);
  useEffect(()=>{
    if(!settingsMode||iconKey==='[]'||!window.minimaAskDot.ActivityRuleIcons)return;
    let live=true;
    void window.minimaAskDot.ActivityRuleIcons().then(icons=>{if(live)setRuleIcons(icons);}).catch(()=>{if(live)setRuleIcons({});});
    return ()=>{live=false;};
  },[settingsMode,iconKey]);
  async function save(next: ActivitySettings) {
    if(busy)return false;
    const conflict=settings&&activityListConflict(settings,next);
    if(conflict){setError(conflict);return false;}
    setBusy(true);setError('');
    try {refresh(await window.minimaAskDot.ActivitySave(next));return true;}
    catch (error) {
      const msg=error instanceof Error?error.message:'';
      const known=['Connect the browser extension and allow website activity before adding sites.','Finish the current browser approval first.','Use up to 20 new public website domains that are not on the Never track list.','Could not start browser approval.','Turn off Strict block before pausing monitoring or loosening distraction rules.','Turn on app monitoring or connect the browser extension before enabling Strict block.'];
      const conflictHint=msg.match(/(?:Turn off Strict block first\. Then remove|Remove) .+ from (?:Never track|Manage distractions) before adding it to (?:Manage distractions|Never track)\.$/u)?.[0];
      setError(conflictHint??known.find(value=>msg.endsWith(value))??'Could not save the change. Check the entry and try again.');return false;
    }
    finally {setBusy(false);}
  }
  async function changeCatalogSites(ids:string[], dismiss=false){
    if(busy)return false;
    setBusy(true);setError('');
    try{
      refresh(await (dismiss?window.minimaAskDot.ActivityDismissClassificationSite(ids):window.minimaAskDot.ActivityReviewClassificationSites(ids)));
      return true;
    }catch(error){
      const message=error instanceof Error?error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/u,''):'';
      setError(message||'Could not update these websites. Try again.');
      return false;
    }finally{setBusy(false);}
  }
  function closeAppPicker(){
    setAppPicker(false);setEditing(false);setBatch(false);setEntry({kind:'site',target:'',mode:'always'});setError('');
    window.requestAnimationFrame(()=>addDistraction.current?.focus());
  }
  if(!snapshot||!settings)return <p className="activity-footnote">Loading local activity settings…</p>;
  if(!settingsMode)return <div className="mp-activity">
    <StudioActivityReport snapshot={snapshot} busy={busy} editGoal={dailyGoalMinutes=>save({...settings,dailyGoalMinutes})}
      classify={typeof window.minimaAskDot.ActivityClassify==='function'&&snapshot.classificationLabels?async items=>{refresh(await window.minimaAskDot.ActivityClassify(items));}:undefined}/>
    {error&&<p role="alert">{error}</p>}
  </div>;
  if(!supportsActivitySettings(settings))return <ActivityRestartNotice/>;
  const hasPermission=settings.permissions.applications||settings.permissions.browser;
  const browserConnected=snapshot.browserConnection?.chrome==='connected'||snapshot.browserConnection?.edge==='connected';
  const request=snapshot.sitePermissionRequest;
  const locallyExpired=expiresAt!==undefined&&now>=expiresAt;
  const approvalPending=!locallyExpired&&(request?.state==='pending'||request?.state==='confirm');
  const browserName=request?.browser==='edge'?'Edge':request?.browser==='chrome'?'Chrome':'your browser';
  const mayAddSmart=entry.kind==='site'&&supportsSmart(entry.target);
  return <div className="mp-activity activity-focus">
    <section className="activity-focus-section" aria-label="Monitoring">
      <Row icon={<Activity/>} label="Activity monitoring" detail="Track active apps and websites continuously when you allow access.">
        {settings.strictBlock&&monitoringLockedHint&&<span className="studio-switch-hint" role="alert">Turn off Strict block first.</span>}
        <Switch label="Activity monitoring" value={settings.enabled} busy={busy} change={value=>{
          if(!value&&settings.strictBlock){setError('');setMonitoringLockedHint(true);return;}
          setMonitoringLockedHint(false);
          if(value&&!hasPermission){setPermissionsOpen(true);return;}
          setPermissionsOpen(false);void save({...settings,enabled:value});
        }}/>
      </Row>
      {permissionsOpen&&<div className="activity-details activity-opt-in" role="group" aria-label="Choose what to track">
        <strong>Choose what Minima can track</strong>
        <p className="activity-footnote">Activity history stays on this device. Private windows are off by default.</p>
        <div className="activity-actions">
          <label><input type="checkbox" checked={allowApps} onChange={e=>setAllowApps(e.currentTarget.checked)}/> App activity</label>
          <label><input type="checkbox" checked={allowSites} onChange={e=>setAllowSites(e.currentTarget.checked)}/> Website activity</label>
        </div>
        <div className="activity-actions">
          <button type="button" className="activity-button studio-primary" disabled={busy||(!allowApps&&!allowSites)} onClick={()=>void save({
            ...settings,enabled:true,permissions:{...settings.permissions,applications:allowApps,browser:allowSites},
          }).then(ok=>{if(ok)setPermissionsOpen(false);})}>Allow selected and turn on</button>
          <button type="button" className="activity-button" onClick={()=>setPermissionsOpen(false)}>Cancel</button>
        </div>
      </div>}
      {settings.permissions.browser&&!browserConnected&&<div className="activity-details activity-opt-in">
        <BrowserConnectionActions snapshot={snapshot}/>
        <button type="button" className="activity-text-button" onClick={onOpenWebsiteAccess}>Manage website access</button>
      </div>}
      <Row icon={settings.strictBlock?<LockKeyhole/>:<Bell/>} label="Distraction reminders" detail={settings.strictBlock?"Locked while Strict block is on. Only the daily timer is shown.":"After 2 minutes of continuous distraction, sound an alarm for 10 seconds, then restart the timer."}>
        <Switch label="Distraction reminders" value={!settings.strictBlock&&settings.reminders} busy={busy||settings.strictBlock===true} change={value=>void save({...settings,reminders:value})}/>
      </Row>
      {(settings.reminders||settings.blocking||settings.strictBlock)&&<Row icon={<Bell/>} label="Clock tick sound" detail="Play a soft tick during the countdown. The reminder alarm is separate.">
        <Switch label="Clock tick sound" value={settings.clockSound===true} busy={busy} change={value=>void save({...settings,clockSound:value})}/>
      </Row>}
      <Row icon={<LockKeyhole/>} label="Block distractions" detail="Block confirmed distractions immediately while monitoring is on.">
        <Switch label="Block distractions" value={settings.blocking} busy={busy} change={value=>void save({...settings,blocking:value})}/>
      </Row>
      <Row icon={<ShieldCheck/>} label="Strict block" detail={settings.strictBlock
        ? Math.ceil((snapshot.strictBudget?.remainingMs??0)/60_000)+' min left across distracting apps and websites. Resets at midnight.'
        : 'One shared 30-minute daily limit for distracting apps and websites.'}>
        <Switch label="Strict block" value={settings.strictBlock===true} busy={busy} change={on=>{
          setError('');setMonitoringLockedHint(false);
          if(on||!snapshot.strictBudget?.passwordSet){setStrictSetup(true);return;}
          if(!unlockAt)void unlock('strict-unlock-start');
        }}/>
      </Row>
      {strictSetup&&(!settings.strictBlock||!snapshot.strictBudget?.passwordSet)&&<form className="activity-details activity-opt-in" aria-label="Set Strict block password" onSubmit={event=>{
        event.preventDefault();
        const form=event.currentTarget,data=new FormData(form);
        const password=String(data.get('password')??'');
        if(password!==data.get('confirmPassword')){setError('The passwords don’t match.');return;}
        form.reset();
        void unlock({kind:settings.strictBlock?'strict-set-password':'strict-enable',password}).then(ok=>{if(ok)setStrictSetup(false);});
      }}>
        <p className="activity-footnote">Set a local password to turn Strict block off after the one-minute wait.</p>
        <div className="activity-actions">
          <input name="password" type="password" autoComplete="new-password" aria-label="New Strict block password" placeholder="Password (8+ characters)" required minLength={8} maxLength={128}/>
          <input name="confirmPassword" type="password" autoComplete="new-password" aria-label="Confirm Strict block password" placeholder="Confirm password" required minLength={8} maxLength={128}/>
        </div>
        <div className="activity-actions">
          <button type="submit" className="activity-button studio-primary" disabled={busy}>{settings.strictBlock?'Save password':'Enable Strict block'}</button>
          <button type="button" className="activity-button" disabled={busy} onClick={()=>{setStrictSetup(false);setError('');}}>Cancel</button>
        </div>
      </form>}
      {settings.strictBlock&&unlockAt&&<form className="activity-details activity-opt-in" aria-label="Turn off Strict block" onSubmit={event=>{
        event.preventDefault();if(now<unlockAt||busy)return;
        const form=event.currentTarget,password=String(new FormData(form).get('password')??'');form.reset();
        void unlock({kind:'strict-unlock-confirm',password});
      }}>
        <p className="activity-footnote">{now<unlockAt?'Wait '+Math.ceil((unlockAt-now)/1000)+'s before entering your password.':'Enter your password to turn off Strict block.'}</p>
        <div className="activity-actions">
          {now>=unlockAt&&<><input name="password" type="password" autoComplete="current-password" aria-label="Strict block password" placeholder="Password" required minLength={8} maxLength={128}/>
          <button type="submit" className="activity-button" disabled={busy}>Turn off Strict block</button></>}
          <button type="button" className="activity-button" disabled={busy} onClick={()=>void unlock('strict-unlock-cancel')}>Keep it on</button>
        </div>
      </form>}
    </section>
    <section className="activity-focus-section">
      <div className="activity-section-top"><h2 className="activity-heading activity-heading-accent">Manage distractions</h2>
        {!editing&&<button ref={addDistraction} type="button" className="activity-button" disabled={busy||approvalPending||settings.rules.length>=200} onClick={()=>setEditing(true)}><Plus/>Add distraction</button>}
      </div>
      {settings.strictBlock&&<p className="activity-footnote activity-lock-note">
        <span className="activity-lock-mark" aria-hidden="true"><LockKeyhole size={14}/></span><span>Turn off Strict block to edit or remove distractions. You can still add apps and sites.</span>
      </p>}
      {snapshot.pendingClassificationSites&&<FocusClassificationSites sites={snapshot.pendingClassificationSites} siteIcons={snapshot.siteIcons}
        busy={busy||approvalPending} canReview={settings.permissions.browser&&browserConnected} strict={settings.strictBlock===true}
        error={error} onReview={changeCatalogSites} onRemove={ids=>changeCatalogSites(ids,true)}/>}
      {settings.rules.map(rule=>{
        const identity=activityIdentity(rule.kind,rule.target);
        const png=rule.kind==='app'?ruleIcons[rule.id]??(identity.resource?snapshot.appIcons?.[identity.resource]:undefined)
          : identity.resource?snapshot.siteIcons?.[identity.resource]:undefined;
        return <div className="activity-setting-row activity-rule" key={rule.id}>
        <div className="activity-setting-label"><ActivityIdentityIcon icon={identity.icon} png={png} resource={identity.resource}/><strong>{rule.kind==='app'?(rule.label??activityIdentity('app',rule.target).name):rule.target}</strong></div>
        <div className="activity-setting-control">
          {rule.kind==='site'&&supportsSmart(rule.target)?<select aria-label={rule.target+' distraction mode'} value={rule.mode} disabled={busy||settings.strictBlock} onChange={event=>{
            const mode=event.currentTarget.value as Rule['mode'];
            void save({...settings,rules:settings.rules.map(item=>item.id===rule.id?{...item,mode}:item)});
          }}><option value="always">Always distracting</option><option value="smart">Smart monitoring</option></select>:<span className="activity-badge">Always distracting</span>}
          {rule.kind==='site'&&settings.permissions.browser&&browserConnected&&<button type="button" className="activity-icon-button"
            aria-label={'Review browser access for '+rule.target} title="Review browser access" disabled={busy||approvalPending} onClick={()=>{
              setError('');setBusy(true);
              void window.minimaAskDot.ActivityReviewSite(rule.id).then(refresh).catch(()=>setError('Could not start browser approval.')).finally(()=>setBusy(false));
            }}><ShieldCheck/></button>}
          {!settings.strictBlock&&<button type="button" className="activity-icon-button" disabled={busy} aria-label={'Remove '+rule.target} onClick={()=>void save({...settings,rules:settings.rules.filter(item=>item.id!==rule.id)})}><X/></button>}
        </div>
      </div>;})}
      {request&&request.state!=='complete'&&<div className="activity-actions">
        <p className="activity-footnote" role="status">
          {approvalPending&&request.state==='pending'&&'Checking existing website access.'}
          {approvalPending&&request.state==='confirm'&&'Continue the approval in '+browserName+'.'}
          {(locallyExpired||request.state==='expired')&&'Approval expired. Start a new review to try again.'}
          {request.state==='cancelled'&&'Approval closed. Start a new review when ready.'}
        </p>
        {approvalPending&&<button type="button" className="activity-button" disabled={busy} onClick={()=>{
          setBusy(true);setError('');
          void window.minimaAskDot.ActivityCancelSiteReview().then(refresh).catch(()=>setError('Could not cancel the review.')).finally(()=>setBusy(false));
        }}>Cancel review</button>}
      </div>}
      {appPicker&&<FocusAppPicker alreadyAdded={settings.rules.filter(rule=>rule.kind==='app').map(rule=>rule.target)}
        capacity={200-settings.rules.length} busy={busy} error={error} onClose={closeAppPicker} onAdd={choices=>{
          void save({...settings,rules:[...settings.rules,...choices.map(choice=>({
            id:crypto.randomUUID(),kind:'app' as const,target:choice.path,label:choice.name,mode:'always' as const,
          }))]}).then(ok=>{if(ok)closeAppPicker();});
        }}/>}
      {editing&&!appPicker&&<form className="activity-details activity-opt-in" onSubmit={event=>{
        event.preventDefault();
        const targets=batch?[...new Set(entry.target.split(/[\n,]+/u).map(target=>target.trim()).filter(Boolean))]:[entry.target.trim()];
        if(!targets.length||!targets[0]||targets.length>20||targets.some(target=>target.length>250)||settings.rules.length+targets.length>200){
          setError(batch?'Enter up to 20 websites, one per line.':'Enter an app or a website.');return;
        }
        if(targets.some(target=>settings.rules.some(rule=>rule.kind===entry.kind&&rule.target.toLowerCase()===target.toLowerCase()))){
          setError('A distraction is already on your list.');return;
        }
        void save({...settings,rules:[...settings.rules,...targets.map(target=>({
          ...entry,target,id:crypto.randomUUID(),mode:!batch&&mayAddSmart?entry.mode:'always' as const,
        }))]}).then(ok=>{
          if(ok){setEditing(false);setBatch(false);setEntry({kind:'site',target:'',mode:'always'});}
        });
      }}>
        <div className="activity-actions">
          <select aria-label="Distraction type" value={batch?'batch':entry.kind} onChange={event=>{
            const value=event.currentTarget.value;
            if(value==='app'){setError('');setAppPicker(true);return;}
            setBatch(value==='batch');
            setEntry({kind:'site',target:'',mode:'always'});
          }}><option value="site">Website</option><option value="batch">Multiple websites</option><option value="app">App</option></select>
          {batch?<textarea className="activity-batch-input" ref={batchTarget} required aria-label="Website list" rows={4} maxLength={5020}
            value={entry.target} placeholder="One website per line" onChange={event=>setEntry({...entry,target:event.currentTarget.value})}/>:
            <input ref={distractionTarget} required aria-label="Distraction target" value={entry.target} maxLength={250} placeholder="Website domain" onChange={event=>setEntry({...entry,target:event.currentTarget.value})}/>}
          {!batch&&mayAddSmart&&<select aria-label="Distraction mode" value={entry.mode} onChange={event=>setEntry({...entry,mode:event.currentTarget.value as Rule['mode']})}><option value="always">Always distracting</option><option value="smart">Smart monitoring</option></select>}
        </div>
        <div className="activity-actions">
          <button className="activity-button studio-primary" type="submit" disabled={busy}>{batch?'Review websites in browser':'Save distraction'}</button>
          <button className="activity-button" type="button" onClick={()=>{setEditing(false);setBatch(false);setEntry({kind:'site',target:'',mode:'always'});setError('');}}>Cancel</button>
        </div>
      </form>}
    </section>
    {!settings.enabled&&<p className="activity-footnote"><ShieldCheck size={14} aria-hidden="true"/> Monitoring is off. Your distraction list is kept locally.</p>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}
