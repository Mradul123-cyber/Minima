import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Clock3, LoaderCircle, NotebookPen } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_DAILY_REPORT_HOUR } from '../core/daily-report';
import type { DailyReportSnapshot } from '../core/daily-report';
import { PilotReply } from './AskDotReply';
import './studio-daily-report.css';

function dateName(date: string, long = false) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: long ? 'long' : undefined,
    day: 'numeric', month: long ? 'long' : 'short', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(date+'T12:00:00Z'));
}

const reportHours=[5,6,7,8,9,10,11,12,13];
const hourName=(hour:number)=>(hour%12||12)+' '+(hour<12?'AM':'PM');

export default function StudioDailyReport({openConnections}: {openConnections:()=>void}) {
  const [date,setDate]=useState<string>();
  const [snapshot,setSnapshot]=useState<DailyReportSnapshot>();
  const [loadedDate,setLoadedDate]=useState<string>();
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const savingRef=useRef(false);
  const requestId=useRef(0);
  useEffect(()=>{
    let live=true,inFlight=false;
    async function load(){
      if(inFlight||savingRef.current)return;
      inFlight=true;
      const id=++requestId.current;
      try{
        const next=await window.minimaAskDot.DailyReportRead(date);
        if(live&&id===requestId.current){setSnapshot(next);setLoadedDate(date);setError(previous=>previous==='Daily reports could not be loaded.'?'':previous);}
      }catch{
        if(live&&id===requestId.current)setError('Daily reports could not be loaded.');
      }finally{inFlight=false;}
    }
    void load();
    const timer=window.setInterval(()=>void load(),3000);
    return ()=>{live=false;window.clearInterval(timer);};
  },[date]);

  async function save(update:()=>Promise<DailyReportSnapshot>,failure='Daily Report could not be updated. Make sure your private Slack relay is connected.'){
    if(savingRef.current)return;
    savingRef.current=true;setSaving(true);setError('');requestId.current++;
    try{
      const next=await update();
      setSnapshot(next);
      if(date&&date!==next.yesterday){
        setSnapshot(await window.minimaAskDot.DailyReportRead(date));
      }
    }catch{setError(failure);}
    finally{savingRef.current=false;setSaving(false);}
  }

  const options=snapshot?[...new Set([snapshot.yesterday,...snapshot.dates])].sort().reverse():[];
  const displayedDate=date??snapshot?.yesterday;
  const position=displayedDate?options.indexOf(displayedDate):-1;
  const report=snapshot?.selected?.date===displayedDate?snapshot?.selected:undefined;
  const go=(next:string|undefined)=>{setError('');setDate(next===snapshot?.yesterday?undefined:next);};
  let state: { title:string; text?:string; icon:typeof NotebookPen; connect?:boolean; busy?:boolean }|undefined;
  if(report?.status==='ready'&&report.reply)state=undefined;
  else if(!snapshot||loadedDate!==date){
    if(!error)state={title:'Loading report',icon:LoaderCircle,busy:true};
  }else if(report?.status==='pending')state={title:'Preparing your report',text:'Dot is working in the background. You can keep studying.',icon:LoaderCircle,busy:true};
  else if(report?.status==='failed'||report?.status==='ready')state={title:'Report couldn’t be completed',text:'Minima won’t resend this report automatically. You can still browse earlier reports.',icon:CircleAlert};
  else if(report?.status==='no-data')state={title:'Nothing was recorded',text:'There are no recorded activity totals or learning-memory updates for this day.',icon:NotebookPen};
  else if(displayedDate!==snapshot.yesterday)state={title:'No report saved for this day',icon:CalendarDays};
  else if(!snapshot.enabled)state={title:'Daily reports are off',text:'Turn on automatic reports below to get a recap of your study day.',icon:NotebookPen};
  else if(!snapshot.canGenerate)state={title:'Connect your private Slack relay',text:'Dot needs that connection to create reports.',icon:NotebookPen,connect:true};
  else if(new Date().getHours()<snapshot.hour)state={title:'Scheduled for '+hourName(snapshot.hour),text:'Dot will recap yesterday. If Minima is closed, the report starts when you next open it.',icon:Clock3};
  else state={title:'Waiting to start',text:'The scheduled time has passed. Minima will start the report once the connection is ready.',icon:Clock3};

  return <section className="studio-daily" aria-label="Daily Report controls">
    {!!options.length&&displayedDate&&<nav className="studio-daily-dates" aria-label="Daily report dates">
      <button type="button" className="mp-chip" aria-label="Previous report" disabled={saving||position<0||position>=options.length-1}
        onClick={()=>go(options[position+1])}><ChevronLeft aria-hidden="true"/></button>
      <label className="studio-daily-date">
        <CalendarDays aria-hidden="true"/>
        <select aria-label="Report date" value={position<0?'':displayedDate} disabled={saving} onChange={event=>go(event.currentTarget.value)}>
          {position<0&&<option value="">{dateName(displayedDate)}</option>}
          {options.map(value=><option key={value} value={value}>{value===snapshot?.yesterday?'Yesterday · ':''}{dateName(value)}</option>)}
        </select>
      </label>
      <button type="button" className="mp-chip" aria-label="Next report" disabled={saving||position<=0} onClick={()=>go(options[position-1])}>
        <ChevronRight aria-hidden="true"/>
      </button>
    </nav>}
    {report?.status==='ready'&&report.reply
      ? <article className="studio-daily-board" aria-label={dateName(report.date,true)}><PilotReply reply={report.reply}/></article>
      : state&&<div className="studio-daily-empty" role="status" aria-busy={state.busy||undefined}>
        <span className="studio-daily-state-icon" data-busy={state.busy||undefined}><state.icon aria-hidden="true"/></span>
        <div><h2>{state.title}</h2>{state.text&&<p>{state.text}</p>}</div>
        {state.connect&&<button type="button" className="mp-chip" onClick={openConnections}>Open Connections</button>}
      </div>}
    {error&&<p className="studio-note" role="alert">{error}</p>}
    <section className="studio-daily-settings" aria-labelledby="daily-report-setting">
      <div className="studio-daily-setting-main">
        <div>
          <h2 id="daily-report-setting">Automatic reports</h2>
          <p id="daily-report-sharing">Shares the report day’s activity totals and learning updates with Dot through private Slack.</p>
        </div>
        <label className="studio-switch">
          <input type="checkbox" role="switch" aria-label="Generate daily reports" aria-describedby="daily-report-sharing"
            checked={snapshot?.enabled??false} disabled={!snapshot||saving} onChange={event=>{const enabled=event.currentTarget.checked;void save(()=>window.minimaAskDot.DailyReportSetEnabled(enabled));}}/>
          <span aria-hidden="true"/>
        </label>
      </div>
      {snapshot?.enabled&&<label className="studio-daily-schedule">
        <span>Report time <small id="daily-report-schedule">Local time</small></span>
        <select aria-label="Report time" aria-describedby="daily-report-schedule" value={snapshot.hour??DEFAULT_DAILY_REPORT_HOUR} disabled={saving}
          onChange={event=>{const hour=Number(event.currentTarget.value);void save(()=>window.minimaAskDot.DailyReportSetHour(hour),'The report time could not be saved. Try again.');}}>
          {reportHours.map(hour=><option key={hour} value={hour}>{hourName(hour)}</option>)}
        </select>
      </label>}
      <details className="studio-daily-privacy">
        <summary>How your data is used <ChevronDown aria-hidden="true"/></summary>
        <p>Minima sends only that day’s totals and learning-memory updates for the report. App names, websites, and raw history stay on this device. The private Slack connection is encrypted on this device so reports can run after launch. Turning reports off stops new sharing and keeps saved reports. It does not remove messages already sent to Slack.</p>
        <p>If Minima is closed at the scheduled time, it catches up on your next launch.</p>
      </details>
    </section>
  </section>;
}
