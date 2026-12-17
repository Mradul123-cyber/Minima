import { useEffect, useState } from 'react';
import type { ActivityAction, ActivitySnapshot } from '../core/pilot-activity-bridge';
import type { ActivitySettings } from '../core/pilot-activity';
import './ask-dot-activity.css';

const permissions = [
  ['applications', 'Observe foreground apps'],
  ['browser', 'Observe active sites via the optional extension'],
  ['restrictions', 'Enforce my focus restrictions'],
  ['reminders', 'Show local focus reminders'],
  ['personalization', 'Use activity for personalization'],
  ['shareSummary', 'Allow one-message summary sharing with Dot'],
] as const;
const days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const hour=(n:number)=>[Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':');
const minute=(s:string)=>{const [h=0,m=0]=s.split(':').map(Number);return h*60+m;};
const duration=(ms:number)=>Math.round(ms/60_000)+' min';
const inputs = [
  ['focusMinutes','Focus minutes',1,240],['breakMinutes','Break minutes',1,60],['dailyGoalMinutes','Daily study goal (min)',0,720],
  ['retentionDays','Retain days',1,90],['reminderCooldownMinutes','Reminder spacing (min)',1,120]
] as const;

export default function ActivityPanel({snapshot,refresh,settingsMode,variant}:{snapshot?:ActivitySnapshot;refresh:(s:ActivitySnapshot)=>void;settingsMode:boolean;variant?:'studio-focus'}){
  const studioFocus=variant==='studio-focus';
  const [draft,setDraft]=useState<ActivitySettings>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [confirmClear,setConfirmClear]=useState(false);
  const [showPair,setShowPair]=useState(false);
  const [extensionIds,setExtensionIds]=useState('');
  useEffect(()=>{if(!draft&&snapshot)setDraft(snapshot.settings);},[snapshot,draft]);
  async function save(){
    if(!draft||busy)return;
    setBusy(true);setError('');
    try{const s=await window.minimaAskDot.ActivitySave({...draft,permissions:studioFocus&&snapshot ? snapshot.settings.permissions : draft.permissions,excludeApps:draft.excludeApps.map(x=>x.trim().toLowerCase()).filter(Boolean),excludeSites:draft.excludeSites.map(x=>x.trim().toLowerCase()).filter(Boolean)});refresh(s);setDraft(s.settings);}
    catch{setError('Could not save. Check the rule targets and setting ranges.');}finally{setBusy(false);}
  }
  async function pair(){
    setError('');
    try{refresh(await window.minimaAskDot.ActivityPair(extensionIds));}catch{setError('Enter up to two valid browser extension IDs.');}
  }
  async function act(action:ActivityAction){
    if(busy&&action!=='emergency')return;
    setBusy(true);setError('');
    try{const s=await window.minimaAskDot.ActivityAction(action);refresh(s);setConfirmClear(false);}
    catch{setError('Minima could not complete this action.');}finally{setBusy(false);}
  }
  if(!snapshot||!draft)return <p>Activity isn’t available in this Minima profile.</p>;
  const {analytics,status}=snapshot;
  const t=analytics.today;
  const max=Math.max(...analytics.week.map(d=>d.observedMs),1);
  if(!settingsMode)return <div className="mp-activity">
    <p><strong>{snapshot.sensorOn?'Monitoring on':'Monitoring off'}</strong>{status.focus?' · Focus in progress':''}</p>
    {snapshot.notice&&<p role="status">{snapshot.notice}</p>}
    {snapshot.advice&&<p role="status">{snapshot.advice}</p>}
    <div className="mp-activity-actions">
      {!status.focus?<button type="button" className="mp-chip" disabled={busy} onClick={()=>void act('start')}>Start {snapshot.settings.focusMinutes}-min focus</button>:<>
        <button type="button" className="mp-chip" onClick={()=>void act(status.breakUntil?'resume':'break')}>{status.breakUntil?'End break':'Take a break'}</button>
        {snapshot.settings.intervention==='focused'&&snapshot.settings.permissions.restrictions&&<button type="button" className="mp-chip" onClick={()=>void act('override')}>Allow distractions temporarily</button>}
        <button type="button" className="mp-chip" onClick={()=>void act('emergency')}>End focus & lift restrictions</button>
      </>}
    </div>
    <div className="mp-activity-grid">
      {[['Device active',t.observedMs],['Productive',t.productiveMs],['Distracting',t.distractingMs],['Focus-session time',t.studyMs]].map(([name,value])=><div key={name}><small>{name}</small><strong>{duration(Number(value))}</strong></div>)}
    </div>
    <p>Device activity is observed automatically. Focus time counts only sessions you start, excluding breaks; it does not prove you studied every minute.</p>
    <p>{t.interruptions} recorded interruptions · {t.switches} switches · Goal: {duration(t.studyMs)} / {duration(analytics.dailyGoalMs)}</p>
    <h3>Last 7 days</h3>
    {analytics.week.map(day=><div className="mp-activity-bar" key={day.date}><span>{day.date.slice(5)}</span><meter aria-label={day.date+' active minutes'} min={0} max={max} value={day.observedMs}/><span title={duration(day.productiveMs)+' productive · '+duration(day.distractingMs)+' distracting'}>{duration(day.observedMs)}</span></div>)}
    <h3>App & site use</h3>
    {analytics.usage.length?analytics.usage.slice(0,25).map((u,i)=><div className="mp-activity-row" key={u.kind+u.target+i}><span>{u.target}<small> · {u.classification}</small></span><span>{duration(u.durationMs)}</span></div>):<p>No observed usage yet.</p>}
    <h3>Focus history</h3>
    {analytics.focusSessions.length?analytics.focusSessions.slice(0,12).map(f=><div className="mp-activity-row" key={f.id}><span>{new Date(f.startedAt).toLocaleString()} · {f.endReason??'active'}</span><span>{duration(f.studyMs)}</span></div>):<p>No focus sessions yet.</p>}
  </div>;

  return <div className="mp-activity">
    <p>Off until you opt in. No screenshots, titles, keystrokes, or clipboard data. Activity stays on this device unless you explicitly share an aggregate for one question.</p>
    <label>Monitoring <select aria-label="Monitoring" value={draft.mode} onChange={e=>setDraft({...draft,mode:e.target.value as ActivitySettings['mode']})}>
      <option value="disabled">Disabled</option><option value="continuous">While Minima runs</option><option value="scheduled">On a schedule</option><option value="study-only">During a focus session</option>
    </select></label>
    <label>Intervention <select aria-label="Intervention" value={draft.intervention} onChange={e=>setDraft({...draft,intervention:e.target.value as ActivitySettings['intervention']})}>
      <option value="passive">Passive</option><option value="gentle">Gentle</option><option value="focused">Focused</option><option value="strict">Strict</option>
    </select></label>
    {!studioFocus&&<><h3>Permissions</h3>
    {permissions.map(([key,label])=><label className="mp-activity-permission" key={key}><input type="checkbox" checked={draft.permissions[key]} onChange={e=>setDraft({...draft,permissions:{...draft.permissions,[key]:e.target.checked}})}/>{label}</label>)}</>}
    {draft.mode==='scheduled'&&<fieldset><legend>Monitoring schedule (local time)</legend>
      {draft.schedules.map((s,i)=><div className="mp-activity-rule" key={i}>{days.map((d,n)=><label key={d}><input type="checkbox" checked={s.days.includes(n)} onChange={e=>setDraft({...draft,schedules:draft.schedules.map((v,j)=>j===i?{...s,days:e.target.checked?[...s.days,n]:s.days.filter(x=>x!==n)}:v)})}/>{d}</label>)}
      <label>From <input type="time" value={hour(s.startMinute)} onChange={e=>setDraft({...draft,schedules:draft.schedules.map((v,j)=>j===i?{...s,startMinute:minute(e.target.value)}:v)})}/></label>
      <label>Until <input type="time" value={hour(s.endMinute)} onChange={e=>setDraft({...draft,schedules:draft.schedules.map((v,j)=>j===i?{...s,endMinute:minute(e.target.value)}:v)})}/></label>
      <button type="button" className="mp-chip" onClick={()=>setDraft({...draft,schedules:draft.schedules.filter((_,j)=>j!==i)})}>Remove schedule</button></div>)}
      <button type="button" className="mp-chip" onClick={()=>setDraft({...draft,schedules:[...draft.schedules,{days:[1,2,3,4,5],startMinute:540,endMinute:1020}]})}>Add schedule</button>
    </fieldset>}
    <div className="mp-activity-grid">{inputs.map(([k,label,min,max])=><label key={k}>{label}<input type="number" min={min} max={max} value={draft[k]} onChange={e=>setDraft({...draft,[k]:Number(e.target.value)})}/></label>)}</div>
    <label>Excluded apps <input placeholder="example.exe, other.exe" value={draft.excludeApps.join(',')} onChange={e=>setDraft({...draft,excludeApps:e.target.value.split(',')})}/></label>
    <label>Excluded sites <input placeholder="example.org, other.org" value={draft.excludeSites.join(',')} onChange={e=>setDraft({...draft,excludeSites:e.target.value.split(',')})}/></label>
    <fieldset><legend>Classifications and explicit restrictions</legend>
      <p>Only a distracting rule marked Restrict can be blocked. For an app restriction, enter the full executable path. For sites use a domain, or a category such as youtube.com/shorts.</p>
      {draft.rules.map((r,i)=><div className="mp-activity-rule" key={r.id}>
        <select aria-label="Rule type" value={r.kind} onChange={e=>setDraft({...draft,rules:draft.rules.map((v,j)=>j===i?{...r,kind:e.target.value as typeof r.kind}:v)})}><option value="app">App</option><option value="site">Site</option></select>
        <input aria-label="Rule target" value={r.target} onChange={e=>setDraft({...draft,rules:draft.rules.map((v,j)=>j===i?{...r,target:e.target.value}:v)})}/>
        <select aria-label="Classification" value={r.classification} onChange={e=>setDraft({...draft,rules:draft.rules.map((v,j)=>j===i?{...r,classification:e.target.value as typeof r.classification}:v)})}>
          {['productive','distracting','neutral','uncertain'].map(k=><option key={k}>{k}</option>)}
        </select>
        <select aria-label="Restriction" value={r.restriction} onChange={e=>setDraft({...draft,rules:draft.rules.map((v,j)=>j===i?{...r,restriction:e.target.value as typeof r.restriction}:v)})}>
          <option value="none">No restriction</option><option value="allow">Exception</option><option value="restrict">Restrict</option>
        </select>
        <button type="button" className="mp-chip" onClick={()=>setDraft({...draft,rules:draft.rules.filter((_,j)=>j!==i)})}>Remove rule</button>
      </div>)}
      <button type="button" className="mp-chip" onClick={()=>setDraft({...draft,rules:[...draft.rules,{id:crypto.randomUUID(),kind:'site',target:'',classification:'uncertain',restriction:'none'}]})}>Add rule</button>
    </fieldset>
    <div className="mp-activity-actions"><button type="button" className="mp-chip" disabled={busy} onClick={()=>void save()}>Apply settings</button>
    <button type="button" className="mp-chip" onClick={()=>setDraft(snapshot.settings)}>Reset unsaved changes</button></div>
    {snapshot.settings.permissions.browser&&<details><summary>Browser extension pairing</summary><p>Load the Minima Focus extension in Chrome or Edge. Keep private-window access off. Pair in extension settings.</p>
      {snapshot.browserPairing&&<><label>Extension IDs <input placeholder={snapshot.browserPairing.extensionIds.join(', ')||'Paste ID from browser extensions'} value={extensionIds} onChange={e=>setExtensionIds(e.target.value)}/></label><button type="button" className="mp-chip" onClick={()=>void pair()}>Apply extension IDs</button><button type="button" className="mp-chip" onClick={()=>setShowPair(!showPair)}>{showPair?'Hide pairing code':'Show pairing code'}</button>
      {showPair&&<p><code>{snapshot.browserPairing.secret}</code> (port {snapshot.browserPairing.port})</p>}</>}
    </details>}
    <hr/>
    {confirmClear?<div className="mp-activity-actions"><button type="button" className="mp-chip" disabled={busy} onClick={()=>void act('clear')}>Confirm clear all activity</button><button type="button" className="mp-chip" onClick={()=>setConfirmClear(false)}>Cancel</button></div>:<button type="button" className="mp-chip" onClick={()=>setConfirmClear(true)}>Clear activity history…</button>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}
