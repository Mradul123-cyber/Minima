import { activityDateKey, calendarDates, calendarGoalMinutes, shiftCalendarPeriod } from './activity-calendar';
import type { ActivityGoalChange, CalendarRange } from './activity-calendar';
import { activityAppKey, activityAppLabel } from './activity-identity';
import type { ActivityDay,ActivityUsage } from './pilot-activity';

export type ActivityRange = CalendarRange;
export const observedMetrics = ['observedMs','productiveMs','distractingMs','neutralMs','uncertainMs','idleMs','switches'] as const;
type ObservedMetric = typeof observedMetrics[number];
export type ActivityTotals = Record<ObservedMetric,number>;
export type PeriodUsage = { kind:ActivityUsage['kind']; target:string; appKey?:string; appLabel?:string; durationMs:number; productiveMs:number; distractingMs:number; neutralMs:number; uncertainMs:number };
export type ActivityReportData = {
  days:readonly ActivityDay[];
  usageByDay:Readonly<Record<string,readonly ActivityUsage[]>>;
  dailyGoalMs:number;
  today?:ActivityDay;
  earliestDate?:string;
  goalChanges?:readonly ActivityGoalChange[];
};
export type ActivityReport = {
  selected:ActivityDay[]; totals:ActivityTotals; usage:PeriodUsage[]; goalMs:number; goalProgressMs:number; periodLength:number;
  slots:{date:string;activity?:ActivityDay;future:boolean}[];
  start:string;end:string;anchor:string;previous?:string;next?:string;
};
const record = (value: unknown): Record<string,unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
const array = (value:unknown):unknown[] => Array.isArray(value) ? value : [];
const metric = (value:unknown):number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
const classes = ['productive','distracting','neutral','uncertain'] as const;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value:unknown):value is string {
  if(typeof value!=='string'||!datePattern.test(value))return false;
  const stamp=new Date(value+'T00:00:00Z');
  return Number.isFinite(stamp.getTime())&&stamp.toISOString().slice(0,10)===value;
}
const hasRecording=(day:ActivityDay)=>day.recorded??(day.observedMs>0||day.idleMs>0||day.switches>0);
function normalizeDay(value:unknown):ActivityDay|undefined{
  const row=record(value),date=row.date;
  if(!validDate(date))return;
  const day:ActivityDay={date,observedMs:metric(row.observedMs),productiveMs:metric(row.productiveMs),
    distractingMs:metric(row.distractingMs),neutralMs:0,uncertainMs:metric(row.uncertainMs)+metric(row.neutralMs),
    idleMs:metric(row.idleMs),switches:metric(row.switches),studyMs:0,interruptions:0,
    ...(typeof row.recorded==='boolean'&&{recorded:row.recorded})};
  return {...day,recorded:hasRecording(day)};
}
function normalizeUsage(value:unknown):ActivityUsage[] {
  return array(value).flatMap(item => {
    const row = record(item);
    const {kind,target} = row;
    const classification = row.classification==='neutral'?'uncertain':classes.find(entry => entry!=='neutral'&&entry===row.classification);
    const durationMs = metric(row.durationMs);
    return (kind==='app'||kind==='site') && typeof target==='string' && target.trim() && classification && durationMs
      ? [{kind,target,durationMs,classification:classification==='neutral'?'uncertain':classification,...(kind==='app'&&activityAppKey(row.appKey)&&{appKey:activityAppKey(row.appKey)}),
        ...(kind==='app'&&activityAppLabel(row.appLabel)&&{appLabel:activityAppLabel(row.appLabel)})}] : [];
  });
}

export function normalizeActivityReport(value:unknown, goalMinutes:unknown):ActivityReportData & {today:ActivityDay;dailyGoalMinutes:number;legacy:boolean;calendarLegacy:boolean} {
  const raw=record(value),calendar=record(raw.calendar);
  const legacy=!Array.isArray(raw.days)||!raw.usageByDay||typeof raw.usageByDay!=='object'||Array.isArray(raw.usageByDay);
  const calendarLegacy=!validDate(calendar.earliestDate)||!Array.isArray(calendar.goalChanges);
  const today=normalizeDay(raw.today)??normalizeDay({date:activityDateKey(Date.now())})!;
  const byDate=new Map<string,ActivityDay>();
  for(const entry of [...array(raw.week),...array(raw.days),raw.today]){
    const day=normalizeDay(entry);
    if(day&&day.date<=today.date)byDate.set(day.date,day);
  }
  const days=[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date)).slice(-60);
  const rawUsageByDay=record(raw.usageByDay);
  const usageByDay:Record<string,ActivityUsage[]>={};
  for(const day of days)usageByDay[day.date]=normalizeUsage(rawUsageByDay[day.date]);

  const actualFirst=days.find(day=>hasRecording(day)||usageByDay[day.date]?.length)?.date??today.date;
  const earliestDate=validDate(calendar.earliestDate)&&calendar.earliestDate<=today.date?calendar.earliestDate:actualFirst;
  const dailyGoalMinutes=Math.min(1440,Math.floor(metric(goalMinutes)));
  const goalChanges=array(calendar.goalChanges).flatMap(item=>{
    const change=record(item);
    return validDate(change.date)&&change.date<=today.date&&typeof change.minutes==='number'&&Number.isInteger(change.minutes)&&change.minutes>=0&&change.minutes<=1440
      ? [{date:change.date,minutes:change.minutes}]:[];
  }).sort((a,b)=>a.date.localeCompare(b.date));
  // Old builds did not store activation dates. Do not backfill goals into past periods.
  if(calendarLegacy&&dailyGoalMinutes)goalChanges.push({date:today.date,minutes:dailyGoalMinutes});
  return {days,usageByDay,today,earliestDate,dailyGoalMs:dailyGoalMinutes*60_000,dailyGoalMinutes,goalChanges,legacy,calendarLegacy};
}
function totals(days:readonly ActivityDay[]): ActivityTotals {
  const result: ActivityTotals={observedMs:0,productiveMs:0,distractingMs:0,neutralMs:0,uncertainMs:0,idleMs:0,switches:0};
  for(const day of days)for(const key of observedMetrics)result[key]+=day[key];
  return result;
}

export function deriveActivityReport(data:ActivityReportData, range:ActivityRange, date?:string): ActivityReport {
  const days=[...data.days].filter(day=>validDate(day.date)).sort((a,b)=>a.date.localeCompare(b.date));
  const today=data.today?.date??days.at(-1)?.date??activityDateKey(Date.now());
  const first=data.earliestDate??days.find(day=>hasRecording(day)||data.usageByDay[day.date]?.length)?.date??today;
  const earliest=validDate(first)&&first<=today?first:today;
  const requested=validDate(date)?date:today;
  const anchor=requested<earliest?earliest:requested>today?today:requested;
  const dates=calendarDates(range,anchor);
  const start=dates[0]!,end=dates.at(-1)!;
  const byDate=new Map(days.map(day=>[day.date,day]));
  const slots=dates.map(date=>{
    const day=byDate.get(date);
    return {date,future:date>today,...(date>=earliest&&date<=today&&day&&(hasRecording(day)||!!data.usageByDay[date]?.length)&&{activity:day})};
  });
  const selected=slots.flatMap(({activity})=>activity?[activity]:[]);
  const current=totals(selected);
  const changes=data.goalChanges??(data.dailyGoalMs>0?[{date:today,minutes:data.dailyGoalMs/60_000}]:[]);
  const previousStart=shiftCalendarPeriod(range,anchor,-1),nextStart=shiftCalendarPeriod(range,anchor,1);
  const previous=start>earliest?(previousStart<earliest?earliest:previousStart):undefined;
  // Land on today when navigating forward to the current period.
  const next=nextStart<=today?(calendarDates(range,nextStart).includes(today)?today:nextStart):undefined;
  const eligible=new Set(dates.filter(key=>calendarGoalMinutes([key],changes)>0));
  const goalProgressMs=selected.reduce((sum,day)=>sum+(eligible.has(day.date)?day.productiveMs:0),0);
    const byResource=new Map<string,PeriodUsage>();
  for(const day of selected){
    for(const item of data.usageByDay[day.date]??[]){
      if(!(item.durationMs>0))continue;
      const key=item.kind+'|'+(item.appKey??item.target);
      const row=byResource.get(key)??{kind:item.kind,target:item.target,appKey:item.appKey,appLabel:item.appLabel,durationMs:0,productiveMs:0,distractingMs:0,neutralMs:0,uncertainMs:0};
      row.durationMs+=item.durationMs;
      row[`${item.classification}Ms`]+=item.durationMs;
      byResource.set(key,row);
    }
  }
  return {selected,totals:current,usage:[...byResource.values()].sort((a,b)=>b.durationMs-a.durationMs||a.target.localeCompare(b.target)),
    goalMs:calendarGoalMinutes(dates,changes)*60_000,goalProgressMs,periodLength:dates.length,slots,start,end,anchor,previous,next};
}
