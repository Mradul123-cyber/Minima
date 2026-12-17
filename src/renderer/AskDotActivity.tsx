import { Activity, AppWindow, Bell, Globe2, LockKeyhole, Plus, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ActivitySnapshot } from '../core/pilot-activity-bridge';
import { smartActivitySite as supportsSmart } from '../core/pilot-activity';
import type { ActivitySettings } from '../core/pilot-activity';
import StudioActivityReport from './StudioActivityReport';
import './ask-dot-activity.css';

type Props = {
  snapshot?: ActivitySnapshot;
  refresh: (snapshot: ActivitySnapshot) => void;
  settingsMode: boolean;
  onOpenFocus?: () => void;
  onOpenConnections?: () => void;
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

export default function ActivityPanel({snapshot,refresh,settingsMode,onOpenFocus,onOpenConnections}: Props) {
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [permissionsOpen,setPermissionsOpen]=useState(false);
  const [allowApps,setAllowApps]=useState(false);
  const [allowSites,setAllowSites]=useState(false);
  const [editing,setEditing]=useState(false);
  const [entry,setEntry]=useState<{kind:Rule['kind'];target:string;mode:Rule['mode']}>({kind:'site',target:'',mode:'always'});
  const settings=snapshot?.settings;
  async function save(next: ActivitySettings) {
    if(busy)return false;
    setBusy(true);setError('');
    try {refresh(await window.minimaAskDot.ActivitySave(next));return true;}
    catch {setError('Could not save the change. Check the entry and try again.');return false;}
    finally {setBusy(false);}
  }
  if(!snapshot||!settings)return <p className="activity-footnote">Loading local activity settings…</p>;
  if(!settingsMode)return <div className="mp-activity">
    <StudioActivityReport snapshot={snapshot} busy={busy} editGoal={dailyGoalMinutes=>save({...settings,dailyGoalMinutes})} onOpenFocus={onOpenFocus}/>
    {error&&<p role="alert">{error}</p>}
  </div>;
  if(!supportsActivitySettings(settings))return <ActivityRestartNotice/>;
  const hasPermission=settings.permissions.applications||settings.permissions.browser;
  const paired=(snapshot.browserPairing?.extensionIds.length??0)>0;
  const mayAddSmart=entry.kind==='site'&&supportsSmart(entry.target);
  return <div className="mp-activity activity-focus">
    <section className="activity-focus-section" aria-label="Monitoring">
      <Row icon={<Activity/>} label="Activity monitoring" detail="Track active apps and websites continuously when you allow access.">
        <Switch label="Activity monitoring" value={settings.enabled} busy={busy} change={value=>{
          if(value&&!hasPermission){setPermissionsOpen(true);return;}
          setPermissionsOpen(false);void save({...settings,enabled:value});
        }}/>
      </Row>
      {permissionsOpen&&<div className="activity-details activity-opt-in" role="group" aria-label="Choose what to track">
        <strong>Choose what Minima can track</strong>
        <p className="activity-footnote">Activity history stays on this device. Private browsing is excluded.</p>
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
      {settings.enabled&&settings.permissions.browser&&!paired&&<p className="activity-footnote">To track websites, <button type="button" className="activity-text-button" onClick={onOpenConnections}>pair your browser in Connections</button>.</p>}
      <Row icon={<Bell/>} label="Distraction reminders" detail="Remind after 2 minutes of continuous distraction and every 10 minutes after that.">
        <Switch label="Distraction reminders" value={settings.reminders} busy={busy} change={value=>void save({...settings,reminders:value})}/>
      </Row>
      <Row icon={<LockKeyhole/>} label="Block distractions" detail="Block confirmed distractions immediately while monitoring is on.">
        <Switch label="Block distractions" value={settings.blocking} busy={busy} change={value=>void save({...settings,blocking:value})}/>
      </Row>
    </section>
    <section className="activity-focus-section">
      <div className="activity-section-top"><h2 className="activity-heading activity-heading-accent">Manage distractions</h2>
        {!editing&&<button type="button" className="activity-button" disabled={busy||settings.rules.length>=200} onClick={()=>setEditing(true)}><Plus/>Add distraction</button>}
      </div>
      <p className="activity-footnote">Only your list can trigger reminders or blocks. YouTube Smart monitoring checks the video title and channel on this device and leaves uncertain videos alone.</p>
      {settings.rules.map(rule=><div className="activity-setting-row activity-rule" key={rule.id}>
        <div className="activity-setting-label">{rule.kind==='app'?<AppWindow/>:<Globe2/>}<strong>{rule.target}</strong></div>
        <div className="activity-setting-control">
          {rule.kind==='site'&&supportsSmart(rule.target)?<select aria-label={rule.target+' distraction mode'} value={rule.mode} disabled={busy} onChange={event=>{
            const mode=event.currentTarget.value as Rule['mode'];
            void save({...settings,rules:settings.rules.map(item=>item.id===rule.id?{...item,mode}:item)});
          }}><option value="always">Always distracting</option><option value="smart">Smart monitoring</option></select>:<span className="activity-badge">Always distracting</span>}
          <button type="button" className="activity-icon-button" disabled={busy} aria-label={'Remove '+rule.target} onClick={()=>void save({...settings,rules:settings.rules.filter(item=>item.id!==rule.id)})}><X/></button>
        </div>
      </div>)}
      {!settings.rules.length&&!editing&&<p className="activity-footnote">No distractions added yet.</p>}
      {editing&&<form className="activity-details activity-opt-in" onSubmit={event=>{
        event.preventDefault();const target=entry.target.trim();
        if(!target||settings.rules.some(rule=>rule.kind===entry.kind&&rule.target.toLowerCase()===target.toLowerCase())){
          setError(target?'This distraction is already on your list.':'Enter an app or a website.');return;
        }
        void save({...settings,rules:[...settings.rules,{...entry,target,id:crypto.randomUUID(),mode:mayAddSmart?entry.mode:'always'}]}).then(ok=>{
          if(ok){setEditing(false);setEntry({kind:'site',target:'',mode:'always'});}
        });
      }}>
        <div className="activity-actions">
          <select aria-label="Distraction type" value={entry.kind} onChange={event=>setEntry({kind:event.currentTarget.value as Rule['kind'],target:'',mode:'always'})}><option value="site">Website</option><option value="app">App</option></select>
          <input required aria-label="Distraction target" value={entry.target} maxLength={250} placeholder={entry.kind==='app'?'App executable or full path':'Website domain'} onChange={event=>setEntry({...entry,target:event.currentTarget.value})}/>
          {mayAddSmart&&<select aria-label="Distraction mode" value={entry.mode} onChange={event=>setEntry({...entry,mode:event.currentTarget.value as Rule['mode']})}><option value="always">Always distracting</option><option value="smart">Smart monitoring</option></select>}
        </div>
        <div className="activity-actions">
          <button className="activity-button studio-primary" type="submit" disabled={busy}>Save distraction</button>
          <button className="activity-button" type="button" onClick={()=>{setEditing(false);setError('');}}>Cancel</button>
        </div>
        {entry.kind==='app'&&<p className="activity-footnote">Use a full executable path to block an app. An executable name alone is enough for reminders.</p>}
      </form>}
    </section>
    {!settings.enabled&&<p className="activity-footnote"><ShieldCheck size={14} aria-hidden="true"/> Monitoring is off. Your distraction list is kept locally.</p>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}
