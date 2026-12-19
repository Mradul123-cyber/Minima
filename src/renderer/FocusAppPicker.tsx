import { FolderOpen, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import ActivityIdentityIcon from './ActivityIdentityIcon';
import { activityIdentity } from '../core/activity-identity';
import type { ActivityAppChoice } from '../core/pilot-activity-bridge';

export default function FocusAppPicker({alreadyAdded,capacity,busy,error,onAdd,onClose}:{
  alreadyAdded:readonly string[];capacity:number;busy:boolean;error:string;
  onAdd:(choices:ActivityAppChoice[])=>void;onClose:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const search=useRef<HTMLInputElement>(null);
  const [choices,setChoices]=useState<ActivityAppChoice[]>([]);
  const [selected,setSelected]=useState<ActivityAppChoice[]>([]);
  const [query,setQuery]=useState('');
  const [loading,setLoading]=useState(true);
  const [browsing,setBrowsing]=useState(false);
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    dialog.current?.showModal();
    search.current?.focus();
    let live=true;
    void window.minimaAskDot.ActivityApps().then(list=>{
      if(live)setChoices(current=>[...new Map([...current,...list].map(item=>[item.path,item])).values()]);
    }).catch(()=>{if(live)setNotice('Could not load the app list. You can still browse for an app.');})
      .finally(()=>{if(live)setLoading(false);});
    return ()=>{live=false;};
  },[]);
  const picked=(path:string)=>selected.some(item=>item.path===path);
  const added=(path:string)=>alreadyAdded.some(target=>target.replace(/\//gu,'\\').toLowerCase()===path);
  const term=query.trim().toLowerCase();
  const results=choices.filter(item=>item.name.toLowerCase().includes(term)||activityIdentity('app',item.path).resource?.includes(term));
  async function browse(){
    setBrowsing(true);setNotice('');
    try{
      const list=await window.minimaAskDot.ActivityBrowseApps();
      if(list.length){
        setQuery('');
        setChoices(current=>[...new Map([...current,...list].map(item=>[item.path,item])).values()]
          .sort((a,b)=>a.name.localeCompare(b.name)));
        setSelected(current=>[...new Map([...current,...list.filter(item=>!added(item.path))].map(item=>[item.path,item])).values()].slice(0,capacity));
      }
    }catch{setNotice('Choose a supported desktop app. Windows system apps, Chrome and Edge cannot be added here.');}
    finally{setBrowsing(false);}
  }
  return <dialog className="activity-app-picker" aria-labelledby="activity-app-picker-title" ref={dialog} onCancel={event=>{
    event.preventDefault();if(!busy&&!browsing)onClose();
  }}>
    <form onSubmit={event=>{event.preventDefault();if(!busy&&!browsing&&selected.length)onAdd(selected);}}>
      <h2 id="activity-app-picker-title">Choose distracting apps</h2>
      <label className="activity-app-picker-search"><Search size={16} aria-hidden="true"/>
        <input ref={search} value={query} onChange={event=>setQuery(event.currentTarget.value)}
          placeholder="Search apps" aria-label="Search apps" autoComplete="off"/>
      </label>
      <div className="activity-app-results" role="group" aria-label="Available apps" aria-busy={loading}>
        {results.map(item=>{
          const already=added(item.path),checked=picked(item.path),identity=activityIdentity('app',item.path);
          return <label className="activity-app-option" key={item.path}>
            <input type="checkbox" checked={already||checked} disabled={busy||already||(!checked&&selected.length>=capacity)} onChange={event=>{
              const add=event.currentTarget.checked;
              setSelected(current=>add?[...current,item]:current.filter(choice=>choice.path!==item.path));
            }}/>
            <ActivityIdentityIcon icon={identity.icon} png={item.icon} resource={identity.resource}/><span>{item.name}</span>
            {already&&<small>Added</small>}
          </label>;
        })}
        {!results.length&&<p className="activity-footnote" role="status">{loading?'Finding apps…':term?'No matching apps.':'No supported desktop apps found.'}</p>}
      </div>
      {notice&&<p className="activity-footnote" role="status">{notice}</p>}
      {error&&<p role="alert">{error}</p>}
      <div className="activity-actions activity-app-picker-actions">
        <button type="button" className="activity-button" disabled={browsing||busy||selected.length>=capacity} onClick={()=>void browse()}><FolderOpen size={16}/>Browse</button>
        <button type="button" className="activity-button" disabled={browsing||busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="activity-button studio-primary" disabled={!selected.length||browsing||busy}>Add {selected.length||''}{selected.length===1?' app':' apps'}</button>
      </div>
    </form>
  </dialog>;
}
