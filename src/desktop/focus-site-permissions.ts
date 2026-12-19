import { catalogWeb } from '../core/activity-classification-catalog';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { activitySite,activitySiteMatches,conflictingActivityExclusion,type ActivitySettings } from '../core/pilot-activity';
import type { ActivitySiteApprovalBrowser,ActivitySiteApprovalStatus } from '../core/pilot-activity-bridge';

export const SITE_APPROVAL_MS=125_000;
export const SITE_APPROVAL_REVIEW_MS=5*60_000;
const maxRules=200;
const maxSites=maxRules*2;
// Leave ample space for the authenticated envelope in the 16 KiB native frame.
const hostListBudget=12_000;
const validDomain=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const requestId=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u;
export const isSiteApprovalBrowser=(value:unknown):value is ActivitySiteApprovalBrowser=>value==='chrome'||value==='edge';

function originHosts(target:string):string[]{
  const site=activitySite(target);
  if(!site||!validDomain.test(site.host)||site.host.length>253||isIP(site.host)||/\.(?:local|localhost|internal)$/u.test(site.host))return [];
  // YouTube serves video pages on www.youtube.com; approve both specific origins, not every subdomain.
  if(site.host==='youtube.com')return ['youtube.com','www.youtube.com'];
  // Retain an explicitly entered www alias as well as the canonical host in the rule.
  try {
    const input=/^[a-z][a-z\d+.-]*:\/\//iu.test(target)?target:'https://'+target.trim();
    const host=new URL(input).hostname.toLowerCase().replace(/\.$/u,'');
    return host==='www.'+site.host&&host.length<=253?[site.host,host]:[site.host];
  }catch{return [];}
}
export function hostsForSiteApproval(settings:ActivitySettings,ids:unknown){
  if(!settings.permissions.browser||!Array.isArray(ids)||ids.length<1||ids.length>maxRules||
    !ids.every(id=>typeof id==='string'&&id.length>0&&id.length<=64))return;
  const sites=new Set<string>();
  for(const id of new Set(ids)){
    const rule=settings.rules.find(candidate=>candidate.id===id&&candidate.kind==='site');
    if(!rule||settings.excludeSites.some(target=>conflictingActivityExclusion(rule,target)))return;
    const canonical=activitySite(rule.target)?.host;
    const presetWww=rule.id.startsWith('seedsite:')&&canonical&&!canonical.startsWith('www.')&&catalogWeb(canonical)?.id===catalogWeb('www.'+canonical)?.id&&catalogWeb(canonical);
    const hosts=[...new Set([...originHosts(rule.target),...(presetWww?['www.'+canonical]:[])])].filter(host=>!settings.excludeSites.some(target=>activitySiteMatches(target,host)));
    if(!hosts.length)return;
    for(const host of hosts)sites.add(host);
  }
  const result=[...sites].sort();
  return result.length<=maxSites&&JSON.stringify(result).length<=hostListBudget?result:undefined;
}

type InboxMessage={action:'poll'|'read'|'present'|'complete'|'cancel'|'reuse';id?:unknown;granted?:unknown};
type BrowserReply={request?:{id:string;sites:string[]}};
type Pending=ActivitySiteApprovalStatus&{id:string;ruleIds:string[];until:number;origin?:string;opened?:boolean;presented?:boolean};

export function createFocusSiteApprovals(getSettings:()=>ActivitySettings|undefined,now=Date.now,
  hooks?:{onPresent:()=>void;onApproved:(ids:string[],granted:string[])=>number}){
  let item:Pending|undefined;
  function isActive(){
    if(!item||(item.state!=='pending'&&item.state!=='confirm'))return false;
    const settings=getSettings(),allowed=settings&&hostsForSiteApproval(settings,item.ruleIds);
    if(item.until<=now()||!allowed||allowed.length!==item.sites.length||allowed.some((host,i)=>host!==item?.sites[i])){
      item.state='expired';
      return false;
    }
    return true;
  }
  function cancel(){
    if(item&&(item.state==='pending'||item.state==='confirm'))item.state='cancelled';
  }
  function request(browser:ActivitySiteApprovalBrowser|undefined,ids:string[]){
    const settings=getSettings(),sites=settings&&hostsForSiteApproval(settings,ids);
    if(!sites||(browser!==undefined&&!isSiteApprovalBrowser(browser)))return false;
    item={state:'pending',browser,sites,id:randomUUID(),ruleIds:[...new Set(ids)],until:now()+SITE_APPROVAL_MS};
    return true;
  }
  function status():ActivitySiteApprovalStatus|undefined{
    isActive();
    if(!item)return;
    const {state,browser,sites,granted,rulesAdded,rulesRequested,until}=item;
    return {state,browser,sites:[...sites],expiresAt:until,...(granted&&{granted:[...granted]}),rulesAdded,rulesRequested};
  }
  function handle(browser:ActivitySiteApprovalBrowser,origin:string,data:unknown):BrowserReply|undefined{
    if(!data||typeof data!=='object'||Array.isArray(data)||!/^chrome-extension:\/\/[a-p]{32}$/u.test(origin))return;
    const body=data as InboxMessage;
    if(!['poll','read','present','complete','cancel','reuse'].includes(body.action))return;
    const active=isActive();
    if(body.action==='poll'){
      // Retry delivery only until the extension-owned page actually opens and reads the request.
      if(!active||!item||item.opened||(item.browser&&item.browser!==browser)||(item.origin&&item.origin!==origin))return {};
      item.browser=browser;item.origin=origin;
      return {request:{id:item.id,sites:[...item.sites]}};
    }
    if(!item||item.browser!==browser||item.origin!==origin||
      typeof body.id!=='string'||!requestId.test(body.id)||body.id!==item.id)return;
    if(body.action==='cancel'){
      if(active)cancel();
      return {};
    }
    // A result may have committed even if the transport dropped the reply.
    if(!active){
      if(item.state!=='complete'||(body.action!=='complete'&&body.action!=='reuse')||!Array.isArray(body.granted))return;
      const replay=[...new Set(body.granted)].sort();
      if(replay.length===item.granted?.length&&replay.every((host,i)=>host===item?.granted?.[i]))return {};
      return;
    }
    if(body.action==='read'){
      if(!item.opened){
        item.opened=true;item.state='confirm';item.until=now()+SITE_APPROVAL_REVIEW_MS;
      }
      return {request:{id:item.id,sites:[...item.sites]}};
    }
    if(!item.opened&&body.action!=='reuse')return;
    if(body.action==='present'){
      if(!item.presented){item.presented=true;hooks?.onPresent();}
      return {};
    }
    if(!Array.isArray(body.granted)||body.granted.length>item.sites.length||
      !body.granted.every(host=>typeof host==='string'&&item?.sites.includes(host)))return;
    const granted=[...new Set(body.granted)].sort();
    // Silent reuse is possible only when this trusted browser already has every exact host.
    if(body.action==='reuse'&&(item.opened||granted.length!==item.sites.length))return;
    if(hooks){
      item.rulesAdded=hooks.onApproved(item.ruleIds,granted);
      item.rulesRequested=item.ruleIds.length;
    }
    item.state='complete';item.granted=granted;
    return {};
  }
  return {isActive,cancel,reset:()=>{item=undefined;},request,status,handle};
}