import { checkedActivityFavicon } from './activity-favicon';
import type { ActivityPng } from '../core/activity-identity';
import { catalogYouTube } from '../core/activity-classification-catalog';
import { randomUUID } from 'node:crypto';
import type { FocusReply } from './focus-native-pipe';
import { classifyYoutube } from '../core/youtube-classifier';
import type { YoutubeClassification } from '../core/youtube-classifier';

export type FocusBrowser = 'chrome' | 'edge';
export type BrowserCategory = 'shorts' | 'watch' | 'home' | 'other';
export type BrowserVisit = { browser: FocusBrowser; domain: string; category: BrowserCategory; target: string; private?:boolean; resourceKey: string; canBlock?:boolean; classification?: YoutubeClassification };
type Options = {
  getForegroundBrowser: () => string | undefined | null;
  onVisit: (visit: BrowserVisit | null) => void;
  shouldBlock: (visit: BrowserVisit) => boolean;
  wantsFavicon?: (visit: BrowserVisit) => boolean;
  onFavicon?: (visit: BrowserVisit, png:ActivityPng) => boolean;
  wantsYoutubeMetadata?: (visit: BrowserVisit) => boolean;
  correction?: (resourceKey: string) => 'educational' | 'distracting' | undefined;
  dailyLimitReached?: (visit: BrowserVisit) => boolean;
  onCorrect?: (visit: BrowserVisit) => boolean;
  sitePermissions?: (browser:FocusBrowser,origin:string,body:unknown)=>{request?:{id:string;sites:string[]}}|undefined;
};

function browserName(name: string | null | undefined): FocusBrowser | undefined {
  switch (name?.toLowerCase()) {
    case 'chrome': case 'chrome.exe': return 'chrome';
    case 'edge': case 'msedge.exe': return 'edge';
    default: return undefined;
  }
}

export function createFocusBrowser(options: Options) {
  let active: FocusBrowser | undefined;
  let privateWindow=false;
  let expires = 0;
  type Block = { key: string; origin: string; visit: BrowserVisit };
  let block: Block | undefined;
  const verdicts = new Map<string, {value: YoutubeClassification; expires: number}>();
  let metadataGrant: { key: string; origin: string; browser: FocusBrowser; resource: string; expires: number } | undefined;
  let faviconGrant: {key:string;origin:string;visit:BrowserVisit;expires:number}|undefined;
  function invalidate() {
    block = undefined;
    metadataGrant = undefined;
    faviconGrant=undefined;
    if (active) {
      active = undefined;
      options.onVisit(null);
    }
  }
  function handle(origin:string,path:string,report:Record<string,unknown>):FocusReply {
    function response(status:number,blocked=false,overrideKey?:string,canCorrect=false,metadataKey?:string,faviconKey?:string,dailyLimit=false){
      return {status,body:{block:blocked,...(overrideKey&&{overrideKey}),...(canCorrect&&{canCorrect:true}),...(metadataKey&&{metadataKey}),...(faviconKey&&{faviconKey}),...(dailyLimit&&{dailyLimit:true})}};
    }
    if(!['tab','correct','favicon','site-permissions'].includes(path))return response(403);
    try {
    const browser = browserName(typeof report.browser==='string'?report.browser:undefined);
    // Site approval is a one-time control request, not an activity sample.
    // It must work with Minima in focus and monitoring deliberately off.
    if(path==='site-permissions'){
      if(report.private===true)return response(403);
      const browser=report.browser==='chrome'||report.browser==='edge'?report.browser:undefined;
      const result=browser?options.sitePermissions?.(browser,origin,report):undefined;
      if(!result)return response(403);
      return {status:200,body:result};
    }
    if (!browser || browser !== browserName(options.getForegroundBrowser())) {
      if (path !== 'tab') return response(403);
      return response(200);
    }
    const incomingPrivate=report.private===true;
    if(path==='tab'&&incomingPrivate!==privateWindow){
      block=undefined;metadataGrant=undefined;faviconGrant=undefined;privateWindow=incomingPrivate;
    }
    if(path!=='tab'&&incomingPrivate!==privateWindow)return response(403);
    if (expires && Date.now() >= expires) invalidate();
    if(path==='favicon'){
      const grant=faviconGrant;
      if(!grant||grant.origin!==origin||grant.visit.browser!==browser||Date.now()>=grant.expires||
        report.key!==grant.key||report.domain!==grant.visit.domain||
        !options.wantsFavicon?.(grant.visit)||(grant.visit.canBlock===true&&options.shouldBlock(grant.visit)))return response(403);
      faviconGrant=undefined;
      const icon=checkedActivityFavicon(report.png);
      return response(icon&&options.onFavicon?.(grant.visit,icon.png)?200:400);
    }
    if (path !== 'tab') {
      if (!block || block.origin !== origin || block.visit.browser !== browser ||
        Date.now() >= expires || report.key !== block.key || block.visit.canBlock!==true || !options.shouldBlock(block.visit)) return response(403);
      const visit = block.visit;
      const applied = visit.resourceKey.startsWith('youtube:') && visit.classification === 'distracting' && options.onCorrect?.(visit);
      if (!applied) return response(403);
      block = undefined;
      return response(200);
    }
    const domain = typeof report.domain==='string'?report.domain.toLowerCase().replace(/\.$/u,''):report.domain;
    const category=report.category as BrowserCategory;
    const youtube=report.youtube as Record<string,unknown>|undefined;
    if (typeof domain !== 'string' || domain.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain) ||
      (typeof category!=='string'||!['shorts', 'watch', 'home', 'other'].includes(category))) {
      invalidate();
      return response(200);
    }
    const target = domain + '/' + category;
    const visit: BrowserVisit = { browser, domain, category, target, resourceKey: target, ...(incomingPrivate&&{private:true}), ...(typeof report.canBlock==='boolean'&&{canBlock:report.canBlock}) };
    let metadataKey: string | undefined;
    if (catalogYouTube(domain)) {
      visit.classification = 'uncertain';
      if ((category === 'watch' || category === 'shorts') && youtube && typeof youtube === 'object' &&
        typeof youtube.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(youtube.videoId)) {
        visit.resourceKey = 'youtube:' + youtube.videoId;
        if (options.wantsYoutubeMetadata?.(visit)) {
          const saved = options.correction?.(visit.resourceKey);
          const cached = verdicts.get(visit.resourceKey);
          let predicted = cached && Date.now() < cached.expires ? cached.value : undefined;
          if (!saved && !predicted) {
            if (metadataGrant && metadataGrant.resource === visit.resourceKey && metadataGrant.origin === origin &&
              metadataGrant.browser === browser && metadataGrant.key === youtube.metadataKey && Date.now() < metadataGrant.expires &&
              typeof youtube.title === 'string' && youtube.title.length >= 1 && youtube.title.length <= 200 &&
              (youtube.channel === undefined || typeof youtube.channel === 'string' && youtube.channel.length <= 120)) {
              predicted = classifyYoutube({ title: youtube.title, channel: youtube.channel });
              if (verdicts.size >= 128) verdicts.delete(verdicts.keys().next().value ?? '');
              verdicts.set(visit.resourceKey, {value: predicted, expires: Date.now() + (predicted === 'uncertain' ? 30_000 : 600_000)});
            } else if (youtube.title === undefined && youtube.channel === undefined) {
              metadataKey = randomUUID();
            }
          }
          visit.classification = saved === 'educational' ? 'productive' : saved || predicted || 'uncertain';
        }
      }
    }
    metadataGrant = metadataKey ? {key: metadataKey, origin, browser, resource: visit.resourceKey, expires: Date.now() + 5000} : undefined;
    active = browser;
    expires = Date.now() + 5000;
    options.onVisit(visit);
    const blocked = visit.canBlock===true&&options.shouldBlock(visit);
    if(faviconGrant&&(faviconGrant.origin!==origin||faviconGrant.visit.browser!==browser||
      faviconGrant.visit.domain!==domain||faviconGrant.visit.resourceKey!==visit.resourceKey||blocked||
      Date.now()>=faviconGrant.expires))faviconGrant=undefined;
    if(!blocked){
      block=undefined;
      if(report.wantFavicon===true&&options.onFavicon&&options.wantsFavicon?.(visit)){
        faviconGrant??={key:randomUUID(),origin,visit,expires:Date.now()+5000};
        return response(200,false,undefined,false,metadataKey,faviconGrant.key);
      }
      return response(200,false,undefined,false,metadataKey);
    }
    if (block?.visit.resourceKey !== visit.resourceKey || block.origin !== origin || block.visit.browser !== browser) {
      block = { key: randomUUID(), origin, visit };
    }
    const canCorrect = !!options.onCorrect && visit.resourceKey.startsWith('youtube:') && visit.classification === 'distracting';
    return response(200, true, block.key, canCorrect, metadataKey, undefined, options.dailyLimitReached?.(visit)===true);

    }catch{return response(400);}
  }
  const watchdog = setInterval(() => {
    if (!active) return;
    try {
      if (Date.now() >= expires || browserName(options.getForegroundBrowser()) !== active) invalidate();
    } catch { invalidate(); }
  }, 500);
  watchdog.unref();
  return { handle,close() {
    clearInterval(watchdog);
    invalidate();
  } };
}
