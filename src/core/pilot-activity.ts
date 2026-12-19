import type { ActivityGoalChange } from './activity-calendar';
import type { DistractionInsights } from './distraction-insights';
import type { UsageGroup } from './activity-usage-groups';
import { z } from 'zod';
import {catalogById,catalogWeb,catalogYouTube} from './activity-classification-catalog';

export const ACTIVITY_RETENTION_DAYS=60;
const MINUTE=60_000;
export const STRICT_SITE_BUDGET_MS=30*MINUTE;
export const STRICT_DISABLE_DELAY_MS=60_000;
export const FIRST_DISTRACTION_REMINDER_MS=2*MINUTE;
export const DISTRACTION_ALARM_MS=10_000;
export const REPEAT_DISTRACTION_REMINDER_MS=FIRST_DISTRACTION_REMINDER_MS+DISTRACTION_ALARM_MS;
export const activityClassification=z.enum(['productive','distracting','uncertain']);
const legacyActivityClassification=z.enum(['productive','distracting','neutral','uncertain']);
export type ActivityClassification=z.infer<typeof activityClassification>;
export const activityPermissionsSchema=z.strictObject({
  applications:z.boolean(), browser:z.boolean(), privateWeb:z.boolean().optional(), sharing:z.enum(['never','ask','always']),
});
const short=z.string().trim().min(1).max(250);
const activityRule=z.strictObject({id:z.string().min(1).max(64),kind:z.enum(['app','site']),target:short,mode:z.enum(['always','smart']),label:z.string().trim().min(1).max(100).optional()});
export const activitySettingsSchema=z.strictObject({
  enabled:z.boolean(),reminders:z.boolean(),blocking:z.boolean(),strictBlock:z.boolean().optional(),clockSound:z.boolean().optional(),permissions:activityPermissionsSchema,
  rules:z.array(activityRule).max(200),excludeApps:z.array(short).max(200),excludeSites:z.array(short).max(200),
  dailyGoalMinutes:z.number().int().min(0).max(1440).default(0),
}).refine(s=>new Set(s.rules.map(r=>r.id)).size===s.rules.length,'Activity rule IDs must be unique');
export type ActivitySettings=z.infer<typeof activitySettingsSchema>;
export const DEFAULT_ACTIVITY_SETTINGS:ActivitySettings={
  enabled:false,reminders:false,blocking:false,permissions:{applications:false,browser:false,sharing:'ask'},
  rules:[],excludeApps:[],excludeSites:[],dailyGoalMinutes:0,
};

export function strictPreservesRules(before:ActivitySettings,after:ActivitySettings):boolean {
  return before.rules.every(rule=>after.rules.some(next=>
    next.id===rule.id&&next.kind===rule.kind&&next.target===rule.target&&next.mode===rule.mode));
}

const oldRule=z.object({id:z.string(),kind:z.enum(['app','site']),target:short,classification:legacyActivityClassification,restriction:z.enum(['none','allow','restrict'])});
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
  appKey:z.string().regex(/^win-[a-f0-9]{32}$/).optional(),appLabel:z.string().trim().min(1).max(100).optional(),
  appPath:z.string().max(250).optional(),
  catalogId:z.string().regex(/^[a-z0-9-]{1,64}$/u).optional(),
  canBlockSite:z.boolean().optional(),canBlockApp:z.boolean().optional(),
  resourceKey:z.string().min(1).max(255).optional(),
  classification:z.enum(['productive','distracting','uncertain']).optional(),
});
export type ActivityObservation=z.infer<typeof activityObservationSchema>;
export type ActivityStatus={monitoring:boolean};
export type ActivityPolicyDecision={record:boolean;classification:ActivityClassification|'idle';action:'none'|'remind'|'block';reason:string;ruleId?:string};
export type ActivityDay={
  date:string;recorded?:boolean;observedMs:number;productiveMs:number;distractingMs:number;neutralMs:number;uncertainMs:number;idleMs:number;studyMs:number;interruptions:number;switches:number;
};
export type ActivityUsage={kind:'app'|'site';target:string;appKey?:string;appLabel?:string;durationMs:number;classification:ActivityClassification};
export type ActivityPeriodDetails={
  distractions:DistractionInsights;
  usageGroups:UsageGroup[];
  topDistractions?:UsageGroup[];
};
export type ActivityPeriodReports={byDay:Record<string,ActivityPeriodDetails>;week:ActivityPeriodDetails;month:ActivityPeriodDetails};
export type ActivityAnalytics={today:ActivityDay;week:ActivityDay[];days:ActivityDay[];usage:ActivityUsage[];usageByDay:Record<string,ActivityUsage[]>;periodDetails?:ActivityPeriodReports;calendar?:{earliestDate:string;goalChanges:ActivityGoalChange[];weeks:Record<string,ActivityPeriodDetails>;months:Record<string,ActivityPeriodDetails>};dailyGoalMs:number;status:ActivityStatus};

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
type ActivityListRule=ActivitySettings['rules'][number];
export function conflictingActivityExclusion(rule:ActivityListRule,exclusion:string):boolean {
  return rule.kind==='app'?appName(rule.target)===appName(exclusion):
    activitySiteMatches(exclusion,rule.target)||activitySiteMatches(rule.target,exclusion,true);
}

export function activityListConflict(before:ActivitySettings,after:ActivitySettings):string|undefined {
  const normalize=(kind:ActivityListRule['kind'],input:string)=>{
    if(kind==='app')return appName(input);
    const site=activitySite(input);return site?site.host+site.route:input.trim().toLowerCase();
  };
  const exclusions=(state:ActivitySettings,kind:ActivityListRule['kind'])=>kind==='app'?state.excludeApps:state.excludeSites;
  for(const rule of after.rules){
    const newer=normalize(rule.kind,rule.target);
    const wasDistracting=before.rules.some(prior=>prior.kind===rule.kind&&normalize(prior.kind,prior.target)===newer);
    for(const exclusion of exclusions(after,rule.kind)){
      if(!conflictingActivityExclusion(rule,exclusion))continue;
      const excluded=normalize(rule.kind,exclusion);
      const wasExcluded=exclusions(before,rule.kind).some(prior=>normalize(rule.kind,prior)===excluded);
      if(wasDistracting&&wasExcluded)continue; // Leave existing data alone; only reject new overlaps.
      const display=(value:string)=>value.endsWith('/')?value.slice(0,-1):value;
      if(!wasDistracting)return 'Remove '+display(excluded)+' from Never track before adding it to Manage distractions.';
      return (before.strictBlock?'Turn off Strict block first. Then remove ':'Remove ')+display(newer)+' from Manage distractions before adding it to Never track.';
    }
  }
}

export function smartActivitySite(input?:string):boolean{
  return catalogYouTube(activitySite(input)?.host??'');
}
export function privateWebsiteAllowed(settings:ActivitySettings|undefined,browserGranted:boolean,monitoring:boolean){
  return !!settings?.permissions.browser&&settings.permissions.privateWeb!==false&&browserGranted&&monitoring;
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
    if(catalogYouTube(site.host)&&/^youtube:[A-Za-z0-9_-]{11}$/.test(event.resourceKey??''))return event.resourceKey;
    return 'site:'+site.host+site.route;
  }
}
export const windowsAppPath=(target:string)=>/^[a-z]:[\\/]/iu.test(target);
export function decideActivity(settings:ActivitySettings,event:ActivityObservation,status:ActivityStatus,
  context:{distractedSince?:number;lastReminderAt?:number;choice?:ActivityClassification}={}):ActivityPolicyDecision{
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
  const rule=settings.rules.filter(item=>item.kind===event.kind&&(!item.id.startsWith('seedapp:')||event.catalogId===item.id.split(':')[1])&&(item.kind==='app'
    ? appName(item.target)===display&&(!windowsAppPath(item.target)||event.appPath===undefined||
      item.target.replace(/\//gu,'\\').toLowerCase()===event.appPath)
    :activitySiteMatches(item.target,event.target!,true)))
    .sort((a,b)=>b.target.length-a.target.length)[0];
  const fallback=event.kind==='app'?(event.catalogId?catalogById(event.catalogId)?.classification:undefined):catalogWeb(display)?.classification;
  const classification=context.choice&&context.choice!=='distracting'?context.choice:
    rule?.mode==='always'?'distracting':rule?.mode==='smart'&&smartActivitySite(event.target)?event.classification??'uncertain':
    event.kind==='app'?(context.choice??fallback??'uncertain'):fallback==='productive'&&!context.choice?'productive':'uncertain';
  const base={record:true,classification,...(rule&&{ruleId:rule.id})};
  if(classification!=='distracting')return {...base,action:'none',reason:'observed'};
  if(settings.blocking&&rule&&(event.kind==='site'?event.canBlockSite===true:event.canBlockApp!==false&&windowsAppPath(rule.target)))return {...base,action:'block',reason:'confident-distraction'};
  if(settings.reminders&&context.distractedSince!==undefined&&event.at-context.distractedSince>=FIRST_DISTRACTION_REMINDER_MS&&
    (context.lastReminderAt===undefined||event.at-context.lastReminderAt>=REPEAT_DISTRACTION_REMINDER_MS))
    return {...base,action:'remind',reason:'continuous-distraction'};
  return {...base,action:'none',reason:'observed'};
}
