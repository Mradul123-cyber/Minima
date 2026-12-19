import input from './minima-classification-v1.json';

export type CatalogClassification = 'productive' | 'distracting' | 'uncertain';
export type CatalogMatch = {id:string;name:string;classification:CatalogClassification};
type Resource = CatalogMatch & {domains?:string[];exactHosts?:string[];windowsDisplayNames?:string[];selfApp?:boolean};

const resources = input.resources as Resource[];
const byId=new Map<string,CatalogMatch>();
const exact=new Map<string,CatalogMatch>();
const domains=new Map<string,CatalogMatch>();
const windows=new Map<string,CatalogMatch|null>();
const distracting=new Set<string>();
const normalizeHost=(host:string)=>host.trim().toLowerCase().replace(/\.$/u,'');
const normalizeName=(name:string)=>name.trim().replace(/\s+/gu,' ').toLowerCase();
export const catalogSeedVersion=input.seedVersion;
export const catalogYouTubeMatch:CatalogMatch={id:'youtube',name:'YouTube',classification:'uncertain'};
const youtubeHosts=new Set(input.smartRules.find(rule=>rule.id==='youtube')?.exactHosts.map(normalizeHost));

for(const { id,name,classification,exactHosts=[],domains:hosts=[],windowsDisplayNames=[] } of resources){
  const item={id,name,classification};
  byId.set(id,item);
  for(const host of exactHosts)exact.set(normalizeHost(host),item);
  for(const host of hosts)domains.set(normalizeHost(host),item);
  if(classification==='distracting'){
    for(const host of [...hosts,...exactHosts])distracting.add(normalizeHost(host).replace(/^www\./u,''));
  }
  for(const title of windowsDisplayNames){
    const key=normalizeName(title);
    const previous=windows.get(key);
    windows.set(key,previous===undefined||previous?.id===id?item:null);
  }
}
byId.set(catalogYouTubeMatch.id,catalogYouTubeMatch);

export const catalogDistractingHosts:readonly string[]=Object.freeze([...distracting].sort());
export const catalogYouTube=(host:string)=>youtubeHosts.has(normalizeHost(host));
export const catalogById=(id:string)=>byId.get(id);
export const catalogWindows=(displayName:string)=>windows.get(normalizeName(displayName))??undefined;

export function catalogWeb(host:string):CatalogMatch|undefined{
  const candidate=normalizeHost(host);
  if(!/^[a-z\d-]+(?:\.[a-z\d-]+)+$/u.test(candidate))return undefined;
  if(catalogYouTube(candidate))return catalogYouTubeMatch;
  const specific=exact.get(candidate);
  if(specific)return specific;
  let suffix=candidate;
  while(suffix.includes('.')){
    const match=domains.get(suffix);
    if(match)return match;
    suffix=suffix.slice(suffix.indexOf('.')+1);
  }
  return undefined;
}
