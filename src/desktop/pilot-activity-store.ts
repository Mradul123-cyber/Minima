import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ACTIVITY_RETENTION_DAYS, activityAppName,activityDisplayTarget,activityMonitoring, activityObservationSchema,
  activityResource,activitySettingsSchema,decideActivity,DEFAULT_ACTIVITY_SETTINGS,migrateActivitySettings,smartActivitySite } from '../core/pilot-activity';
import type { ActivityAnalytics,ActivityDay,ActivityObservation,ActivityPolicyDecision,ActivitySettings,ActivityStatus,ActivitySummary,ActivityUsage } from '../core/pilot-activity';

const M=60_000;
const maxGapMs=65_000;
const safe=(at:number)=>Number.isSafeInteger(at)&&at>=0&&at<8_640_000_000_000_000;
const date=(at:number)=>{const d=new Date(at);return [d.getFullYear(),d.getMonth()+1,d.getDate()].map((v,i)=>String(v).padStart(i?2:4,'0')).join('-');};
const midnight=(at:number,days:number)=>{const d=new Date(at);return new Date(d.getFullYear(),d.getMonth(),d.getDate()+days).getTime();};
const hash=(resource:string)=>createHash('sha256').update(resource).digest('hex');
const correctionKey=(resource:string)=>/^youtube:[A-Za-z0-9_-]{11}$/.test(resource);
const none:ActivityPolicyDecision={record:false,classification:'uncertain',action:'none',reason:'invalid-or-stale'};

export function createPilotActivityStore(db:DatabaseSync){
  db.exec("CREATE TABLE IF NOT EXISTS pilot_activity_settings (id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_usage (id INTEGER PRIMARY KEY,date TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('app','site','idle')),target TEXT NOT NULL,source_app TEXT NOT NULL,classification TEXT NOT NULL,start_at INTEGER NOT NULL,end_at INTEGER NOT NULL CHECK(end_at>start_at));"+
    "CREATE INDEX IF NOT EXISTS pilot_activity_usage_date ON pilot_activity_usage(date);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_days(date TEXT PRIMARY KEY,study_ms INTEGER NOT NULL DEFAULT 0,interrupts INTEGER NOT NULL DEFAULT 0,switches INTEGER NOT NULL DEFAULT 0);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_migration (id INTEGER PRIMARY KEY CHECK(id=1));"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_legacy_settings (id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_corrections(key TEXT PRIMARY KEY,classification TEXT NOT NULL,updated_at INTEGER NOT NULL);");
  let settings:ActivitySettings;
  const priorBody=db.prepare('SELECT body FROM pilot_activity_settings WHERE id=1').get()?.body;
  let legacyBody:string|undefined;
  try{const decoded:unknown=JSON.parse(String(priorBody));settings=migrateActivitySettings(decoded);if(typeof priorBody==='string'&&!activitySettingsSchema.safeParse(decoded).success)legacyBody=priorBody;}
  catch{settings=activitySettingsSchema.parse(DEFAULT_ACTIVITY_SETTINGS);}
  const firstLegacyOpen=!!legacyBody&&db.prepare('INSERT OR IGNORE INTO pilot_activity_migration VALUES(1)').run().changes>0;
  let migrationDay:string|undefined;
  const hasLegacyFocus=!!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pilot_activity_focus'").get();
  const putSettings=db.prepare('INSERT INTO pilot_activity_settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body');
  function persist(next:ActivitySettings){
    transact(()=>{if(legacyBody)db.prepare('INSERT OR IGNORE INTO pilot_activity_legacy_settings VALUES(1,?)').run(legacyBody);putSettings.run(JSON.stringify(next));});
    legacyBody=undefined;
  }
  const append=db.prepare('INSERT INTO pilot_activity_usage(date,kind,target,source_app,classification,start_at,end_at) VALUES(?,?,?,?,?,?,?)');
  const extend=db.prepare('UPDATE pilot_activity_usage SET end_at=? WHERE id=? AND date=? AND end_at=? AND kind=? AND target=? AND source_app=? AND classification=?');
  const switchRow=db.prepare('INSERT INTO pilot_activity_days(date,switches,interrupts) VALUES(?,1,?) ON CONFLICT(date) DO UPDATE SET switches=switches+1,interrupts=interrupts+excluded.interrupts');
  let cursor:number|undefined, segment:number|bigint|undefined, pruned:string|undefined;
  type Pending={event:ActivityObservation;kind:'idle'|'app'|'site';target:string;app:string;classification:ActivityPolicyDecision['classification'];key:string|undefined};
  let pending:Pending|undefined;
  let distraction:{key:string;since:number;lastReminderAt?:number}|undefined;
  const allowed=new Map<string,number>();

  function transact<T>(fn:()=>T):T {
    db.exec('SAVEPOINT minima_activity_write');
    try{const result=fn();db.exec('RELEASE minima_activity_write');return result;}
    catch(error){db.exec('ROLLBACK TO minima_activity_write; RELEASE minima_activity_write');throw error;}
  }
  function advance(at:number){
    if(!safe(at)||(cursor??at)>at)return;
    if(cursor!==undefined&&at>cursor){
      const end=Math.min(at,cursor+maxGapMs);
      if(pending&&activityMonitoring(settings)){
        const active=pending;
        transact(()=>{for(let from=cursor!;from<end;){
          const day=date(from),to=Math.min(end,midnight(from,1));
          if(!(segment!==undefined&&extend.run(to,segment,day,from,active.kind,active.target,active.app,active.classification).changes))
            segment=append.run(day,active.kind,active.target,active.app,active.classification,from,to).lastInsertRowid;
          from=to;
        }});
      }
      if(end<at){pending=undefined;segment=undefined;distraction=undefined;}
    }
    cursor=at;
    for(const [key,expiry] of allowed)if(expiry<=at)allowed.delete(key);
    const cutoff=midnight(at,-(ACTIVITY_RETENTION_DAYS-1)), first=date(cutoff);
    // Do not delete on the migration day of the first open. Normal future opens/date rollovers enforce retention independently of monitoring.
    if(firstLegacyOpen)migrationDay??=first;
    if(pruned!==first&&migrationDay!==first){
      transact(()=>{db.prepare('DELETE FROM pilot_activity_usage WHERE date<?').run(first);db.prepare('DELETE FROM pilot_activity_days WHERE date<?').run(first);db.prepare('DELETE FROM pilot_activity_corrections WHERE updated_at<?').run(cutoff);
        if(hasLegacyFocus)db.prepare('DELETE FROM pilot_activity_focus WHERE COALESCE(ended_at,checkpoint_at)<?').run(cutoff);});
      pruned=first;
    }
  }
  function status(at=Date.now()):ActivityStatus{
    advance(at);
    const overrideUntil=allowed.size?Math.max(...allowed.values()):null;
    return {monitoring:activityMonitoring(settings),overrideUntil};
  }
  function decision(event:ActivityObservation,keyHint?:string){
    const base=decideActivity(settings,event,{monitoring:activityMonitoring(settings),overrideUntil:null});
    const key=keyHint??activityResource(event,base.ruleId);
    const track=distraction?.key===key?distraction:undefined;
    const verdict=decideActivity(settings,event,{monitoring:activityMonitoring(settings),overrideUntil:null},{
      ...(track&&{distractedSince:track.since,lastReminderAt:track.lastReminderAt}),
      ...(key&&{resourceOverrideUntil:allowed.get(key)}),
    });
    return {key,verdict};
  }
  function observe(input:ActivityObservation):ActivityPolicyDecision {
    const parsed=activityObservationSchema.safeParse(input);
    if(!parsed.success||!safe(parsed.data.at)||(cursor??0)>parsed.data.at)return none;
    const event=parsed.data;
    advance(event.at);
    const before=pending;
    const {key,verdict}=decision(event);
    pending=verdict.record&&event.kind!=='unknown'?{event,kind:event.kind,target:activityDisplayTarget(event)??'',app:activityAppName(event.app),classification:verdict.classification,key}:undefined;
    if(!pending||pending.classification!=='distracting'||!key)distraction=undefined;
    else if(distraction?.key!==key)distraction={key,since:event.at};
    else if(verdict.action==='remind')distraction.lastReminderAt=event.at;
    if(before&&pending&&before.kind!=='idle'&&pending.kind!=='idle'&&before.key!==pending.key)
      switchRow.run(date(event.at),Number(before.classification==='productive'&&pending.classification==='distracting'));
    return verdict;
  }
  function analytics(at=Date.now()):ActivityAnalytics{
    advance(at);
    const first=date(midnight(at,-(ACTIVITY_RETENTION_DAYS-1))), last=date(at);
    const totals=db.prepare("SELECT date,SUM(CASE WHEN kind!='idle' THEN end_at-start_at ELSE 0 END) AS observedMs,"+
      "SUM(CASE WHEN classification='productive' THEN end_at-start_at ELSE 0 END) AS productiveMs,"+
      "SUM(CASE WHEN classification='distracting' THEN end_at-start_at ELSE 0 END) AS distractingMs,"+
      "SUM(CASE WHEN classification='neutral' THEN end_at-start_at ELSE 0 END) AS neutralMs,"+
      "SUM(CASE WHEN classification='uncertain' THEN end_at-start_at ELSE 0 END) AS uncertainMs,"+
      "SUM(CASE WHEN kind='idle' THEN end_at-start_at ELSE 0 END) AS idleMs FROM pilot_activity_usage WHERE date BETWEEN ? AND ? GROUP BY date").all(first,last) as unknown as Array<Partial<ActivityDay>&{date:string}>;
    const transitions=db.prepare('SELECT date,interrupts AS interruptions,switches FROM pilot_activity_days WHERE date BETWEEN ? AND ?').all(first,last) as unknown as Array<Partial<ActivityDay>&{date:string}>;
    const days=Array.from({length:ACTIVITY_RETENTION_DAYS},(_,i)=>{
      const key=date(midnight(at,i-ACTIVITY_RETENTION_DAYS+1));
      return {date:key,observedMs:0,productiveMs:0,distractingMs:0,neutralMs:0,uncertainMs:0,idleMs:0,studyMs:0,interruptions:0,switches:0,
        ...totals.find(row=>row.date===key),...transitions.find(row=>row.date===key)};
    });
    const usageByDay:Record<string,ActivityUsage[]>={};
    const weekly=new Map<string,ActivityUsage>();
    const week=days.slice(-7), firstWeek=week[0]!.date;
    const records=db.prepare("SELECT date,kind,target,classification,SUM(end_at-start_at) AS durationMs FROM pilot_activity_usage "+
      "WHERE date BETWEEN ? AND ? AND kind IN ('app','site') GROUP BY date,kind,target,classification ORDER BY date,durationMs DESC,target").all(first,last) as unknown as Array<ActivityUsage&{date:string}>;
    for(const {date:day,...item} of records){
      const values=usageByDay[day]??= [];
      if(values.length<100)values.push(item);
      if(day>=firstWeek){const key=[item.kind,item.target,item.classification].join('\0');const known=weekly.get(key);
        if(known)known.durationMs+=item.durationMs;else weekly.set(key,{...item});}
    }
    const usage=[...weekly.values()].sort((a,b)=>b.durationMs-a.durationMs).slice(0,100);
    return {today:days.at(-1)!,week,days,usage,usageByDay,dailyGoalMs:settings.dailyGoalMinutes*M,status:status(at)};
  }
  return {
    getSettings:()=>activitySettingsSchema.parse(settings),
    replaceSettingsWithoutPruning(value:ActivitySettings){
      const next=activitySettingsSchema.parse(value);persist(next);settings=next;
      pending=undefined;segment=undefined;distraction=undefined;allowed.clear();
    },
    setSettings(value:ActivitySettings,at=Date.now()){
      const next=activitySettingsSchema.parse(value);advance(at);persist(next);settings=next;
      pending=undefined;segment=undefined;distraction=undefined;allowed.clear();return status(at);
    },
    observe, analytics, status,
    flush(at=Date.now()){advance(at);},
    reassess(at=Date.now()){
      if(!pending)return;
      const event={...pending.event,at};
      return {event,verdict:observe(event)};
    },
    check(event:ActivityObservation){return decision(event).verdict;},
    allow(event:ActivityObservation,minutes:number,at=Date.now()){
      if(!Number.isInteger(minutes)||minutes<1||minutes>30||!safe(at))return false;
      const {key,verdict}=decision({...event,at});
      if(!key||verdict.action!=='block')return false;
      allowed.set(key,at+minutes*M);return true;
    },
    clearOverrides(){allowed.clear();},
    correction(resource:string):'educational'|'distracting'|undefined{
      if(!correctionKey(resource))return;
      const row=db.prepare('SELECT classification FROM pilot_activity_corrections WHERE key=? AND updated_at>=?').get(hash(resource),midnight(Date.now(),-(ACTIVITY_RETENTION_DAYS-1)));
      return row?.classification==='productive'?'educational':row?.classification==='distracting'?'distracting':undefined;
    },
    correct(event:ActivityObservation,classification:'productive'|'distracting',at=Date.now()){
      if(!activityMonitoring(settings)||!settings.permissions.browser||event.kind!=='site'||!smartActivitySite(event.target)||
        !event.resourceKey||!correctionKey(event.resourceKey)||!decision(event).verdict.record)return false;
      db.prepare('INSERT INTO pilot_activity_corrections VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET classification=excluded.classification,updated_at=excluded.updated_at')
        .run(hash(event.resourceKey),classification,at);
      if(pending?.event.resourceKey===event.resourceKey)observe({...event,at,classification});
      return true;
    },
    summary(period:'today'|'week'='today',at=Date.now()):ActivitySummary|undefined{
      if(settings.permissions.sharing==='never'||(period!=='today'&&period!=='week'))return;
      const data=analytics(at), days=period==='week'?data.week:[data.today];
      const sum=(key:Exclude<keyof ActivityDay,'date'>)=>days.reduce((total,day)=>total+day[key],0);
      const minutes=(key:Exclude<keyof ActivityDay,'date'>)=>Math.round(sum(key)/M);
      return {period,observedMinutes:minutes('observedMs'),productiveMinutes:minutes('productiveMs'),
        distractingMinutes:minutes('distractingMs'),neutralMinutes:minutes('neutralMs'),uncertainMinutes:minutes('uncertainMs'),
        switches:sum('switches'),goalMinutes:settings.dailyGoalMinutes};
    },
    clear(at=Date.now()){
      transact(()=>{
        db.exec('DELETE FROM pilot_activity_usage; DELETE FROM pilot_activity_days; DELETE FROM pilot_activity_corrections;');
        if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pilot_activity_focus'").get())db.exec('DELETE FROM pilot_activity_focus;');
      });
      pending=undefined;cursor=safe(at)?at:undefined;segment=undefined;distraction=undefined;allowed.clear();return status(at);
    },
  };
}
export type PilotActivityStore=ReturnType<typeof createPilotActivityStore>;
