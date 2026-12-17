import { Activity, ArrowUpRight, BarChart3, ChevronLeft, ChevronRight, Globe2, Layers, Monitor, Settings2, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { deriveActivityReport, normalizeActivityReport } from '../core/activity-analytics';
import type { ActivityRange } from '../core/activity-analytics';
import type { ActivitySnapshot } from '../core/pilot-activity-bridge';

const kinds = [['productiveMs','Productive'],['distractingMs','Distracting'],['neutralMs','Neutral'],['uncertainMs','Uncertain']] as const;
const ranges = [['day','Day'],['week','Week'],['month','Month']] as const;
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
const clamp = (n:number) => Math.max(0,Math.min(100,n));
const scaleFor = (max:number) => {
  const unit = max > 3*msHour ? msHour : max > 30*msMinute ? 30*msMinute : max > 10*msMinute ? 10*msMinute : msMinute;
  return Math.max(4*unit,Math.ceil(max/(4*unit))*4*unit);
};

export default function StudioActivityReport({snapshot,busy,editGoal,onOpenFocus}:{
  snapshot:ActivitySnapshot;busy:boolean;editGoal:(minutes:number)=>Promise<boolean>;onOpenFocus?:()=>void;
}){
  const [range,setRange]=useState<ActivityRange>('week');
  const [date,setDate]=useState('');
  const [goal,setGoal]=useState<string>();
  const normalized=normalizeActivityReport(snapshot.analytics,snapshot.settings?.dailyGoalMinutes);
  const {today,days,dailyGoalMinutes,legacy}=normalized;
  const report=deriveActivityReport(normalized,range,date);
  const {selected,totals,usage,goalMs,productiveShare,productiveShareChange,observedDays,previousObservedDays}=report;
  const {productiveMs,distractingMs,observedMs}=totals;
  const day=selected.at(-1)??today;
  const index=days.findIndex(item=>item.date===day.date);
  const changeDay=(by:number)=>{const next=days[index+by];if(next)setDate(next.date);};
  const openDay=(dayKey:string)=>{setDate(dayKey);setRange('day');};
  const progress=goalMs?Math.round(100*productiveMs/goalMs):0;
  const periodName=range==='day'?'daily':range==='week'?'weekly':'30-day';
  const periodTitle=range==='day'?(day.date===today.date?'Today':fullDay(day.date)):legacy?'Available activity history':range==='week'?'Last 7 days':'Last 30 days';
  const scale=scaleFor(Math.max(0,...(range==='day'?kinds.map(([key])=>day[key]):selected.map(d=>d.observedMs))));
  const mostDistracting=[...usage].sort((a,b)=>b.distractingMs-a.distractingMs)[0];
  const topUsage=Math.max(1,...usage.map(item=>item.durationMs));
  const bars=range==='day'?kinds.map(([key,title])=>({date:day.date+'-'+key,label:title,accessibleLabel:title,values:[{key,title,value:day[key]}]})):
    selected.map((item,i)=>({date:item.date,label:range==='week'?prettyDay(item.date):i===0||i%5===4?String(fromDate(item.date).getDate()):'',accessibleLabel:fullDay(item.date),
      values:kinds.map(([key,title])=>({key,title,value:item[key]}))}));
  return <div className="activity-report">
    <div className="activity-range">
      <div className="activity-date">
        {range==='day'&&<button aria-label="Previous day" type="button" disabled={index<=0} onClick={()=>changeDay(-1)}><ChevronLeft/></button>}
        <strong aria-live="polite">{periodTitle}</strong>
        {range==='day'&&<button aria-label="Next day" type="button" disabled={index<0||index===days.length-1} onClick={()=>changeDay(1)}><ChevronRight/></button>}
        <span className="activity-badge">Local data</span>
      </div>
      <div className="activity-segment" role="group" aria-label="Activity range">
        {ranges.map(([key,label])=><button type="button" key={key} aria-pressed={range===key} disabled={legacy&&key==='month'} onClick={()=>setRange(key)}>{label}</button>)}
      </div>
    </div>
    {legacy&&<p className="activity-footnote" role="status">This board is running with an older activity service. Restart Minima to see complete reports and app or website breakdowns.</p>}
    <section className="activity-chart" aria-label="Recorded activity chart">
      <div className="activity-chart-head">
        <div><h2>Productive time</h2><p className="activity-stat" aria-label="Recorded productive time">{activityDuration(productiveMs)}</p>
          <p className="activity-insight">{goalMs?(productiveMs>=goalMs?'Productive-time goal reached':activityDuration(goalMs-productiveMs)+' left toward your '+periodName+' goal'):'Set a goal for productive device activity'}</p></div>
        <div className="activity-goal">
          <div className="activity-ring" style={{background:goalMs?'conic-gradient(var(--activity-mint) '+clamp(progress)+'%,var(--activity-edge) 0)':'var(--activity-edge)'}}
            aria-label={goalMs?progress+' percent of productive-time goal':'No productive-time goal'}><span>{goalMs?progress+'%':'—'}</span></div>
          <div><b>{goalMs?activityDuration(goalMs)+' '+periodName+' goal':'No daily goal'}</b><button type="button" className="activity-text-button" onClick={()=>setGoal(String(dailyGoalMinutes))}>Edit goal</button></div>
        </div>
      </div>
      {goal!==undefined&&<form className="activity-actions" onSubmit={event=>{event.preventDefault();void editGoal(Number(goal)).then(ok=>{if(ok)setGoal(undefined);}).catch(()=>{});}}>
        <label>Daily productive-time goal (minutes) <input type="number" min={0} max={1440} step={1} required value={goal} onChange={event=>setGoal(event.currentTarget.value)}/></label>
        <button type="submit" className="activity-button" disabled={busy}>Save goal</button><button type="button" className="activity-button" onClick={()=>setGoal(undefined)}>Cancel</button>
        <small className="activity-footnote">Use 0 for no goal.</small>
      </form>}
      {bars.length>0&&<div className="activity-plot">
        <span className="activity-ticks" aria-hidden="true">{[4,3,2,1,0].map(mark=><span key={mark}>{activityDuration(scale*mark/4)}</span>)}</span>
        <div className="activity-bars" data-range={range} style={range==='month'?{gridTemplateColumns:'repeat('+bars.length+',minmax(0,1fr))',gap:'clamp(1px,.35vw,5px)'}:undefined}>
          {bars.map(bar=>{
            const alt=bar.accessibleLabel+', '+bar.values.map(({value,title})=>activityDuration(value)+' '+title.toLowerCase()).join(', ');
            const contents=<><span className="activity-stack">{[...bar.values].reverse().map(({value,key})=><i key={key} data-category={key} style={{height:clamp(100*value/scale)+'%'}}/>)}</span><span className="activity-day-label">{bar.label}</span></>;
            return range!=='day'?<button type="button" className="activity-bar-slot" key={bar.date} aria-label={alt+'; show day'} title={alt} onClick={()=>openDay(bar.date)}>{contents}</button>:
              <div className="activity-bar-slot" key={bar.date} role="img" aria-label={alt} title={alt}>{contents}</div>;
          })}
        </div>
      </div>}
      {!observedMs&&!legacy&&<p className="activity-footnote">No device activity recorded for this period.</p>}
      <div className="activity-legend">{kinds.map(([key,label])=><span key={key}><i data-category={key}/>{label} <strong>{activityDuration(totals[key])}</strong></span>)}</div>
    </section>
    <div className="activity-report-bottom">
      <section><h2 className="activity-heading">Apps &amp; websites</h2>
        <p className="activity-footnote">Usage recorded in the selected period.</p>
        {usage.length?usage.slice(0,12).map(item=><div className="activity-data-row" key={item.kind+'|'+item.target}>
          <span>{item.kind==='site'?<Globe2/>:<Monitor/>}<strong>{item.target}</strong></span>
          <div className="activity-usage" title={activityDuration(item.productiveMs)+' productive · '+activityDuration(item.distractingMs)+' distracting · '+activityDuration(item.neutralMs)+' neutral · '+activityDuration(item.uncertainMs)+' uncertain'}>
            <i><b data-category={item.distractingMs>0&&item.distractingMs>=item.productiveMs?'distractingMs':item.productiveMs>0?'productiveMs':'neutralMs'} style={{width:clamp(100*item.durationMs/topUsage)+'%'}}/></i><small>{activityDuration(item.durationMs)}</small>
          </div>
        </div>):<p className="activity-footnote">{legacy?'Usage breakdown unavailable from the older activity service.':'No app or website usage recorded for this period.'}</p>}
      </section>
      <section><h2 className="activity-heading activity-heading-accent">Distraction insights</h2>
        <div className="activity-data-row"><span><Activity/>Recorded distracting time</span><b>{observedMs?activityDuration(distractingMs):'—'}</b></div>
        <div className="activity-data-row"><span><Layers/>App or site switches</span><b>{observedMs?totals.switches:'—'}</b></div>
        {mostDistracting&&mostDistracting.distractingMs>0?<div className="activity-data-row"><span>{mostDistracting.kind==='site'?<Globe2/>:<Monitor/>}Top resource classified distracting</span>
          <b>{mostDistracting.target} · {activityDuration(mostDistracting.distractingMs)}</b></div>:<p className="activity-footnote">{observedMs?'No distracting resources were recorded in this period.':'Not enough recorded data to identify distractions.'}</p>}
        {onOpenFocus&&<button type="button" className="activity-data-row activity-row-button" onClick={onOpenFocus}><span><Settings2/>Focus settings</span><ArrowUpRight/></button>}
      </section>
    </div>
    <section>
      <h2 className="activity-heading">Productivity trends</h2>
      <div className="activity-data-row"><span><BarChart3/>Productive share of recorded active time</span><b>{productiveShare===null?'—':productiveShare+'%'}</b></div>
      <div className="activity-data-row"><span><TrendingUp/>Change from the previous {range==='day'?'day':range==='week'?'7 days':'30 days'}</span>
        <b>{productiveShareChange===null?'Not enough data':(productiveShareChange>0?'+':'')+productiveShareChange+' percentage points'}</b></div>
      {productiveShareChange!==null&&<p className="activity-footnote">Based on {observedDays} day{observedDays===1?'':'s'} with activity in this period and {previousObservedDays} in the previous one.</p>}
      <div className="activity-data-row"><span><Activity/>Recorded active time</span><b>{activityDuration(observedMs)}</b></div>
    </section>
    <p className="activity-footnote">Device activity only. Offline study isn’t included, and unclassified time doesn’t count as productive. {snapshot.sensorOn?'Monitoring is on.':'Monitoring is off.'}</p>
    {typeof snapshot.notice==='string'&&snapshot.notice&&<p role="status">{snapshot.notice}</p>}
    {typeof snapshot.advice==='string'&&snapshot.advice&&<p role="status">{snapshot.advice}</p>}
  </div>;
}
