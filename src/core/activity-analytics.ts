import type { ActivityDay,ActivityUsage } from './pilot-activity';

export type ActivityRange = 'day'|'week'|'month';
export const activityPeriodDays: Record<ActivityRange,number> = { day:1,week:7,month:30 };
export const observedMetrics = ['observedMs','productiveMs','distractingMs','neutralMs','uncertainMs','idleMs','switches'] as const;
type ObservedMetric = typeof observedMetrics[number];
export type ActivityTotals = Record<ObservedMetric,number>;
export type PeriodUsage = { kind:ActivityUsage['kind']; target:string; durationMs:number; productiveMs:number; distractingMs:number; neutralMs:number; uncertainMs:number };
export type ActivityReportData = {
  days:readonly ActivityDay[];
  usageByDay:Readonly<Record<string,readonly ActivityUsage[]>>;
  dailyGoalMs:number;
};
export type ActivityReport = {
  selected:ActivityDay[]; totals:ActivityTotals; usage:PeriodUsage[]; goalMs:number; periodLength:number;
  productiveShare:number|null; productiveShareChange:number|null; observedDays:number; previousObservedDays:number;
};
const record = (value: unknown): Record<string,unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
const array = (value:unknown):unknown[] => Array.isArray(value) ? value : [];
const metric = (value:unknown):number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
const classes = ['productive','distracting','neutral','uncertain'] as const;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function normalizeDay(value:unknown): ActivityDay | undefined {
  const row = record(value);
  const date = row.date;
  if(typeof date !== 'string' || !datePattern.test(date)) return;
  const stamp = new Date(date+'T00:00:00Z');
  if (!Number.isFinite(stamp.getTime()) || stamp.toISOString().slice(0,10)!==date) return;
  return {date, observedMs:metric(row.observedMs),productiveMs:metric(row.productiveMs),
    distractingMs:metric(row.distractingMs), neutralMs:metric(row.neutralMs),uncertainMs:metric(row.uncertainMs),
    idleMs:metric(row.idleMs),switches:metric(row.switches),studyMs:0,interruptions:0,
  } as ActivityDay;
}

function normalizeUsage(value:unknown):ActivityUsage[] {
  return array(value).flatMap(item => {
    const row = record(item);
    const {kind,target} = row;
    const classification = classes.find(entry => entry===row.classification);
    const durationMs = metric(row.durationMs);
    return (kind==='app'||kind==='site') && typeof target==='string' && target.trim() && classification && durationMs
      ? [{kind,target,durationMs,classification}] : [];
  });
}

export function normalizeActivityReport(value:unknown, goalMinutes:unknown):ActivityReportData & {today:ActivityDay;dailyGoalMinutes:number;legacy:boolean} {
  const raw = record(value);
  const legacy = !Array.isArray(raw.days) || !raw.usageByDay || typeof raw.usageByDay!=='object' || Array.isArray(raw.usageByDay);
  const byDate = new Map<string,ActivityDay>();
  for (const entry of [...array(raw.week),...array(raw.days),raw.today]) {
    const day = normalizeDay(entry);
    if (day) byDate.set(day.date,day);
  }
  const days = [...byDate.values()].sort((a,b) => a.date.localeCompare(b.date)).slice(-60);
  const now = new Date();
  const localDate = [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
  const today = normalizeDay(raw.today) ?? normalizeDay({date:localDate})!;
  const rawUsageByDay = record(raw.usageByDay);
  const usageByDay:Record<string,ActivityUsage[]> = {};
  for (const day of days) {
    // The legacy usage list spans a week; it cannot safely be attributed to any date.
    usageByDay[day.date]=normalizeUsage(rawUsageByDay[day.date]);
  }
  const dailyGoalMinutes = Math.min(1440,Math.floor(metric(goalMinutes)));
  return {days,usageByDay,today,dailyGoalMs:dailyGoalMinutes*60_000,dailyGoalMinutes,legacy};
}

function totals(days:readonly ActivityDay[]): ActivityTotals {
  const result: ActivityTotals={observedMs:0,productiveMs:0,distractingMs:0,neutralMs:0,uncertainMs:0,idleMs:0,switches:0};
  for(const day of days)for(const key of observedMetrics)result[key]+=day[key];
  return result;
}

export function deriveActivityReport(data:ActivityReportData, range:ActivityRange, date?:string): ActivityReport {
  const days=[...data.days].sort((a,b)=>a.date.localeCompare(b.date));
  const found=range==='day'&&date?days.findIndex(day=>day.date===date):-1;
  const to=found>=0?found+1:days.length;
  const periodLength=activityPeriodDays[range];
  const from=Math.max(0,to-periodLength);
  const selected=days.slice(from,to);
  const previous=days.slice(Math.max(0,from-periodLength),from);
  const current=totals(selected);
  const prior=totals(previous);
  const productiveShare=current.observedMs>0?Math.round(100*current.productiveMs/current.observedMs):null;
  const observedDays=selected.filter(day=>day.observedMs>0).length;
  const previousObservedDays=previous.filter(day=>day.observedMs>0).length;
  const needDays=range==='day'?1:2;
  const productiveShareChange=productiveShare!==null&&prior.observedMs>0&&observedDays>=needDays&&previousObservedDays>=needDays
    ?productiveShare-Math.round(100*prior.productiveMs/prior.observedMs):null;
  const byResource=new Map<string,PeriodUsage>();
  for(const day of selected){
    for(const item of data.usageByDay[day.date]??[]){
      if(!(item.durationMs>0))continue;
      const key=item.kind+'|'+item.target;
      const row=byResource.get(key)??{kind:item.kind,target:item.target,durationMs:0,productiveMs:0,distractingMs:0,neutralMs:0,uncertainMs:0};
      row.durationMs+=item.durationMs;
      row[`${item.classification}Ms`]+=item.durationMs;
      byResource.set(key,row);
    }
  }
  return {selected,totals:current,usage:[...byResource.values()].sort((a,b)=>b.durationMs-a.durationMs||a.target.localeCompare(b.target)),
    goalMs:data.dailyGoalMs*periodLength,productiveShare,productiveShareChange,observedDays,previousObservedDays,periodLength};
}
