import { activityIdentity, activityAppLabel } from './activity-identity';
import { catalogById, catalogWeb } from './activity-classification-catalog';
import { activityAppName, activitySite } from './pilot-activity';

export type UsageSegment = {date:string;kind:'app'|'site';target:string;appKey?:string;appLabel?:string;catalogId?:string;startAt:number;endAt:number;classification:'productive'|'distracting'|'neutral'|'uncertain'};
type Durations = {durationMs:number;productiveMs:number;distractingMs:number;neutralMs:number;uncertainMs:number};
export type UsageGroupSource = Durations & {id:string;kind:'app'|'site';target:string;appKey?:string;appLabel?:string;name:string};
export type UsageGroup = Durations & {id:string;name:string;sources:UsageGroupSource[]};

const products = [
  ['ChatGPT',['chatgpt.exe'],['chatgpt.com','chat.openai.com']],
  ['YouTube',[],['youtube.com','m.youtube.com','youtu.be']],
  ['Discord',['discord.exe'],['discord.com','discordapp.com']],
  ['Spotify',['spotify.exe'],['spotify.com','open.spotify.com']],
  ['Slack',['slack.exe'],['slack.com','app.slack.com']],
  ['WhatsApp',['whatsapp.exe'],['whatsapp.com','web.whatsapp.com']],
  ['Microsoft Teams',['teams.exe','ms-teams.exe'],['teams.microsoft.com','teams.live.com']],
  ['Microsoft Outlook',['outlook.exe','olk.exe'],['outlook.live.com','outlook.office.com']],
  ['Calculator',['calculatorapp.exe','calc.exe'],[]],
] as const;
const known = new Map<string,string>();
for (const [name, apps, hosts] of products) {
  for (const app of apps) known.set('app:'+app,name);
  for (const host of hosts) known.set('site:'+host,name);
}
const shared = new Set(['electron.exe','applicationframehost.exe','runtimebroker.exe','msedge_proxy.exe','chrome_proxy.exe','svchost.exe','rundll32.exe','dllhost.exe','java.exe','javaw.exe','python.exe','pythonw.exe','node.exe','wscript.exe','cscript.exe','dotnet.exe','mshta.exe','chrome.exe','msedge.exe','firefox.exe','brave.exe']);
const counts = ():Durations => ({durationMs:0,productiveMs:0,distractingMs:0,neutralMs:0,uncertainMs:0});
const sorted = <T extends {durationMs:number;id:string}>(a:T,b:T) => b.durationMs-a.durationMs || compare(a.id,b.id);
const compare = (a:string,b:string) => a < b ? -1 : a > b ? 1 : 0;
export function topDistractingUsage(groups:readonly UsageGroup[]):UsageGroup[] {
  return groups.filter(group=>Number.isFinite(group.distractingMs)&&group.distractingMs>0)
    .sort((a,b)=>b.distractingMs-a.distractingMs||compare(a.id,b.id)).slice(0,3);
}

type Interval = {group:UsageGroup;source:UsageGroupSource;classification:UsageSegment['classification'];start:number;end:number};

export function groupActivityUsage(segments:readonly UsageSegment[]):UsageGroup[] {
  const rows = segments.filter(s=>Number.isFinite(s.startAt)&&Number.isFinite(s.endAt)&&s.startAt<s.endAt);
  const keys = new Map<string,Set<string>>();
  const catalogIds = new Map<string,Set<string>>();
  for (const row of rows) if (row.kind==='app' && row.appKey) {
    const base = activityAppName(row.target);
    const set = keys.get(base) ?? new Set<string>();
    set.add(row.appKey);
    keys.set(base,set);
    if(row.catalogId&&catalogById(row.catalogId)){
      const trusted=catalogIds.get(row.appKey)??new Set<string>();
      trusted.add(row.catalogId);
      catalogIds.set(row.appKey,trusted);
    }
  }
  const groups = new Map<string,UsageGroup>();
  const sources = new Map<UsageGroup,Map<string,UsageGroupSource>>();
  const intervals:Interval[] = [];
  for (const row of rows) {
    const app = row.kind==='app';
    const base = app ? activityAppName(row.target) : activitySite(row.target)?.host.replace(/^www\./,'');
    if (!base) continue;
    const label = app ? activityAppLabel(row.appLabel) : undefined;
    const product = known.get(row.kind+':'+base);
    const candidates = keys.get(base);
    const identity = row.appKey ?? (app && !shared.has(base) && candidates?.size===1 ? [...candidates][0] : undefined);
    const associated = row.appKey ? catalogIds.get(row.appKey) : undefined;
    const catalogId = row.catalogId ?? (associated?.size===1 ? [...associated][0] : undefined);
    // Only verified Windows identity can supply a catalog match. A website's
    // group is safe to derive directly from its observed top-level hostname.
    const entry = app ? (catalogId ? catalogById(catalogId) : undefined) : catalogWeb(base);
    const name = label ?? activityIdentity(row.kind,app ? row.target : base).name;
    const sourceId = app ? (identity ? 'app:key:'+identity : 'app:legacy:'+base) : 'site:'+base;
    const groupId = entry ? 'product:catalog:'+entry.id : product ? 'product:'+product : sourceId;
    let group = groups.get(groupId);
    if (!group) {
      group = {id:groupId,name:entry?.name ?? product ?? name,sources:[],...counts()};
      groups.set(groupId,group);
      sources.set(group,new Map());
    }
    const map = sources.get(group)!;
    let source = map.get(sourceId);
    if (!source) {
      source = {id:sourceId,kind:row.kind,target:app ? row.target : base,appKey:app ? identity : undefined,appLabel:label,name,...counts()};
      map.set(sourceId,source);
    } else if (label && (!source.appLabel || compare(label,source.appLabel)<0)) {
      source.appLabel=label;
      source.name=label;
      source.target=row.target;
    }
    intervals.push({group,source,classification:row.classification,start:row.startAt,end:row.endAt});
  }

  // Foreground time is exclusive. Earliest record wins, with the more specific
  // site/keyed evidence winning identical starts. Sweep endpoints without rescanning history.
  const rank = (i:Interval) => i.source.kind==='site' ? 0 : i.source.appKey ? 1 : 2;
  intervals.sort((a,b)=>a.start-b.start || rank(a)-rank(b) || compare(a.group.id,b.group.id) ||
    compare(a.source.id,b.source.id) || compare(a.classification,b.classification) || b.end-a.end);
  let cursor = -Infinity;
  for (const i of intervals) {
    const duration = i.end - Math.max(cursor,i.start);
    if (duration<=0) continue;
    cursor=i.end;
    for (const item of [i.source,i.group]) {
      item.durationMs+=duration;
      item[i.classification+'Ms' as keyof Omit<Durations,'durationMs'>]+=duration;
    }
  }
  return [...groups.values()].filter(g=>g.durationMs>0).map(g=>{
    const allSources = [...sources.get(g)!.values()];
    g.sources=allSources.filter(s=>s.durationMs>0).sort(sorted);
    if (!g.id.startsWith('product:')) {
      const labeled=allSources.filter(s=>s.appLabel).sort(sorted)[0];
      g.name=labeled?.name ?? g.sources[0]!.name;
    }
    return g;
  }).sort(sorted);
}
