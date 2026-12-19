import { Activity, ChevronDown, ChevronLeft, ChevronRight, Clock3, Layers, Timer, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { activityIdentity } from '../core/activity-identity';
import ActivityIdentityIcon from './ActivityIdentityIcon';
import { deriveActivityReport, normalizeActivityReport } from '../core/activity-analytics';
import type { ActivityRange } from '../core/activity-analytics';
import type { UsageGroup, UsageGroupSource } from '../core/activity-usage-groups';
import type { ActivityClassificationEdit, ActivitySnapshot } from '../core/pilot-activity-bridge';

const kinds = [['productiveMs','Productive'],['distractingMs','Distracting'],['uncertainMs','Uncertain']] as const;
const labels = [['productive','Productive'],['distracting','Distracting'],['uncertain','Uncertain']] as const;
type Label=(typeof labels)[number][0];
type History={uncertainMs?:number;neutralMs?:number};
const uncertainTime=(source:History)=>(source.uncertainMs??0)+(source.neutralMs??0);
const sourceKey=(source:Pick<UsageGroupSource,'kind'|'target'|'appKey'>)=>source.kind+'|'+(source.appKey??source.target);
const ranges = [['day','Day'],['week','Week'],['month','Month']] as const;
const usagePreviewLimit = 12;
const CLASSIFICATION_BATCH_LIMIT=200;
const msMinute = 60_000;
const msHour = 60 * msMinute;
export const activityDuration = (ms:number) => {
  if (ms === 0) return '0m';
  if (ms < msMinute) return '<1m';
  const total = Math.floor(ms / msMinute);
  const h = Math.floor(total / 60), m = total % 60;
  return h ? h + 'h' + (m ? ' ' + m + 'm' : '') : m + 'm';
};
const fromDate = (date:string) => new Date(date+'T12:00:00');
const prettyDay = (date:string) => fromDate(date).toLocaleDateString(undefined,{weekday:'short'});
const fullDay = (date:string) => fromDate(date).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
const calendarWeekLabel=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric'});
const calendarMonthLabel=new Intl.DateTimeFormat(undefined,{month:'long',year:'numeric'});
const hourFormat=new Intl.DateTimeFormat(undefined,{hour:'numeric',timeZone:'UTC'});
const peakHourLabel=(hour:number)=>hourFormat.formatRange(new Date(Date.UTC(2026,0,1,hour)),new Date(Date.UTC(2026,0,1,hour+1)));
const clamp = (n:number) => Math.max(0,Math.min(100,n));
const scaleFor = (max:number) => {
  const unit = max > 3*msHour ? msHour : max > 30*msMinute ? 30*msMinute : max > 10*msMinute ? 10*msMinute : msMinute;
  return Math.max(4*unit,Math.ceil(max/(4*unit))*4*unit);
};

export default function StudioActivityReport({snapshot,busy,editGoal,classify}:{
  snapshot:ActivitySnapshot;busy:boolean;editGoal:(minutes:number)=>Promise<boolean>;classify?:(items:ActivityClassificationEdit[])=>Promise<void>;
}){
  const [range,setRange]=useState<ActivityRange>('week');
  const [date,setDate]=useState('');
  const [goal,setGoal]=useState<string>();
  const [expanded,setExpanded]=useState<string>();
  const [allUsageOpen,setAllUsageOpen]=useState(false);
  const [bulkOpen,setBulkOpen]=useState(false);
  const [bulkSelected,setBulkSelected]=useState<Set<string>>(()=>new Set());
  const [bulkLabel,setBulkLabel]=useState<'productive'|'distracting'>('productive');
  const [savingClass,setSavingClass]=useState(false);
  const [classError,setClassError]=useState('');
  const classificationBusy=busy||savingClass;
  const classificationTrigger=useRef<HTMLButtonElement|null>(null);
  const allUsageDialog=useRef<HTMLDialogElement>(null);
  const normalized=normalizeActivityReport(snapshot.analytics,snapshot.settings?.dailyGoalMinutes);
  const {today,dailyGoalMinutes,legacy,calendarLegacy}=normalized;
  const report=deriveActivityReport(normalized,range,date);
  const {selected,totals,usage,goalMs,goalProgressMs,slots,start,end,previous,next}=report;
  const {productiveMs,distractingMs}=totals;
  const hasRecorded=selected.length>0;
  const openDay=(dayKey:string)=>{setDate(dayKey);setRange('day');};
  const progress=goalMs?Math.round(100*goalProgressMs/goalMs):0;
  const periodName=range==='day'?'daily':range==='week'?'weekly':'monthly';
  const periodTitle=range==='day'?(start===today.date?'Today':fullDay(start)):
    legacy?'Available activity history':
    range==='week'?calendarWeekLabel.formatRange(fromDate(start),fromDate(end)):calendarMonthLabel.format(fromDate(start));
  const activeDay=slots[0]?.activity;
  const categoryTime=(source:Pick<typeof totals,'productiveMs'|'distractingMs'|'uncertainMs'>,key:(typeof kinds)[number][0])=>
    key==='uncertainMs'?uncertainTime(source):source[key];
  const scale=scaleFor(Math.max(0,...(range==='day'&&activeDay?kinds.map(([key])=>categoryTime(activeDay,key)):selected.map(d=>d.observedMs))));
  const detail=range==='day'?snapshot.analytics?.periodDetails?.byDay?.[start]:
    range==='week'?snapshot.analytics?.calendar?.weeks?.[start]:snapshot.analytics?.calendar?.months?.[start];
  const groups:UsageGroup[]=Array.isArray(detail?.usageGroups)?detail.usageGroups:usage.map(source=>{
    const id=source.kind+'|'+(source.appKey??source.target);
    const name=source.appLabel??activityIdentity(source.kind,source.target).name;
    return {...source,id,name,sources:[{...source,id,name}]};
  });
  function currentLabel(source:UsageGroupSource):Label{
    const label=snapshot.classificationLabels?.[sourceKey(source)];
    if(label)return label;
    const uncertain=uncertainTime(source);
    if(!source.productiveMs&&!source.distractingMs)return 'uncertain';
    if(uncertain>=Math.max(source.productiveMs??0,source.distractingMs??0))return 'uncertain';
    return (source.productiveMs??0)>=(source.distractingMs??0)?'productive':'distracting';
  }
  const sources=[...new Map(groups.flatMap(group=>group.sources).map(item=>[sourceKey(item),item])).values()];
  const uncertainSources=classify?sources.filter(source=>(source.kind==='site'||source.appKey)&&currentLabel(source)==='uncertain'):[];
  const pendingSiteCount=snapshot.pendingClassificationSites?.length??0;
  const permissionRequest=snapshot.sitePermissionRequest;
  const chosen=uncertainSources.filter(item=>bulkSelected.has(sourceKey(item)));
  const toggleBulk=(key:string)=>setBulkSelected(previous=>{
    const next=new Set(previous);
    if(next.has(key))next.delete(key);else if(next.size<CLASSIFICATION_BATCH_LIMIT)next.add(key);
    return next;
  });
  const openBulk=()=>{setBulkSelected(new Set());setBulkLabel('productive');setClassError('');setBulkOpen(true);};
  async function saveLabels(items:UsageGroupSource[],classification:Label){
    if(!classify||classificationBusy||!items.length||items.length>CLASSIFICATION_BATCH_LIMIT)return false;
    setSavingClass(true);setClassError('');
    try{
      await classify(items.map(({kind,target,appKey})=>({kind,target,...(appKey&&{appKey}),classification})));
      return true;
    }catch(error){
      const message=error instanceof Error?error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/u,''):'';
      setClassError(message||'Could not save classification. Try again.');
      return false;
    }finally{setSavingClass(false);}
  }
  useEffect(()=>{
    if(allUsageOpen&&!allUsageDialog.current?.open)allUsageDialog.current?.showModal();
  },[allUsageOpen]);
  const totalDistracting=detail?.distractions?.totalMs??distractingMs;
  const insights=detail?.distractions;
  const topDistractions=Array.isArray(detail?.topDistractions)?detail.topDistractions:[];
  const topUsage=Math.max(1,...groups.map(item=>item.durationMs));
  const sourceImage=(item:UsageGroupSource)=>item.kind==='app'?snapshot.appIcons?.[item.appKey??item.target]:snapshot.siteIcons?.[item.target];
  function sourceIcon(item:UsageGroupSource){
    const identity=activityIdentity(item.kind,item.target);
    return <ActivityIdentityIcon icon={item.kind==='app'?identity.icon:undefined} resource={identity.resource} png={sourceImage(item)}/>;
  }
  function usageMeter(item:Pick<UsageGroup,'durationMs'|'productiveMs'|'distractingMs'|'uncertainMs'>,max:number){
    const productive=item.productiveMs??0,distracting=item.distractingMs??0,uncertain=uncertainTime(item);
    const dominant=uncertain>=Math.max(productive,distracting)?'uncertainMs':distracting>=productive?'distractingMs':'productiveMs';
    const title=[activityDuration(productive)+' productive',activityDuration(distracting)+' distracting',
      activityDuration(uncertain)+' uncertain'].join(' · ');
    return <div className="activity-usage" title={title}>
      <i><b data-category={dominant}
        style={{width:clamp(100*item.durationMs/max)+'%'}}/></i><small>{activityDuration(item.durationMs)}</small>
    </div>;
  }
  function classificationSelect(item:UsageGroupSource){
    if(!classify)return null;
    const label=currentLabel(item);
    return <select className="activity-classification-select" data-label={label} aria-label={'Classification for '+item.name+' ('+(item.kind==='site'?item.target:'desktop')+')'}
      disabled={classificationBusy||item.kind==='app'&&!item.appKey} title={item.kind==='app'&&!item.appKey?'Open this app with App activity on so Minima can identify it.':undefined} value={label} onChange={event=>{void saveLabels([item],event.currentTarget.value as Label);}}>
      {labels.map(([value,name])=><option key={value} value={value}>{name}</option>)}
    </select>;
  }
  function bulkButton(){
    return uncertainSources.length>0&&<button type="button" className="activity-button activity-classification-bulk"
      aria-haspopup={allUsageOpen?undefined:'dialog'} disabled={classificationBusy} onClick={event=>{
        if(!allUsageOpen){classificationTrigger.current=event.currentTarget;setAllUsageOpen(true);}
        openBulk();
      }}>Classify uncertain</button>;
  }
  function renderUsageRow(group:UsageGroup,index:number,scope:'preview'|'all'){
          const primary=group.sources.find(item=>sourceImage(item))??group.sources[0];
          const key=[scope,range,start,group.id].join('|');
          const isOpen=expanded===key;
          const controls='activity-usage-sources-'+scope+'-'+index;
          return <div className="activity-resource-group" key={group.id}>
            <div className="activity-data-row activity-resource-row">
              <span>{primary&&sourceIcon(primary)}<strong title={group.name}>{group.name}</strong>
                {group.sources.length>1&&<button type="button" className="activity-expand-source" aria-label={'Breakdown for '+group.name}
                  aria-expanded={isOpen} aria-controls={controls} onClick={()=>setExpanded(isOpen?undefined:key)}><ChevronDown/></button>}
              </span>
              <div className="activity-resource-metrics">{group.sources.length===1&&classificationSelect(group.sources[0]!)}{usageMeter(group,topUsage)}</div>
            </div>
            {group.sources.length>1&&<ul id={controls} hidden={!isOpen} className="activity-source-list" aria-label={group.name+' sources'}>
              {group.sources.map(item=><li className="activity-data-row activity-resource-row" key={item.id}>
                                <span>{sourceIcon(item)}<strong title={item.kind==='site'?item.target:item.name}>
                  {item.kind==='site'?`${item.name} · Web`:`${item.name} · Desktop`}
                </strong></span>
                <div className="activity-resource-metrics">{classificationSelect(item)}{usageMeter(item,group.durationMs)}</div>
              </li>)}
            </ul>}
          </div>;
        }
  const bars=range==='day'?kinds.map(([key,title])=>({date:start+'-'+key,label:title,accessibleLabel:title,future:false,
    recorded:!!activeDay,values:activeDay?[{key,title,value:categoryTime(activeDay,key)}]:[]})):
    slots.map(({date,activity,future},i)=>({date,label:range==='week'?prettyDay(date):i===0||i%5===4||i===slots.length-1?String(fromDate(date).getDate()):'',
      accessibleLabel:fullDay(date),recorded:!!activity,future,values:activity?kinds.map(([key,title])=>({key,title,value:categoryTime(activity,key)})):[]}));
  return <div className="activity-report" data-calendar-start={start} data-calendar-end={end}>
    <div className="activity-range">
      <div className="activity-date">
        <button aria-label={'Previous '+range} type="button" disabled={!previous} onClick={()=>previous&&setDate(previous)}><ChevronLeft/></button>
        <strong aria-live="polite">{periodTitle}</strong>
        <button aria-label={'Next '+range} type="button" disabled={!next} onClick={()=>next&&setDate(next)}><ChevronRight/></button>
        <span className="activity-badge">Local data</span>
      </div>
      <div className="activity-segment" role="group" aria-label="Activity range">
        {ranges.map(([key,label])=><button type="button" key={key} aria-pressed={range===key} disabled={legacy&&key==='month'} onClick={()=>setRange(key)}>{label}</button>)}
      </div>
    </div>
    {calendarLegacy&&<p className="activity-footnote" role="status">This board is running with an older activity service. Restart Minima to see complete calendar reports.</p>}
    <section className="activity-chart" aria-label="Recorded activity chart">
      <div className="activity-chart-head">
        <div><h2>Productive time</h2><p className="activity-stat" aria-label="Recorded productive time">{hasRecorded?activityDuration(productiveMs):'—'}</p>
          <p className="activity-insight">{goalMs?(goalProgressMs>=goalMs?'Productive-time goal reached':activityDuration(goalMs-goalProgressMs)+' left toward your '+periodName+' goal'):dailyGoalMinutes?'No goal was active in this period.':'Set a goal for productive device activity'}</p></div>
        <div className="activity-goal">
          <div className="activity-ring" style={{background:goalMs?'conic-gradient(var(--activity-mint) '+clamp(progress)+'%,var(--activity-edge) 0)':'var(--activity-edge)'}}
            aria-label={goalMs?progress+' percent of productive-time goal':'No productive-time goal'}><span>{goalMs?progress+'%':'—'}</span></div>
          <div><b>{goalMs?activityDuration(goalMs)+' '+periodName+' goal':'No goal for this period'}</b><button type="button" className="activity-text-button" onClick={()=>setGoal(String(dailyGoalMinutes))}>Edit goal</button></div>
        </div>
      </div>
      {goal!==undefined&&<form className="activity-actions" onSubmit={event=>{event.preventDefault();void editGoal(Number(goal)).then(ok=>{if(ok)setGoal(undefined);}).catch(()=>{});}}>
        <label>Daily productive-time goal (minutes) <input type="number" min={0} max={1440} step={1} required value={goal} onChange={event=>setGoal(event.currentTarget.value)}/></label>
        <button type="submit" className="activity-button" disabled={busy}>Save goal</button><button type="button" className="activity-button" onClick={()=>setGoal(undefined)}>Cancel</button>
        <small className="activity-footnote">Changes start today. Use 0 for no goal.</small>
      </form>}
      {bars.length>0&&<div className="activity-plot">
        <span className="activity-ticks" aria-hidden="true">{[4,3,2,1,0].map(mark=><span key={mark}>{activityDuration(scale*mark/4)}</span>)}</span>
        <div className="activity-bars" data-range={range} style={range==='month'?{gridTemplateColumns:'repeat('+bars.length+',minmax(0,1fr))',gap:'clamp(1px,.35vw,5px)'}:undefined}>
          {bars.map(bar=>{
            const alt=bar.accessibleLabel+', '+(bar.recorded?bar.values.map(({value,title})=>activityDuration(value)+' '+title.toLowerCase()).join(', '):bar.future?'future date':'not recorded');
            const contents=<><span className="activity-stack">{[...bar.values].reverse().map(({value,key})=><i key={key} data-category={key} style={{height:clamp(100*value/scale)+'%'}}/>)}</span><span className="activity-day-label">{bar.label}</span></>;
            return range!=='day'&&bar.recorded?<button type="button" className="activity-bar-slot" key={bar.date} aria-label={alt+'; show day'} title={alt} onClick={()=>openDay(bar.date)}>{contents}</button>:
              <div className="activity-bar-slot" key={bar.date} data-day-state={bar.future?'future':bar.recorded?'recorded':'unrecorded'} role="img" aria-label={alt} title={alt}>{contents}</div>;
          })}
        </div>
      </div>}
      {!hasRecorded&&!legacy&&<p className="activity-footnote">No device activity recorded for this period.</p>}
      <div className="activity-legend">{kinds.map(([key,label])=><span key={key}><i data-category={key}/>{label} <strong>{hasRecorded?activityDuration(categoryTime(totals,key)):'—'}</strong></span>)}</div>
    </section>
    <div className="activity-report-bottom">
      <section><h2 className="activity-heading">Apps &amp; websites</h2>
        <p className="activity-footnote">Usage recorded in the selected period.</p>
        {groups.length?groups.slice(0,usagePreviewLimit).map((group,index)=>renderUsageRow(group,index,'preview')):<p className="activity-footnote">{legacy?'Usage breakdown unavailable from the older activity service.':'No app or website usage recorded for this period.'}</p>}
        <div className="activity-usage-actions">
          {groups.length>usagePreviewLimit&&<button type="button" className="activity-button activity-usage-more" aria-haspopup="dialog"
            onClick={event=>{classificationTrigger.current=event.currentTarget;setAllUsageOpen(true);setClassError('');}}>More</button>}
          {bulkButton()}
        </div>
        {pendingSiteCount>0&&<p className="activity-footnote" role="status">
          {permissionRequest?.state==='pending'||permissionRequest?.state==='confirm'?'Approve website access in your browser to activate these distractions.':
            'Some distracting websites need browser approval. Review access in Focus → Manage distractions.'}
        </p>}
        {!allUsageOpen&&classError&&<p className="activity-footnote activity-classification-error" role="alert">{classError}</p>}
        {allUsageOpen&&<dialog ref={allUsageDialog} className="activity-app-picker activity-all-usage" aria-labelledby="activity-all-usage-title"
          onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();allUsageDialog.current?.close();}}}
          onClose={()=>{setAllUsageOpen(false);setBulkOpen(false);setExpanded(current=>current?.startsWith('all|')?undefined:current);window.requestAnimationFrame(()=>classificationTrigger.current?.focus());}}>
          <header className="activity-all-usage-head">
            <div><h2 id="activity-all-usage-title">{bulkOpen?'Classify uncertain':'Apps & websites'}</h2>
              <p className="activity-footnote">{periodTitle} · {bulkOpen?uncertainSources.length+' uncertain':groups.length+' entries'}</p></div>
            <button type="button" className="activity-icon-button" aria-label={bulkOpen?'Close classification':'Close apps and websites'}
              onClick={()=>allUsageDialog.current?.close()}><X/></button>
          </header>
          {bulkOpen?<form className="activity-classification-form" onSubmit={event=>{
            event.preventDefault();
            void saveLabels(chosen,bulkLabel).then(ok=>{if(ok){setBulkSelected(new Set());setBulkOpen(false);}});
          }}>
            <div className="activity-actions">
              <button className="activity-button" type="button" disabled={!uncertainSources.length||classificationBusy}
                onClick={()=>setBulkSelected(chosen.length===Math.min(CLASSIFICATION_BATCH_LIMIT,uncertainSources.length)?new Set():new Set(uncertainSources.slice(0,CLASSIFICATION_BATCH_LIMIT).map(sourceKey)))}>
                {chosen.length===Math.min(CLASSIFICATION_BATCH_LIMIT,uncertainSources.length)&&chosen.length>0?'Clear selection':
                  uncertainSources.length>CLASSIFICATION_BATCH_LIMIT?'Select first '+CLASSIFICATION_BATCH_LIMIT:'Select all'}
              </button>
              <span className="activity-footnote" role="status">{chosen.length} selected</span>
            </div>
            <div className="activity-all-usage-list activity-classification-list" role="group" aria-label="Uncertain apps and websites">
              {uncertainSources.map(item=><label className="activity-data-row" key={sourceKey(item)}>
                <span><input type="checkbox" checked={bulkSelected.has(sourceKey(item))} disabled={classificationBusy||(!bulkSelected.has(sourceKey(item))&&chosen.length>=CLASSIFICATION_BATCH_LIMIT)}
                  onChange={()=>toggleBulk(sourceKey(item))}/>{sourceIcon(item)}<span><strong>{item.name}</strong>
                  <small>{item.kind==='site'?'Website · '+item.target:'Desktop app'}</small></span></span>
                <small>{activityDuration(item.durationMs)}</small>
              </label>)}
              {!uncertainSources.length&&<p className="activity-footnote">No uncertain resources remain for this period.</p>}
            </div>
            <div className="activity-actions">
              <select aria-label="Classification for selected resources" value={bulkLabel} disabled={classificationBusy}
                onChange={event=>setBulkLabel(event.currentTarget.value as typeof bulkLabel)}>
                <option value="productive">Productive</option><option value="distracting">Distracting</option>
              </select>
              <button type="submit" className="activity-button studio-primary" disabled={!chosen.length||classificationBusy}>Apply classification</button>
              <button className="activity-button" type="button" disabled={classificationBusy} onClick={()=>{setBulkOpen(false);setClassError('');}}>Back</button>
            </div>
          </form>:<>
            {bulkButton()}
            <div className="activity-all-usage-list">{groups.map((group,index)=>renderUsageRow(group,index,'all'))}</div>
          </>}
          {pendingSiteCount>0&&permissionRequest?.state==='confirm'&&<p className="activity-footnote" role="status">Approve website access in your browser to activate these distractions.</p>}
          {classError&&<p className="activity-footnote activity-classification-error" role="alert">{classError}</p>}
        </dialog>}
      </section>
      <section aria-label="Distraction insights"><h2 className="activity-heading activity-heading-accent">Distraction insights</h2>
        <div className="activity-data-row"><span><Activity/>Total distracting time</span><b>{activityDuration(totalDistracting)}</b></div>
        {totalDistracting>0&&insights&&<>

          <div className="activity-data-row"><span><Layers/>Times distracted</span><b>{insights.timesDistracted.toLocaleString()}</b></div>
          <div className="activity-data-row"><span><Timer/>Longest distraction</span><b>{activityDuration(insights.longestMs)}</b></div>
          {insights.peakHour!==undefined&&Number.isInteger(insights.peakHour)&&insights.peakHour>=0&&insights.peakHour<24&&<div className="activity-data-row">
            <span><Clock3/>Peak distraction hour</span><b>{peakHourLabel(insights.peakHour)}</b>
          </div>}
        </>}
        {totalDistracting>0&&topDistractions.length>0&&<div className="activity-top-distractions">
          <h3>Top distractions</h3>
          <ol aria-label="Top distractions">
            {topDistractions.map(group=>{
              const primary=group.sources.find(item=>item.distractingMs>0&&sourceImage(item))
                ??group.sources.find(item=>sourceImage(item))??group.sources[0];
              return <li className="activity-data-row activity-resource-row" key={group.id}>
                <span>{primary&&sourceIcon(primary)}<strong title={group.name}>{group.name}</strong></span>
                <b>{activityDuration(group.distractingMs)}</b>
              </li>;
            })}
          </ol>
        </div>}
      </section>
    </div>
    <p className="activity-footnote">Device activity only. Offline study isn’t included, and unclassified time doesn’t count as productive. {snapshot.sensorOn?'Monitoring is on.':'Monitoring is off.'}</p>
    {typeof snapshot.notice==='string'&&snapshot.notice&&<p role="status">{snapshot.notice}</p>}
    {typeof snapshot.advice==='string'&&snapshot.advice&&<p role="status">{snapshot.advice}</p>}
  </div>;
}
