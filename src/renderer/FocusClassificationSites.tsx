import { ShieldCheck, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { catalogWeb } from '../core/activity-classification-catalog';
import type { ActivitySnapshot } from '../core/pilot-activity-bridge';
import { activityIdentity } from '../core/activity-identity';
import type { ActivitySettings } from '../core/pilot-activity';
import ActivityIdentityIcon from './ActivityIdentityIcon';
import './focus-classification-sites.css';

type Site = ActivitySettings['rules'][number];
type Props = {
  sites: readonly Site[];
  siteIcons?: ActivitySnapshot['siteIcons'];
  busy: boolean;
  canReview: boolean;
  strict: boolean;
  error: string;
  onReview: (ids: string[]) => Promise<boolean>;
  onRemove: (ids: string[]) => Promise<boolean>;
};

function groupSites(sites: readonly Site[]) {
  const groups=new Map<string,{key:string;name:string;brand?:string;sites:Site[]}>();
  for(const site of sites){
    const identity=activityIdentity('site',site.target);
    const host=identity.resource??site.target;
    const match=catalogWeb(host);
    const key=match?'catalog:'+match.id:'site:'+host;
    const group=groups.get(key)??{key,name:match?.name??site.label??identity.name,brand:match?.id,sites:[]};
    group.sites.push(site);groups.set(key,group);
  }
  return [...groups.values()].sort((a,b)=>a.name.localeCompare(b.name));
}

export default function FocusClassificationSites({sites,siteIcons,busy,canReview,strict,error,onReview,onRemove}: Props) {
  const [open,setOpen]=useState(false);
  const [selection,setSelection]=useState<Set<string>>(()=>new Set());
  const ref=useRef<HTMLDialogElement>(null);
  const opener=useRef<HTMLButtonElement>(null);
  const groups=groupSites(sites);
  const youtube=groups.find(group=>group.brand==='youtube');
  const regular=groups.filter(group=>group!==youtube);
  const chosen=regular.filter(group=>selection.has(group.key));
  const ids=(items:typeof regular)=>items.flatMap(group=>group.sites.map(site=>site.id));
  const youtubeIds=youtube?ids([youtube]):[];
  useEffect(()=>{
    if(open&&regular.length&&!ref.current?.open)ref.current?.showModal();
  },[open,regular.length]);
  function close(){
    ref.current?.close();setOpen(false);setSelection(new Set());
    opener.current?.focus();
  }
  async function review(items:typeof regular){
    if(await onReview(ids(items)))close();
  }
  if(!groups.length)return null;
  return <div className="activity-default-sites">
    {youtube&&<div className="activity-setting-row activity-youtube-review">
      <div className="activity-setting-label">
        <ActivityIdentityIcon icon="youtube"/><div><strong>YouTube</strong>
          <small>{youtube.sites.every(site=>site.mode==='smart')?'Smart monitoring':'Review site access'}</small></div>
      </div>
      <div className="activity-setting-control">
        <button type="button" className="activity-button" disabled={busy||!canReview} onClick={()=>void onReview(youtubeIds)}>Review YouTube</button>
        {!strict&&<button type="button" className="activity-icon-button" aria-label="Dismiss YouTube suggestion" disabled={busy}
          onClick={()=>void onRemove(youtubeIds)}><X/></button>}
      </div>
    </div>}
    {!!regular.length&&<button ref={opener} className="activity-button activity-open-site-review" type="button" onClick={()=>setOpen(true)}>
      <ShieldCheck size={16} aria-hidden="true"/>Websites awaiting approval <span className="activity-badge">{regular.length}</span>
    </button>}
    {open&&!!regular.length&&<dialog ref={ref} className="activity-app-picker activity-site-review" aria-label="Websites awaiting approval"
      onCancel={event=>{event.preventDefault();if(!busy)close();}}>
      <button className="activity-icon-button activity-site-review-close" type="button" aria-label="Close website review" disabled={busy} onClick={close}><X/></button>
      <div className="activity-site-grid" role="group" aria-label="Website brands">
        {regular.map(group=>{
          const identity=activityIdentity('site',group.sites[0]?.target??'');
          const png=group.sites.map(site=>siteIcons?.[activityIdentity('site',site.target).resource??'']).find(Boolean);
          return <button type="button" key={group.key} className="activity-site-tile" data-brand={group.brand}
            title={group.name} aria-label={group.name} aria-pressed={selection.has(group.key)} disabled={busy}
            onClick={()=>setSelection(previous=>{
              const next=new Set(previous);
              if(next.has(group.key))next.delete(group.key);else next.add(group.key);
              return next;
            })}>
            <ActivityIdentityIcon icon={identity.icon??group.brand} png={png} resource={identity.resource} initials={group.brand?group.name.replace(/^Amazon /u,'').split(/\s+/u).map(part=>part[0]).join('').slice(0,2):undefined}/>
          </button>;
        })}
      </div>
      <div className="activity-actions activity-site-review-actions">
        {!strict&&chosen.length>0&&<button type="button" className="activity-button" disabled={busy} onClick={()=>void onRemove(ids(chosen)).then(ok=>{
          if(ok){setSelection(new Set());if(chosen.length===regular.length)close();}
        })}>Dismiss selected</button>}
        {chosen.length>0&&<button type="button" className="activity-button" disabled={busy||!canReview} onClick={()=>void review(chosen)}>Review selected</button>}
        <button type="button" className="activity-button studio-primary" disabled={busy||!canReview} onClick={()=>void review(regular)}>Review all</button>
      </div>
      {!canReview&&<p className="activity-footnote">Connect a browser with website activity enabled to review access.</p>}
      {error&&<p role="alert">{error}</p>}
    </dialog>}
  </div>;
}
