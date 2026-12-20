import {
  Activity, ArrowLeft, Atom, NotebookPen, ChevronRight, CircleHelp, Database, Focus, Link2, Menu, Moon,
  Palette, Search, Settings2, Shield, Sun, Volume2, X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { StudioPrefs } from '../core/studio-settings';
import type { ActivitySnapshot } from '../core/pilot-activity-bridge';
import { MinimaMark } from './AskDotReply';
import ActivityPanel from './AskDotActivity';
import MemorySettings from './AskDotMemory';
import StudioGeneral from './StudioGeneral';
import StudioAppearance from './StudioAppearance';
import StudioVoice from './StudioVoice';
import StudioDailyReport from './StudioDailyReport';
import StudioSectionArtwork from './StudioSectionArtwork';
import StudioPageBoundary from './StudioPageBoundary';
import { StudioAbout, StudioConnections, StudioPrivacy, StudioStorage } from './StudioSystem';
import type { VoiceControls } from './StudioVoice';
import { normalizeSettingText, rankStudioSearch, resolveStudioAnchor, studioSettingEntries } from './studio-search';
import type { StudioSearchItem } from './studio-search';
import './ask-dot-studio.css';

const groups = [
  { title: 'Workspace', pages: [
    { id: 'general', label: 'General', icon: Settings2, title: ['Your study', 'space.'], desc: '', keywords: 'profile student name grade class exam mains advanced enter key conversation resume startup shortcuts' },
    { id: 'appearance', label: 'Appearance', icon: Palette, title: ['Board &', 'companion'], desc: '', keywords: 'dark light theme chalk ivory size font text motion sketches electron orbitals companion dock' },
    { id: 'voice', label: 'Voice & teaching', icon: Volume2, title: ['Voice &', 'teaching'], desc: '', keywords: 'audio speed playback speech aarav mira language hinglish english hindi microphone dictation live reveal' },
  ] },
  { title: 'Learning', pages: [
    { id: 'memory', label: 'Memory', icon: Atom, title: ['A mind', 'for detail.'], desc: 'Review the things Minima remembers about how you learn.', keywords: 'knowledge graph chapter tag weak strong recall mistakes concept search delete global' },
    { id: 'focus', label: 'Focus', icon: Focus, title: ['Make room', 'to focus.'], desc: 'Choose what to track and what counts as a distraction.', keywords: 'activity monitoring distractions reminders block apps websites youtube' },
    { id: 'daily-report', label: 'Daily Report', icon: NotebookPen, title: ['Daily', 'Report'], desc: 'Look back on what you studied and where your time went.', keywords: 'yesterday study recap daily report progress history analytics' },
    { id: 'activity', label: 'Activity', icon: Activity, title: ['See where', 'time went.'], desc: 'See how you spend your time, based on activity observed on this device.', keywords: 'day week month productive chart device usage distractions trends' },
  ] },
  { title: 'System', pages: [
    { id: 'privacy', label: 'Privacy & permissions', icon: Shield, title: ['You decide', 'what’s shared.'], desc: 'Review the permissions Minima uses and change them here.', keywords: 'revoke privacy data permission app website tracking sharing retention exclusions slack' },
    { id: 'connections', label: 'Connections', icon: Link2, title: ['Keep in', 'touch.'], desc: 'Choose a reasoning provider and manage what’s available.', keywords: 'slack authorization connector dot cloudflare reasoning provider vibrant coaching' },
    { id: 'storage', label: 'Storage & data', icon: Database, title: ['Keep what', 'matters.'], desc: 'See what Minima stores locally and manage it by category.', keywords: 'files disk bytes delete export cached audio clear history pdf' },
    { id: 'about', label: 'About', icon: CircleHelp, title: ['A little', 'about Minima.'], desc: 'Version, keyboard help, and the people behind the type and icons.', keywords: 'version licenses licences credits help keyboard feedback' },
  ] },
] as const;
const pages = groups.flatMap(group => [...group.pages]);
const pageLabels = Object.fromEntries(pages.map(page=>[page.id,page.label]));
const searchIndex: StudioSearchItem[] = [
  ...pages.map(page=>({key:page.id,page:page.id,label:page.label,keywords:page.keywords})),
  ...studioSettingEntries.map(entry=>({...entry,keywords:entry.keywords+' '+pageLabels[entry.page]})),
];
export type StudioPage = typeof pages[number]['id'];
type Props={
  initial:StudioPage; initialSearch?:boolean; prefs:StudioPrefs; change:(update:Partial<StudioPrefs>)=>void;
  snapshot?:ActivitySnapshot; refresh:(data:ActivitySnapshot)=>void;
  voice:VoiceControls; connections:ReactNode; reasoning:ReactNode; close:()=>void; error:string; retrySave?:()=>void; version?:string; audioBusy:boolean; chatCount:number; historyBusy:boolean; clearChats:()=>Promise<void>; refreshAfterRestore:()=>Promise<void>;
};
export default function AskDotStudio({initial,initialSearch,prefs,change,snapshot,refresh,voice,connections,reasoning,close,error,retrySave,version,audioBusy,chatCount,historyBusy,clearChats,refreshAfterRestore}:Props) {
  const [page,setPage]=useState<StudioPage>(initial);
  const [openNav,setOpenNav]=useState(()=>!matchMedia('(max-width: 760px)').matches);
  const [searchOpen,setSearchOpen]=useState(Boolean(initialSearch));
  const [query,setQuery]=useState('');
  const [jump,setJump]=useState<StudioSearchItem>();
  const native=useRef<HTMLDialogElement>(null);
  const pane=useRef<HTMLElement>(null);
  const searchBox=useRef<HTMLInputElement>(null);
  const searchTrigger=useRef<HTMLButtonElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const focusHeading=useRef(false);
  const current=pages.find(item=>item.id===page) ?? pages[0]!;
  const terms=normalizeSettingText(query);
  const results=rankStudioSearch(searchIndex,query);
  useEffect(()=>{
    const node=native.current;
    if(node&&!node.open)node.showModal();
    return ()=>{if(node?.open)node.close();};
  },[]);
  useEffect(()=>{
    setPage(initial);
  },[initial]);
  useEffect(()=>{
    if(pane.current?.dataset.page===page)pane.current.scrollTo({top:0});
    if(focusHeading.current)heading.current?.focus();
  },[page]);
  useEffect(()=>{if(searchOpen)searchBox.current?.focus();},[searchOpen]);
  function shutSearch() { setSearchOpen(false);setQuery('');requestAnimationFrame(()=>searchTrigger.current?.focus()); }
  function go(next:StudioPage, target?:StudioSearchItem) {
    focusHeading.current=true;
    setJump(target?.anchor?{...target}:undefined);
    setPage(next);
    if(next===page&&!target?.anchor)requestAnimationFrame(()=>{pane.current?.scrollTo({top:0});heading.current?.focus();});
    setSearchOpen(false);setQuery('');
    if(matchMedia('(max-width: 760px)').matches)setOpenNav(false);
  }
  useEffect(()=>{
    const root=pane.current;
    if(!jump?.anchor||jump.page!==page||!root)return;
    let observer:MutationObserver|undefined;
    let deadline:number|undefined;
    let cleanup:(()=>void)|undefined;
    const navigate=()=>{
      const item=resolveStudioAnchor(root,jump);
      if(!item)return false;
      observer?.disconnect();
      if(deadline!==undefined)window.clearTimeout(deadline);
      const {node,highlight}=item;
      const hadTabIndex=node.hasAttribute('tabindex');
      if(!hadTabIndex&&node.tabIndex<0)node.setAttribute('tabindex','-1');
      node.focus({preventScroll:true});
      highlight.setAttribute('data-setting-highlight','true');
      highlight.scrollIntoView({block:'center',inline:'nearest'});
      const clear=()=>{
        highlight.removeAttribute('data-setting-highlight');
        if(!hadTabIndex&&node.getAttribute('tabindex')==='-1')node.removeAttribute('tabindex');
      };
      const timer=window.setTimeout(clear,3000);
      cleanup=()=>{window.clearTimeout(timer);clear();};
      return true;
    };
    const frame=window.requestAnimationFrame(()=>{
      if(navigate())return;
      observer=new MutationObserver(navigate);
      observer.observe(root,{childList:true,subtree:true});
      deadline=window.setTimeout(()=>{observer?.disconnect();heading.current?.focus();},1400);
    });
    return ()=>{window.cancelAnimationFrame(frame);observer?.disconnect();if(deadline!==undefined)window.clearTimeout(deadline);cleanup?.();};
  },[jump,page]);
  const feedback = error && <div className="studio-note studio-controls"><p role="alert">{error}</p>{retrySave&&<button type="button" className="mp-chip" onClick={retrySave}>Retry save</button>}</div>;
  return <dialog ref={native} className="studio-settings" aria-label="Minima Settings" data-theme={prefs.boardTheme==='paper'?'day':'night'} data-sidebar={openNav?'open':'closed'}
    onCancel={e=>{
      e.preventDefault();
      if(searchOpen)shutSearch();
      else if(openNav&&matchMedia('(max-width: 760px)').matches)setOpenNav(false);
      else close();
    }} onKeyDown={e=>{
      if(e.key==='Escape'&&searchOpen){e.preventDefault();e.stopPropagation();shutSearch();return;}
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!native.current?.querySelector('dialog[open]')){
        e.preventDefault();e.stopPropagation();setSearchOpen(true);searchBox.current?.focus();
      }
    }}>
    <header className="studio-top">
      <div className="studio-brand"><button type="button" className="mp-icon" aria-label="Toggle settings navigation" aria-controls="studio-sidebar" aria-expanded={openNav} onClick={()=>setOpenNav(v=>!v)}><Menu/></button><MinimaMark/><span>Minima <small>Settings</small></span></div>
      <div className="studio-top-actions"><button type="button" className="mp-chip" ref={searchTrigger} onClick={()=>setSearchOpen(true)} aria-keyshortcuts="Control+K"><Search/> <span>Search settings</span><kbd>Ctrl K</kbd></button>
        <button type="button" className="mp-icon" aria-label="Switch theme" title="Switch theme for Minima" onClick={()=>change({boardTheme:prefs.boardTheme==='paper'?'chalk':'paper'})}>{prefs.boardTheme==='paper'?<Moon/>:<Sun/>}</button>
        <button type="button" className="mp-icon" aria-label="Return to board" title="Return to board" onClick={close}><ArrowLeft/></button>
      </div>
    </header>
    <div className="studio-body">
      {openNav&&<><button type="button" className="studio-scrim" tabIndex={-1} aria-label="Dismiss settings navigation" onClick={()=>setOpenNav(false)}/>
      <aside className="studio-sidebar" id="studio-sidebar">
        <div className="studio-profile"><span aria-hidden="true">{prefs.name.trim().slice(0,1).toUpperCase()||'M'}</span><div><strong>{prefs.name||'Your profile'}</strong><small>{prefs.grade||'Local workspace'}</small></div></div>
        <nav className="studio-nav" aria-label="Settings sections">{groups.map(group=><div key={group.title}><h2>{group.title}</h2>{group.pages.map(item=><button type="button" key={item.id}
          aria-current={page===item.id?'page':undefined} onClick={()=>go(item.id)}><item.icon aria-hidden="true"/><span>{item.label}</span></button>)}</div>)}</nav>
        <div className="studio-rail-art" aria-hidden="true">Made for curious minds.</div>
      </aside></>}
      <section className="studio-main" data-page={page} ref={pane} aria-label={current.label}>
        {page==='general'?<StudioGeneral prefs={prefs} change={change} heading={heading} feedback={feedback}/>:page==='appearance'?<StudioAppearance prefs={prefs} change={change} heading={heading} feedback={feedback}/>:page==='voice'?<StudioVoice voice={voice} heading={heading} feedback={feedback} live={prefs.liveTeaching} onLiveChange={value=>change({liveTeaching:value})} motion={prefs.motion}/>:<>
          <header className="studio-hero" data-art={page==='about'?'book':'section'}>
            <h1 ref={heading} tabIndex={-1}>{current.title[0]} <em>{current.title[1]}</em></h1><p>{current.desc}</p><StudioSectionArtwork page={page}/>
          </header>
          {feedback}
        </>}
        <StudioPageBoundary key={page}>
        {page==='memory'&&<MemorySettings/>}
        {page==='focus'&&<ActivityPanel snapshot={snapshot} refresh={refresh} settingsMode onOpenWebsiteAccess={()=>go('privacy',studioSettingEntries.find(entry=>entry.page==='privacy'&&entry.anchor?.label==='Website activity permission'))}/>}
        {page==='daily-report'&&<StudioDailyReport openConnections={()=>go('connections')}/>}
        {page==='activity'&&<ActivityPanel snapshot={snapshot} refresh={refresh} settingsMode={false}/>}
        {page==='privacy'&&<StudioPrivacy snapshot={snapshot} refresh={refresh}/>}
        {page==='connections'&&<StudioConnections connections={connections} reasoning={reasoning}/>}
        {page==='storage'&&<StudioStorage audioBusy={audioBusy} chatCount={chatCount} historyBusy={historyBusy} clearChats={clearChats} refreshAfterRestore={refreshAfterRestore} openMemory={()=>go('memory')} openActivity={()=>go('activity')}/>}
        {page==='about'&&<StudioAbout version={version}/>}
        </StudioPageBoundary>
      </section>
    </div>
    {searchOpen&&<div className="studio-search" role="region" aria-label="Find a setting"><form onSubmit={e=>{e.preventDefault();if(results[0])go(results[0].page,results[0]);}}>
      <Search aria-hidden="true"/><input type="search" ref={searchBox} aria-label="Search settings" value={query} maxLength={100} placeholder="Find a setting…" onChange={e=>setQuery(e.target.value)}/>
      <button type="button" className="mp-icon" aria-label="Close search" onClick={shutSearch}><X/></button>
      <div className="studio-search-results" role="region" aria-label="Settings results">
        {results.map(result=>{
          const Icon=pages.find(item=>item.id===result.page)?.icon??Settings2;
          const path=[pageLabels[result.page],result.section].filter((part,i,all)=>part&&all.indexOf(part)===i).join(' › ');
          return <button type="button" className="studio-result" key={result.key} onClick={()=>go(result.page,result)}>
            <Icon aria-hidden="true"/><span className="studio-result-copy"><strong>{result.label}</strong><small>{result.anchor?path:'Settings page'}</small></span><ChevronRight aria-hidden="true"/>
          </button>;
        })}
        {!results.length&&<p role="status">{terms?'No matching settings.':'Try “device settings”, “playback speed”, or “theme”.'}</p>}
      </div>
    </form></div>}
  </dialog>;
}
