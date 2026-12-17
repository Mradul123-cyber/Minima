import { z } from 'zod';

export const ACTIVITY_RETENTION_DAYS=60;
const MINUTE=60_000;
const studyApps=new Set(['anki.exe','geogebra.exe','geogebra-classic.exe','geogebra-classic-6.exe']);
const studyHosts=new Set(['khanacademy.org','desmos.com','geogebra.org','ocw.mit.edu','nptel.ac.in','swayam.gov.in']);
export const activityClassification=z.enum(['productive','distracting','neutral','uncertain']);
export type ActivityClassification=z.infer<typeof activityClassification>;
export const activityPermissionsSchema=z.strictObject({
  applications:z.boolean(), browser:z.boolean(), sharing:z.enum(['never','ask','always']),
});
const short=z.string().trim().min(1).max(250);
const activityRule=z.strictObject({id:z.string().min(1).max(64),kind:z.enum(['app','site']),target:short,mode:z.enum(['always','smart'])});
export const activitySettingsSchema=z.strictObject({
  enabled:z.boolean(),reminders:z.boolean(),blocking:z.boolean(),permissions:activityPermissionsSchema,
  rules:z.array(activityRule).max(200),excludeApps:z.array(short).max(200),excludeSites:z.array(short).max(200),
  dailyGoalMinutes:z.number().int().min(0).max(1440).default(0),
}).refine(s=>new Set(s.rules.map(r=>r.id)).size===s.rules.length,'Activity rule IDs must be unique');
export type ActivitySettings=z.infer<typeof activitySettingsSchema>;
export const DEFAULT_ACTIVITY_SETTINGS:ActivitySettings={
  enabled:false,reminders:false,blocking:false,permissions:{applications:false,browser:false,sharing:'ask'},
  rules:[],excludeApps:[],excludeSites:[],dailyGoalMinutes:0,
};

const oldRule=z.object({id:z.string(),kind:z.enum(['app','site']),target:short,classification:activityClassification,restriction:z.enum(['none','allow','restrict'])});
const oldSettings=z.object({rules:z.array(oldRule).max(200),excludeApps:z.array(short).max(200),excludeSites:z.array(short).max(200),dailyGoalMinutes:z.number().int().min(0).max(1440).optional()});
export function migrateActivitySettings(value:unknown):ActivitySettings {
  const current=activitySettingsSchema.safeParse(value);
  if(current.success)return current.data;
  const prior=oldSettings.safeParse(value);
  if(!prior.success)return activitySettingsSchema.parse(DEFAULT_ACTIVITY_SETTINGS);
  const rules=prior.data.rules.filter(rule=>rule.classification==='distracting'&&rule.restriction!=='allow')
    .map(rule=>({id:rule.id,kind:rule.kind,target:rule.target,mode:'always' as const}));
  return activitySettingsSchema.parse({...DEFAULT_ACTIVITY_SETTINGS,rules,excludeApps:prior.data.excludeApps,excludeSites:prior.data.excludeSites,dailyGoalMinutes:prior.data.dailyGoalMinutes??0});
}

export const activityObservationSchema=z.strictObject({
  at:z.number().int().min(0).max(8_640_000_000_000_000),
  kind:z.enum(['app','site','idle','unknown']),target:short.optional(),app:short.optional(),private:z.boolean().optional(),
  resourceKey:z.string().min(1).max(255).optional(),
  classification:z.enum(['productive','distracting','uncertain']).optional(),
});
export type ActivityObservation=z.infer<typeof activityObservationSchema>;
export type ActivityStatus={monitoring:boolean;overrideUntil:number|null};
export type ActivityPolicyDecision={record:boolean;classification:ActivityClassification|'idle';action:'none'|'remind'|'block';reason:string;ruleId?:string};
export type ActivityDay={
  date:string;observedMs:number;productiveMs:number;distractingMs:number;neutralMs:number;uncertainMs:number;idleMs:number;studyMs:number;interruptions:number;switches:number;
};
export type ActivityUsage={kind:'app'|'site';target:string;durationMs:number;classification:ActivityClassification};
export type ActivityAnalytics={today:ActivityDay;week:ActivityDay[];days:ActivityDay[];usage:ActivityUsage[];usageByDay:Record<string,ActivityUsage[]>;dailyGoalMs:number;status:ActivityStatus};
export type ActivitySummary={period:'today'|'week';observedMinutes:number;productiveMinutes:number;distractingMinutes:number;neutralMinutes:number;uncertainMinutes:number;switches:number;goalMinutes:number};

const appName=(input?:string)=>(input??'').split(/[\\/]/u).at(-1)?.trim().toLowerCase()??'';
export const activityAppName=appName;
export function activitySite(input?:string):{host:string;route:string}|undefined {
  if(!input)return;
  try{
    const url=new URL(/^[a-z][a-z\d+.-]*:\/\//iu.test(input)?input:'https://'+input.trim());
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return;
    const host=url.hostname.toLowerCase().replace(/^www\./u,'').replace(/\.$/u,'');
    if(!host||!/^[a-z0-9.-]+$/u.test(host)||!host.includes('.'))return;
    return {host,route:url.pathname.replace(/\/+$/u,'')||'/'};
  }catch{return undefined;}
}
export function activitySiteMatches(ruleTarget:string,eventTarget:string,exactHost=false):boolean{
  const wanted=activitySite(ruleTarget),found=activitySite(eventTarget);
  return !!wanted&&!!found&&(found.host===wanted.host||(!exactHost&&found.host.endsWith('.'+wanted.host)))&&
    (wanted.route==='/'||found.route===wanted.route||found.route.startsWith(wanted.route+'/'));
}
export function smartActivitySite(input?:string):boolean{
  return activitySite(input)?.host==='youtube.com';
}
export function activityMonitoring(settings:ActivitySettings):boolean{
  return settings.enabled&&(settings.permissions.applications||settings.permissions.browser);
}
export function activityDisplayTarget(event:ActivityObservation):string|undefined{
  if(event.kind==='app')return appName(event.target)||undefined;
  if(event.kind==='site')return activitySite(event.target)?.host;
}
export function activityResource(event:ActivityObservation,ruleId?:string):string|undefined{
  if(event.kind==='app'){const name=appName(event.target);return name?'app:'+(ruleId??name):undefined;}
  if(event.kind==='site'){
    const site=activitySite(event.target);
    if(!site)return;
    if(site.host==='youtube.com'&&/^youtube:[A-Za-z0-9_-]{11}$/.test(event.resourceKey??''))return event.resourceKey;
    return 'site:'+site.host+site.route;
  }
}
export function decideActivity(settings:ActivitySettings,event:ActivityObservation,status:ActivityStatus,
  context:{distractedSince?:number;lastReminderAt?:number;resourceOverrideUntil?:number}={}):ActivityPolicyDecision{
  const ignore=(reason:string):ActivityPolicyDecision=>({record:false,classification:'uncertain',action:'none',reason});
  if(event.private||event.kind==='unknown')return ignore(event.private?'private':'unknown');
  if(!status.monitoring||!activityMonitoring(settings))return ignore('monitoring-disabled');
  if(event.kind==='idle')return {record:true,classification:'idle',action:'none',reason:'idle-not-distraction'};
  if(event.kind==='app'&&!settings.permissions.applications||event.kind==='site'&&!settings.permissions.browser)return ignore('permission-disabled');
  const display=activityDisplayTarget(event);
  if(!display||!event.target)return ignore('invalid-target');
  const app=event.kind==='app'?display:appName(event.app);
  if(app&&settings.excludeApps.some(item=>appName(item)===app)||
    event.kind==='site'&&settings.excludeSites.some(item=>activitySiteMatches(item,event.target!)))return ignore('never-track');
  const rule=settings.rules.filter(item=>item.kind===event.kind&&(item.kind==='app'
    ? appName(item.target)===display:activitySiteMatches(item.target,event.target!,true)))
    .sort((a,b)=>b.target.length-a.target.length)[0];
  const classification=rule?.mode==='always'?'distracting':rule?.mode==='smart'&&smartActivitySite(event.target)
    ? event.classification??'uncertain':(event.kind==='app'?studyApps.has(display):studyHosts.has(display))?'productive':'uncertain';
  const base={record:true,classification,...(rule&&{ruleId:rule.id})};
  if(classification!=='distracting')return {...base,action:'none',reason:'observed'};
  if((context.resourceOverrideUntil??0)>event.at)return {...base,action:'none',reason:'resource-override'};
  if(settings.blocking&&rule&&(event.kind==='site'||/^[a-z]:[\\/]/iu.test(rule.target)))return {...base,action:'block',reason:'confident-distraction'};
  if(settings.reminders&&context.distractedSince!==undefined&&event.at-context.distractedSince>=2*MINUTE&&
    (context.lastReminderAt===undefined||event.at-context.lastReminderAt>=10*MINUTE))
    return {...base,action:'remind',reason:'continuous-distraction'};
  return {...base,action:'none',reason:'observed'};
}
