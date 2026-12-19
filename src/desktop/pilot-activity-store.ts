import { catalogDistractingHosts,catalogWeb } from '../core/activity-classification-catalog';
import type { ActivityClassificationEdit,PendingClassificationSite } from '../core/pilot-activity-bridge';
import { activityDateKey as date, activityPeriodKey, type ActivityGoalChange } from '../core/activity-calendar';
import { summarizeDistractions, type DistractionSegment } from '../core/distraction-insights';
import { groupActivityUsage, topDistractingUsage, type UsageSegment } from '../core/activity-usage-groups';
import {windowsActivityKey} from './activity-app-key';
import { normalizeRestrictableExe } from './activity-restrictions';
import { checkedActivityFavicon } from './activity-favicon';
import { activityAppKey,activityAppLabel,activityPng, type ActivityPng } from '../core/activity-identity';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ACTIVITY_RETENTION_DAYS, activityAppName,activityDisplayTarget,activityMonitoring,activitySite, activityObservationSchema,
  STRICT_SITE_BUDGET_MS,conflictingActivityExclusion,windowsAppPath,activityResource,activitySettingsSchema,decideActivity,DEFAULT_ACTIVITY_SETTINGS,DISTRACTION_ALARM_MS,FIRST_DISTRACTION_REMINDER_MS,migrateActivitySettings,smartActivitySite } from '../core/pilot-activity';
import type { ActivityClassification,ActivityAnalytics,ActivityDay,ActivityObservation,ActivityPeriodDetails,ActivityPolicyDecision,ActivitySettings,ActivityStatus,ActivityUsage } from '../core/pilot-activity';

const M=60_000;
const maxGapMs=65_000;
const safe=(at:number)=>Number.isSafeInteger(at)&&at>=0&&at<8_640_000_000_000_000;
const midnight=(at:number,days:number)=>{const d=new Date(at);return new Date(d.getFullYear(),d.getMonth(),d.getDate()+days).getTime();};
const hash=(resource:string)=>createHash('sha256').update(resource).digest('hex');
const correctionKey=(resource:string)=>/^youtube:[A-Za-z0-9_-]{11}$/.test(resource);
const none:ActivityPolicyDecision={record:false,classification:'uncertain',action:'none',reason:'invalid-or-stale'};

const choiceKey=(kind:'app'|'site',target:string,appKey?:string)=>kind+'|'+(kind==='site'?activitySite(target)?.host:appKey??activityAppName(target));
const seedRule=(target:string,mode:'always'|'smart'='always'):PendingClassificationSite=>({kind:'site',id:'seedsite:'+hash(target).slice(0,32),mode,target,label:mode==='smart'?'YouTube':catalogWeb(target)?.name});
const defaultSites=[...new Set(catalogDistractingHosts)].map(target=>seedRule(target)).concat(seedRule('youtube.com','smart'),seedRule('m.youtube.com','smart'));

export function createPilotActivityStore(db:DatabaseSync){
  db.exec("CREATE TABLE IF NOT EXISTS pilot_activity_settings (id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_usage (id INTEGER PRIMARY KEY,date TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('app','site','idle')),target TEXT NOT NULL,source_app TEXT NOT NULL,classification TEXT NOT NULL,start_at INTEGER NOT NULL,end_at INTEGER NOT NULL CHECK(end_at>start_at));"+
    "CREATE INDEX IF NOT EXISTS pilot_activity_usage_date ON pilot_activity_usage(date);"+
    "CREATE INDEX IF NOT EXISTS pilot_activity_usage_resource ON pilot_activity_usage(kind,target);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_strict_password(id INTEGER PRIMARY KEY CHECK(id=1),verifier TEXT NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_strict_budget(date TEXT PRIMARY KEY,used_ms INTEGER NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_days(date TEXT PRIMARY KEY,study_ms INTEGER NOT NULL DEFAULT 0,interrupts INTEGER NOT NULL DEFAULT 0,switches INTEGER NOT NULL DEFAULT 0);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_migration (id INTEGER PRIMARY KEY CHECK(id=1));"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_legacy_settings (id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_favicons(host TEXT PRIMARY KEY,png TEXT NOT NULL,seen_at INTEGER NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_icons(target TEXT PRIMARY KEY,png TEXT NOT NULL,seen_at INTEGER NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_goal_changes (date TEXT PRIMARY KEY,minutes INTEGER NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS pilot_activity_corrections(key TEXT PRIMARY KEY,classification TEXT NOT NULL,updated_at INTEGER NOT NULL);");
  db.exec("CREATE TABLE IF NOT EXISTS pilot_activity_classifications (key TEXT PRIMARY KEY,kind TEXT NOT NULL,target TEXT NOT NULL,app_key TEXT,choice TEXT NOT NULL CHECK(choice IN ('productive','distracting','uncertain','removed')))");
  const choices=new Map<string,ActivityClassificationEdit&{removed?:boolean}>();
  for(const row of db.prepare('SELECT key,kind,target,app_key,choice FROM pilot_activity_classifications').all()){
    if((row.kind==='app'||row.kind==='site')&&typeof row.key==='string'&&typeof row.target==='string'&&
      (row.choice==='productive'||row.choice==='distracting'||row.choice==='uncertain'||row.choice==='removed'))
      choices.set(row.key,{kind:row.kind,target:row.target,appKey:typeof row.app_key==='string'?row.app_key:undefined,
        classification:row.choice==='removed'?'uncertain':row.choice,removed:row.choice==='removed'});
  }
  const putChoice=db.prepare('INSERT INTO pilot_activity_classifications VALUES(?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET target=excluded.target,app_key=excluded.app_key,choice=excluded.choice');
  const deleteChoice=db.prepare('DELETE FROM pilot_activity_classifications WHERE key=?');
  // Keep every historical row; old entries have no reliable Windows app ID.
  const columns=new Set(db.prepare('PRAGMA table_info(pilot_activity_usage)').all().map(row=>row.name));
  if(!columns.has('app_key'))db.exec("ALTER TABLE pilot_activity_usage ADD COLUMN app_key TEXT NOT NULL DEFAULT ''");
  if(!columns.has('catalog_id'))db.exec("ALTER TABLE pilot_activity_usage ADD COLUMN catalog_id TEXT NOT NULL DEFAULT ''");
  if(!columns.has('app_label'))db.exec("ALTER TABLE pilot_activity_usage ADD COLUMN app_label TEXT NOT NULL DEFAULT ''");
  db.exec("CREATE INDEX IF NOT EXISTS pilot_activity_usage_app_key ON pilot_activity_usage(app_key) WHERE kind='app' AND app_key<>''");
  let settings:ActivitySettings;
  const priorBody=db.prepare('SELECT body FROM pilot_activity_settings WHERE id=1').get()?.body;
  let legacyBody:string|undefined;
  try{const decoded:unknown=JSON.parse(String(priorBody));settings=migrateActivitySettings(decoded);if(typeof priorBody==='string'&&!activitySettingsSchema.safeParse(decoded).success)legacyBody=priorBody;}
  catch{settings=activitySettingsSchema.parse(DEFAULT_ACTIVITY_SETTINGS);}
  const firstLegacyOpen=!!legacyBody&&db.prepare('INSERT OR IGNORE INTO pilot_activity_migration VALUES(1)').run().changes>0;
  let migrationDay:string|undefined;
  const hasLegacyFocus=!!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pilot_activity_focus'").get();
  const putSettings=db.prepare('INSERT INTO pilot_activity_settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body');
  const putGoal=db.prepare('INSERT INTO pilot_activity_goal_changes(date,minutes) VALUES(?,?) ON CONFLICT(date) DO UPDATE SET minutes=excluded.minutes');
  function persist(next:ActivitySettings,goalAt?:number){
    transact(()=>{if(legacyBody)db.prepare('INSERT OR IGNORE INTO pilot_activity_legacy_settings VALUES(1,?)').run(legacyBody);putSettings.run(JSON.stringify(next));if(goalAt!==undefined&&safe(goalAt)&&next.dailyGoalMinutes!==settings.dailyGoalMinutes)putGoal.run(date(goalAt),next.dailyGoalMinutes);});
    legacyBody=undefined;
  }
  const append=db.prepare('INSERT INTO pilot_activity_usage(date,kind,target,source_app,classification,start_at,end_at,app_key,app_label,catalog_id) VALUES(?,?,?,?,?,?,?,?,?,?)');
  const extend=db.prepare('UPDATE pilot_activity_usage SET end_at=? WHERE id=? AND date=? AND end_at=? AND kind=? AND target=? AND source_app=? AND classification=? AND app_key=? AND catalog_id=?');
  const selectedIntervals=db.prepare("SELECT date,kind,target,app_key AS appKey,app_label AS appLabel,catalog_id AS catalogId,CASE WHEN classification='neutral' THEN 'uncertain' ELSE classification END AS classification,start_at AS startAt,end_at AS endAt FROM pilot_activity_usage "+
    "WHERE date BETWEEN ? AND ? AND kind IN ('app','site') AND classification IN ('productive','distracting','neutral','uncertain') ORDER BY date,start_at,end_at,id");
  const switchRow=db.prepare('INSERT INTO pilot_activity_days(date,switches,interrupts) VALUES(?,1,?) ON CONFLICT(date) DO UPDATE SET switches=switches+1,interrupts=interrupts+excluded.interrupts');
  let cursor:number|undefined, segment:number|bigint|undefined, pruned:string|undefined;
  type Pending={event:ActivityObservation;kind:'idle'|'app'|'site';target:string;app:string;appKey:string;appLabel:string;catalogId:string;classification:ActivityPolicyDecision['classification'];action:ActivityPolicyDecision['action'];key:string|undefined};
  let pending:Pending|undefined;
  let distraction:{key:string;since:number;lastReminderAt?:number}|undefined;
  const getBudget=db.prepare('SELECT used_ms FROM pilot_activity_strict_budget WHERE date=?');
  const chargeBudget=db.prepare('INSERT INTO pilot_activity_strict_budget VALUES(?,?) ON CONFLICT(date) DO UPDATE SET used_ms=MIN(?,used_ms+excluded.used_ms)');
  const remainingBudget=(at:number)=>Math.max(0,STRICT_SITE_BUDGET_MS-Number(getBudget.get(date(at))?.used_ms??0));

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
          if(!(segment!==undefined&&extend.run(to,segment,day,from,active.kind,active.target,active.app,active.classification,active.appKey,active.catalogId).changes))
            segment=append.run(day,active.kind,active.target,active.app,active.classification,from,to,active.appKey,active.appLabel,active.catalogId).lastInsertRowid;
          if(settings.strictBlock&&active.kind!=='idle'&&active.classification==='distracting'&&active.action!=='block')
            chargeBudget.run(day,Math.min(to-from,STRICT_SITE_BUDGET_MS),STRICT_SITE_BUDGET_MS);
          from=to;
        }});
      }
      if(end<at){pending=undefined;segment=undefined;distraction=undefined;}
    }
    cursor=at;
    const cutoff=midnight(at,-(ACTIVITY_RETENTION_DAYS-1)), first=date(cutoff);
    // Do not delete on the migration day of the first open. Normal future opens/date rollovers enforce retention independently of monitoring.
    if(firstLegacyOpen)migrationDay??=first;
    if(pruned!==first&&migrationDay!==first){
      transact(()=>{db.prepare('DELETE FROM pilot_activity_usage WHERE date<?').run(first);db.prepare('DELETE FROM pilot_activity_days WHERE date<?').run(first);db.prepare('DELETE FROM pilot_activity_corrections WHERE updated_at<?').run(cutoff);
        if(hasLegacyFocus)db.prepare('DELETE FROM pilot_activity_focus WHERE COALESCE(ended_at,checkpoint_at)<?').run(cutoff);});
      db.prepare('DELETE FROM pilot_activity_icons WHERE seen_at<?').run(cutoff);
      db.prepare('DELETE FROM pilot_activity_favicons WHERE seen_at<?').run(cutoff);
      db.prepare('DELETE FROM pilot_activity_strict_budget WHERE date<?').run(date(at));
      pruned=first;
    }
  }
  function status(at=Date.now()):ActivityStatus{
    advance(at);
    return {monitoring:activityMonitoring(settings)};
  }
  function decision(event:ActivityObservation,keyHint?:string){
    const pathKey=event.kind==='app'&&event.appPath?windowsActivityKey(undefined,event.appPath):undefined;
    const choice=event.kind==='app'||event.kind==='site'?(choices.get(choiceKey(event.kind,event.target??'',event.appKey))??(pathKey?choices.get(choiceKey('app',event.target??'',pathKey)):undefined))?.classification:undefined;
    const base=decideActivity(settings,event,{monitoring:activityMonitoring(settings)},{choice});
    const key=keyHint??activityResource(event,base.ruleId);
    const track=distraction?.key===key?distraction:undefined;
    const strict=settings.strictBlock===true&&base.classification==='distracting'&&base.record;
    const canBlock=event.kind==='site'?event.canBlockSite===true:event.kind==='app'&&event.canBlockApp!==false&&
      !!normalizeRestrictableExe(settings.rules.find(rule=>rule.id===base.ruleId)?.target??'');
    if(strict&&canBlock&&remainingBudget(event.at)===0)
      return {key,verdict:{...base,action:'block' as const,reason:'daily-limit'}};
    const effective=settings.strictBlock?{...settings,reminders:false}:settings;
    const verdict=decideActivity(effective,event,{monitoring:activityMonitoring(settings)},{
      choice,...(track&&{distractedSince:track.since,lastReminderAt:track.lastReminderAt}),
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
    pending=verdict.record&&event.kind!=='unknown'?{event,kind:event.kind,target:activityDisplayTarget(event)??'',app:activityAppName(event.app),
      appKey:event.kind==='app'?activityAppKey(event.appKey)??'':'',appLabel:event.kind==='app'?activityAppLabel(event.appLabel)??'':'',catalogId:event.catalogId??'',classification:verdict.classification,action:verdict.action,key}:undefined;
    if(!pending||pending.classification!=='distracting'||!key)distraction=undefined;
    else if(distraction?.key!==key)distraction={key,since:event.at};
    else if(verdict.action==='remind')distraction.lastReminderAt=event.at;
    if(before&&pending&&before.kind!=='idle'&&pending.kind!=='idle'&&(before.key!==pending.key||before.appKey!==pending.appKey))
      switchRow.run(date(event.at),Number(before.classification==='productive'&&pending.classification==='distracting'));
    return verdict;
  }
  function analytics(at=Date.now()):ActivityAnalytics{
    advance(at);
    const first=date(midnight(at,-(ACTIVITY_RETENTION_DAYS-1))), last=date(at);
    const totals=db.prepare("SELECT date,SUM(CASE WHEN kind!='idle' THEN end_at-start_at ELSE 0 END) AS observedMs,"+
      "SUM(CASE WHEN classification='productive' THEN end_at-start_at ELSE 0 END) AS productiveMs,"+
      "SUM(CASE WHEN classification='distracting' THEN end_at-start_at ELSE 0 END) AS distractingMs,"+
      "0 AS neutralMs,"+
      "SUM(CASE WHEN classification IN ('neutral','uncertain') THEN end_at-start_at ELSE 0 END) AS uncertainMs,"+
      "SUM(CASE WHEN kind='idle' THEN end_at-start_at ELSE 0 END) AS idleMs FROM pilot_activity_usage WHERE date BETWEEN ? AND ? GROUP BY date").all(first,last) as unknown as Array<Partial<ActivityDay>&{date:string}>;
    const transitions=db.prepare('SELECT date,interrupts AS interruptions,switches FROM pilot_activity_days WHERE date BETWEEN ? AND ?').all(first,last) as unknown as Array<Partial<ActivityDay>&{date:string}>;
    const days=Array.from({length:ACTIVITY_RETENTION_DAYS},(_,i)=>{
      const key=date(midnight(at,i-ACTIVITY_RETENTION_DAYS+1));
      const usageDay=totals.find(row=>row.date===key), transitionDay=transitions.find(row=>row.date===key);
      return {date:key,recorded:!!(usageDay||transitionDay),observedMs:0,productiveMs:0,distractingMs:0,neutralMs:0,uncertainMs:0,idleMs:0,studyMs:0,interruptions:0,switches:0,
        ...usageDay,...transitionDay};
    });
    const usageByDay:Record<string,ActivityUsage[]>={};
    const weekly=new Map<string,ActivityUsage>();
    const firstWeek=activityPeriodKey('week',last), firstMonth=activityPeriodKey('month',last), week=days.filter(day=>day.date>=firstWeek);
    const records=db.prepare("SELECT date,kind,target,classification,app_key AS appKey,MAX(app_label) AS appLabel,SUM(end_at-start_at) AS durationMs FROM pilot_activity_usage "+
      "WHERE date BETWEEN ? AND ? AND kind IN ('app','site') GROUP BY date,kind,target,app_key,classification ORDER BY date,durationMs DESC,target").all(first,last) as unknown as Array<ActivityUsage&{date:string}>;
    for(const {date:day,appKey,appLabel,...record} of records){
      const item:ActivityUsage={...record,classification:String(record.classification)==='neutral'?'uncertain':record.classification,...(activityAppKey(appKey)&&{appKey}),...(activityAppLabel(appLabel)&&{appLabel})};
      const values=usageByDay[day]??= [];
      if(values.length<100)values.push(item);
      if(day>=firstWeek){const key=[item.kind,item.appKey??item.target,item.classification].join('\0');const known=weekly.get(key);
        if(known)known.durationMs+=item.durationMs;else weekly.set(key,{...item});}
    }
    const usage=[...weekly.values()].sort((a,b)=>b.durationMs-a.durationMs).slice(0,100);
    const intervalsByDay=new Map<string,UsageSegment[]>();
    for(const raw of selectedIntervals.all(first,last) as unknown as UsageSegment[]){
      const intervals=intervalsByDay.get(raw.date)??[];
      if(!intervalsByDay.has(raw.date))intervalsByDay.set(raw.date,intervals);
      intervals.push({...raw,appKey:activityAppKey(raw.appKey),appLabel:activityAppLabel(raw.appLabel)});
    }
    function buildPeriod(selected:readonly ActivityDay[]):ActivityPeriodDetails {
      const intervals=selected.flatMap(item=>intervalsByDay.get(item.date)??[]);
      const distractions=summarizeDistractions(intervals.filter((row):row is UsageSegment&DistractionSegment=>row.classification==='distracting'));
      const groups=groupActivityUsage(intervals);
      return {distractions,usageGroups:groups,topDistractions:topDistractingUsage(groups)};
    }
    function calendarReports(range:'week'|'month'){
      const buckets=new Map<string,ActivityDay[]>();
      for(const day of days){const key=activityPeriodKey(range,day.date); const bucket=buckets.get(key)??[];bucket.push(day);buckets.set(key,bucket);}
      return Object.fromEntries([...buckets].map(([key,bucket])=>[key,buildPeriod(bucket)]));
    }
    const weeks=calendarReports('week'),months=calendarReports('month');
    const periodDetails={byDay:Object.fromEntries(days.map(item=>[item.date,buildPeriod([item])])),week:weeks[firstWeek]!,month:months[firstMonth]!};
    const latestGoal=db.prepare('SELECT minutes FROM pilot_activity_goal_changes WHERE date<=? ORDER BY date DESC LIMIT 1').get(last)?.minutes;
    const futureGoal=db.prepare('SELECT 1 FROM pilot_activity_goal_changes WHERE date>? LIMIT 1').get(last);
    if(safe(at)&&!futureGoal&&(latestGoal??0)!==settings.dailyGoalMinutes)putGoal.run(last,settings.dailyGoalMinutes);
    const goalChanges=db.prepare('SELECT date,minutes FROM pilot_activity_goal_changes WHERE date<=? AND (date>=? OR date=(SELECT MAX(date) FROM pilot_activity_goal_changes WHERE date<?)) ORDER BY date').all(last,first,first).map(row=>({date:String(row.date),minutes:Number(row.minutes)} satisfies ActivityGoalChange));
    const calendar={earliestDate:days.find(day=>day.recorded)?.date??last,goalChanges,weeks,months};
    return {today:days.at(-1)!,week,days,usage,usageByDay,periodDetails,calendar,dailyGoalMs:settings.dailyGoalMinutes*M,status:status(at)};
  }
  type Change={kind:'site'|'app';target:string;appKey?:string;classification:ActivityClassification|'removed'|'default'};
  function setClassifications(entries:readonly Change[],next?:ActivitySettings,at=Date.now()){
    const validated=next&&activitySettingsSchema.parse(next);
    advance(at);
    transact(()=>{
      for(const row of entries){
        const key=choiceKey(row.kind,row.target,row.appKey);
        if(row.classification==='default')deleteChoice.run(key);
        else putChoice.run(key,row.kind,row.target,row.appKey??null,row.classification);
      }
      if(validated)persist(validated,at);
    });
    for(const row of entries){
      const key=choiceKey(row.kind,row.target,row.appKey);
      if(row.classification==='default')choices.delete(key);
      else choices.set(key,{...row,classification:row.classification==='removed'?'uncertain':row.classification,removed:row.classification==='removed'});
    }
    if(validated)settings=validated;
    pending=undefined;segment=undefined;distraction=undefined;
  }
  function pendingClassificationSites(){
    const pendingSites=new Map(defaultSites.map(rule=>[rule.target,rule]));
    for(const row of choices.values())if(row.kind==='site'&&row.classification==='distracting')pendingSites.set(row.target,seedRule(row.target));
    return [...pendingSites.values()].filter(rule=>{
      const choice=choices.get(choiceKey('site',rule.target));
      return (!choice||choice.classification==='distracting')&&
        !settings.rules.some(active=>active.kind==='site'&&activitySite(active.target)?.host===rule.target&&activitySite(active.target)?.route==='/')&&
        !settings.excludeSites.some(target=>conflictingActivityExclusion(rule,target));
    });
  }
  function classificationLabels(analytics:ActivityAnalytics){
    const labels:Record<string,ActivityClassification>=Object.create(null);
    const periods=Object.values(analytics.calendar?.months??{});
    for(const period of periods)for(const group of period.usageGroups)for(const source of group.sources){
      const key=choiceKey(source.kind,source.target,source.appKey);
      const active=settings.rules.find(rule=>rule.kind===source.kind&&(rule.kind==='site'?activitySite(rule.target)?.host===source.target&&activitySite(rule.target)?.route==='/':
        activityAppName(rule.target)===source.target&&(!source.appKey||rule.id.endsWith(':'+source.appKey)||!windowsAppPath(rule.target))));
      const choice=choices.get(key)?.classification??(active?.mode==='always'?'distracting':undefined);
      if(choice)labels[key]=choice;
      else if(source.kind==='site'&&catalogWeb(source.target)?.classification==='productive')labels[key]='productive';
    }
    return labels;
  }
  return {
    setClassifications,pendingClassificationSites,classificationLabels,
    classificationChoice:(kind:'site'|'app',target:string,appKey?:string)=>choices.get(choiceKey(kind,target,appKey)),
    getSettings:()=>activitySettingsSchema.parse(settings),
    replaceSettingsWithoutPruning(value:ActivitySettings){
      const next=activitySettingsSchema.parse(value);persist(next);settings=next;
      pending=undefined;segment=undefined;distraction=undefined;
    },
    setSettings(value:ActivitySettings,at=Date.now()){
      const next=activitySettingsSchema.parse(value);advance(at);persist(next,at);settings=next;
      pending=undefined;segment=undefined;distraction=undefined;return status(at);
    },
    observe, analytics, status,
    getStrictVerifier(){const value=db.prepare('SELECT verifier FROM pilot_activity_strict_password WHERE id=1').get()?.verifier;return typeof value==='string'?value:undefined;},
    setStrictVerifier(value:string){db.prepare('INSERT INTO pilot_activity_strict_password VALUES(1,?) ON CONFLICT(id) DO UPDATE SET verifier=excluded.verifier').run(value);},
    clearStrictVerifier(){db.exec('DELETE FROM pilot_activity_strict_password');},
    strictRemaining(at=Date.now()){advance(at);return remainingBudget(at);},
    wantsFavicon(host:string,at=Date.now()){
      if(!safe(at)||activitySite(host)?.host!==host)return false;
      const seen=db.prepare('SELECT seen_at FROM pilot_activity_favicons WHERE host=?').get(host)?.seen_at;
      return typeof seen!=='number'||at-seen>=7*24*60*M;
    },
    saveFavicon(host:string,png:ActivityPng,at=Date.now()){
      if(!safe(at)||activitySite(host)?.host!==host||!checkedActivityFavicon(png))return false;
      transact(()=>{
        db.prepare('INSERT INTO pilot_activity_favicons VALUES(?,?,?) ON CONFLICT(host) DO UPDATE SET png=excluded.png,seen_at=excluded.seen_at').run(host,png,at);
        db.exec('DELETE FROM pilot_activity_favicons WHERE host IN (SELECT host FROM pilot_activity_favicons ORDER BY seen_at DESC,host LIMIT -1 OFFSET 400)');
      });
      return true;
    },
    siteIcons(){
      const rows=db.prepare("SELECT host,png FROM pilot_activity_favicons WHERE EXISTS (SELECT 1 FROM pilot_activity_usage u WHERE u.kind='site' AND u.target=pilot_activity_favicons.host) ORDER BY seen_at DESC LIMIT 120").all();
      return Object.fromEntries(rows.flatMap(({host,png})=>typeof host==='string'&&activityPng(png)?[[host,png as ActivityPng]]:[]));
    },
    saveAppIcon(target:string,png:ActivityPng,at:number){
      if(!safe(at)||!activityPng(png)||(!activityAppKey(target)&&(target!==activityAppName(target)||!target.endsWith('.exe')||target.length>250)))return;
      db.prepare('INSERT INTO pilot_activity_icons VALUES(?,?,?) ON CONFLICT(target) DO UPDATE SET png=excluded.png,seen_at=excluded.seen_at').run(target,png,at);
    },
    appIcon(target:string){
      return activityPng(db.prepare('SELECT png FROM pilot_activity_icons WHERE target=?').get(target)?.png);
    },
    appIcons(){
      const rows=db.prepare("SELECT target,png FROM pilot_activity_icons WHERE EXISTS (SELECT 1 FROM pilot_activity_usage u WHERE u.kind='app' AND u.app_key<>'' AND u.app_key=pilot_activity_icons.target) OR EXISTS (SELECT 1 FROM pilot_activity_usage u WHERE u.kind='app' AND u.app_key='' AND u.target=pilot_activity_icons.target) ORDER BY seen_at DESC LIMIT 80").all();
      return Object.fromEntries(rows.flatMap(({target,png})=>typeof target==='string'&&activityPng(png)?[[target,png as ActivityPng]]:[]));
    },
    flush(at=Date.now()){advance(at);},
    reassess(at=Date.now()){
      if(!pending)return;
      const event={...pending.event,at};
      return {event,verdict:observe(event)};
    },
    check(event:ActivityObservation){return decision(event).verdict;},
    dailyClock(event:ActivityObservation,verdict:ActivityPolicyDecision){
      if(!settings.strictBlock||(event.kind!=='site'&&event.kind!=='app')||!verdict.record||
        verdict.classification!=='distracting'||verdict.action==='block')return;
      const remaining=remainingBudget(event.at);
      if(remaining<=0)return;
      return {mode:'daily' as const,since:event.at+remaining-STRICT_SITE_BUDGET_MS,
        deadline:event.at+remaining,interval:STRICT_SITE_BUDGET_MS,sound:settings.clockSound===true};
    },
    reminderClock(at=Date.now()){
      if(settings.strictBlock||!settings.reminders||!activityMonitoring(settings)||!pending||!distraction||
        pending.classification!=='distracting'||!pending.key)return;
      const verdict=decision({...pending.event,at}).verdict;
      if(verdict.action==='block'||!verdict.record)return;
      const alarmUntil=distraction.lastReminderAt===undefined?undefined:distraction.lastReminderAt+DISTRACTION_ALARM_MS;
      const since=alarmUntil??distraction.since;
      const interval=FIRST_DISTRACTION_REMINDER_MS;
      return {since,deadline:since+interval,interval,sound:settings.clockSound===true,
        ...(alarmUntil!==undefined&&at<alarmUntil&&{alarmUntil})};
    },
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
    dailyReportData(day:string,at=Date.now()){
      // The most recently due slot can refer to either of the two completed local days.
      // Never export host or process data.
      if(!safe(at)||(day!==date(midnight(at,-1))&&day!==date(midnight(at,-2))))return;
      advance(at);
      const row=db.prepare("SELECT SUM(end_at-start_at) AS observed,"+
        "SUM(CASE WHEN classification='productive' THEN end_at-start_at ELSE 0 END) AS productive,"+
        "SUM(CASE WHEN classification='distracting' THEN end_at-start_at ELSE 0 END) AS distracting,"+
        "SUM(CASE WHEN classification IN ('neutral','uncertain') THEN end_at-start_at ELSE 0 END) AS uncertain "+
        "FROM pilot_activity_usage WHERE date=? AND kind IN ('app','site')").get(day);
      if(!row||Number(row.observed)<=0)return;
      return {observedMinutes:Math.round(Number(row.observed)/M),productiveMinutes:Math.round(Number(row.productive)/M),
        distractingMinutes:Math.round(Number(row.distracting)/M),uncertainMinutes:Math.round(Number(row.uncertain)/M)};
    },
    clear(at=Date.now()){
      advance(at);
      transact(()=>{
        if(!settings.strictBlock)db.exec('DELETE FROM pilot_activity_strict_budget');
        db.exec('DELETE FROM pilot_activity_usage; DELETE FROM pilot_activity_days; DELETE FROM pilot_activity_corrections; DELETE FROM pilot_activity_icons; DELETE FROM pilot_activity_favicons;');
        if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pilot_activity_focus'").get())db.exec('DELETE FROM pilot_activity_focus;');
      });
      pending=undefined;cursor=safe(at)?at:undefined;segment=undefined;distraction=undefined;return status(at);
    },
  };
}
export type PilotActivityStore=ReturnType<typeof createPilotActivityStore>;
