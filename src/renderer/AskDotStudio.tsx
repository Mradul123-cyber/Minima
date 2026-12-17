import {
  Activity, ArrowLeft, Atom, ChevronRight, CircleHelp, Database, Focus, Link2, Menu, Moon, Mountain, Target, LibraryBig,
  Palette, Search, Settings2, Shield, Sun, Volume2, X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { StudioPrefs, StudioStorage } from '../core/studio-settings';
import type { ActivitySnapshot } from '../core/pilot-activity-bridge';
import { MinimaMark } from './AskDotReply';
import ActivityPanel from './AskDotActivity';
import MemorySettings from './AskDotMemory';
import './ask-dot-studio.css';

const groups = [
  { title: 'Workspace', pages: [
    { id: 'general', label: 'General', icon: Settings2, title: ['Make it', 'yours.'], desc: 'A few details make this workspace feel like yours.', keywords: 'profile student name grade class exam mains advanced enter key conversation resume startup shortcuts' },
    { id: 'appearance', label: 'Appearance', icon: Palette, title: ['Set the', 'scene.'], desc: 'Choose how your board looks and how the lesson reads.', keywords: 'dark light theme chalk ivory size font text motion sketches electron orbitals companion dock' },
    { id: 'voice', label: 'Voice & teaching', icon: Volume2, title: ['Find your', 'voice.'], desc: 'Choose who teaches, how they sound, and when the lesson unfolds.', keywords: 'audio speed playback speech aarav mira language hinglish english hindi microphone dictation live reveal' },
  ] },
  { title: 'Learning', pages: [
    { id: 'memory', label: 'Memory', icon: Atom, title: ['A mind', 'for detail.'], desc: 'Review the things Minima remembers about how you learn.', keywords: 'knowledge graph chapter tag weak strong recall mistakes concept search delete global' },
    { id: 'focus', label: 'Focus & monitoring', icon: Focus, title: ['Make room', 'to focus.'], desc: 'Set your own rhythm and decide what counts as a distraction.', keywords: 'schedule focus timer break rules exceptions strict control retention app site browser pairing' },
    { id: 'activity', label: 'Activity', icon: Activity, title: ['See where', 'time went.'], desc: 'Your real study sessions and device activity, kept on this device.', keywords: 'daily weekly minutes chart focus sessions usage reports timeline history' },
  ] },
  { title: 'System', pages: [
    { id: 'privacy', label: 'Privacy & permissions', icon: Shield, title: ['You decide', 'what’s shared.'], desc: 'Review the permissions Minima uses and change them here.', keywords: 'revoke privacy data permission screenshots screen capture monitoring personalization share slack' },
    { id: 'connections', label: 'Connections', icon: Link2, title: ['Keep in', 'touch.'], desc: 'Manage your private Slack relay and see what’s available.', keywords: 'slack authorization connector dot vibrant coaching' },
    { id: 'storage', label: 'Storage & data', icon: Database, title: ['Keep what', 'matters.'], desc: 'See what Minima stores locally and manage it by category.', keywords: 'files disk bytes conversations archive delete export cached audio clear history pdf' },
    { id: 'about', label: 'About', icon: CircleHelp, title: ['A little', 'about Minima.'], desc: 'Version, keyboard help, and the people behind the type and icons.', keywords: 'version licenses licences credits help keyboard feedback' },
  ] },
] as const;
const pages = groups.flatMap(group => [...group.pages]);
export type StudioPage = typeof pages[number]['id'];
const permissions = [
  ['applications', 'Foreground apps', 'Observe which app is in use. No window titles, screenshots, or keystrokes.'],
  ['browser', 'Active sites', 'Use only the optional, paired browser extension. Private windows stay out.'],
  ['restrictions', 'Focus restrictions', 'Allow restrictions you explicitly set in your focus rules.'],
  ['reminders', 'Local reminders', 'Show a local reminder when your focus rules call for one.'],
  ['personalization', 'Activity personalization', 'Use activity to personalize your study experience.'],
  ['shareSummary', 'Share an activity summary with Dot', 'Still requires a separate choice on each message; only counts leave this device.'],
] as const;
const exams = [{label:'JEE Main',icon:Target},{label:'JEE Advanced',icon:Mountain},{label:'Both exams',icon:LibraryBig}] as const;
const notes = import.meta.glob('./assets/studio-settings/*.txt', { eager:true, query:'?raw', import:'default' }) as Record<string,string>;

function Row({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return <div className="studio-row"><div><strong>{title}</strong><small>{detail}</small></div>{children}</div>;
}
function Card({ title, children }: { title: string; children: ReactNode }) {
  return <section className="studio-card"><h2>{title}</h2>{children}</section>;
}
function Toggle({ label, checked, onChange, disabled = false }: { label: string; checked: boolean; onChange: (checked:boolean)=>void; disabled?:boolean }) {
  return <label className="studio-switch"><input type="checkbox" aria-label={label} role="switch" checked={checked} disabled={disabled} onChange={e=>onChange(e.target.checked)}/><span aria-hidden="true"/></label>;
}
function Lesson({ prefs }: { prefs: StudioPrefs }) {
  const [paired, setPaired] = useState(false);
  return <Card title="Live lesson preview"><div className="studio-lesson" data-board-theme={prefs.boardTheme} data-size={prefs.lessonSize} data-motion={prefs.motion ? 'on' : 'off'}>
    <span className="studio-kicker">Coordination compounds · sample lesson</span>
    <h3>One more <em>electron.</em></h3>
    <p>In a high-spin tetrahedral complex, the sixth electron pairs in a lower e orbital.</p>
    {prefs.sketches && <figure aria-label={paired ? 'Four unpaired electrons; the first lower orbital is paired' : 'Five unpaired electrons, one in each orbital'}>
      <div className="studio-orbitals"><span>t₂</span>{[1,2,3].map(i=><span className="studio-orbital" key={i}>↑</span>)}</div>
      <div className="studio-orbitals"><span>e</span><span className="studio-orbital" data-paired={paired}>↑{paired && <b>↓</b>}</span><span className="studio-orbital">↑</span></div>
    </figure>}
    <div className="studio-controls"><output aria-live="polite">{paired ? 'd⁶ · 4 unpaired' : 'd⁵ · 5 unpaired'}</output>
      <button type="button" className="mp-chip" onClick={()=>setPaired(v=>!v)}>Switch to {paired ? 'd⁵' : 'd⁶'}</button></div>
  </div></Card>;
}

function Permissions({ snapshot, refresh }: { snapshot?: ActivitySnapshot; refresh:(data:ActivitySnapshot)=>void }) {
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  if (!snapshot) return <p className="studio-unavailable">Activity permissions aren’t available in this profile.</p>;
  const live=snapshot.settings;
  async function change(key:typeof permissions[number][0], value:boolean) {
    if (busy) return;
    setBusy(true);setMessage('');
    try { refresh(await window.minimaAskDot.ActivitySave({...live,permissions:{...live.permissions,[key]:value}})); setMessage(value ? 'Permission granted.' : 'Permission revoked.'); }
    catch {setMessage('Could not save the permission. It has not been confirmed.');}
    finally {setBusy(false);}
  }
  return <><Card title="Local activity permissions">
    {permissions.map(([key,label,detail])=><Row key={key} title={label} detail={detail}><Toggle label={label} checked={live.permissions[key]} onChange={value=>void change(key,value)} disabled={busy}/></Row>)}
    {message&&<p role="status">{message}</p>}
  </Card><Card title="Separate access">
    <Row title="Screen capture and desktop actions" detail="Not available through this private board’s Slack relay."><span className="studio-unavailable">Unavailable</span></Row>
    <Row title="Voice typing" detail="Starts only when you press the microphone button. Windows handles microphone access."><span className="studio-unavailable">Managed by Windows</span></Row>
  </Card></>;
}
function formatSize(bytes:number) {
  return bytes < 1024 ? bytes.toLocaleString()+' B' : bytes < 1048576 ? (bytes/1024).toFixed(1)+' KB' : (bytes/1048576).toFixed(1)+' MB';
}
function Storage({ chats, audioBusy, exportPrefs }: { chats:number; audioBusy:boolean; exportPrefs:()=>void }) {
  const [store,setStore]=useState<StudioStorage>();
  const [message,setMessage]=useState('');
  const [audioConfirm,setAudioConfirm]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    void window.minimaAskDot.StudioStorage().then(value=>{if(active)setStore(value);}).catch(()=>{if(active)setMessage('Could not measure the private board’s local storage.');});
    return ()=>{active=false;};
  },[]);
  useEffect(()=>{
    const node=dialog.current;
    if (audioConfirm && node && !node.open) node.showModal();
    return ()=>{if(node?.open)node.close();};
  },[audioConfirm]);
  async function clear() {
    if (busy || audioBusy) return;
    setBusy(true);setMessage('');
    try {setStore(await window.minimaAskDot.StudioClearAudio());setMessage('Local voice cache cleared.');setAudioConfirm(false);}
    catch {setMessage('Could not clear cached voice audio. Stop playback and try again.');}
    finally {setBusy(false);}
  }
  return <><Card title="On this device">
    <Row title="Conversation archive" detail={chats+' saved '+(chats===1?'conversation':'conversations')+'. Delete individual chats in History.'}><strong>{store ? formatSize(store.archiveBytes) : '—'}</strong></Row>
    <Row title="Voice cache" detail="Clearing local audio leaves your conversations and memories intact. A replay may need synthesis again.">
      <div className="studio-controls"><strong>{store ? formatSize(store.audioBytes) : '—'}</strong><button type="button" className="mp-chip" disabled={!store?.audioFiles||audioBusy} onClick={()=>setAudioConfirm(true)}>Clear voice cache</button></div>
    </Row>
    <Row title="Files and captures" detail="This text-only private board doesn’t manage copies of these files."><span className="studio-unavailable">Not stored here</span></Row>
    {message&&<p role="status">{message}</p>}
  </Card><Card title="Export">
    <Row title="Board preferences" detail="Export only your chosen display and study preferences. No chats, profile name, credentials, or memories.">
      <button type="button" className="mp-chip" onClick={exportPrefs}>Export preferences</button>
    </Row>
  </Card>{audioConfirm&&<dialog ref={dialog} className="studio-confirm mp-memory-confirm" onCancel={e=>{e.preventDefault();if(!busy)setAudioConfirm(false);}} aria-labelledby="studio-clear-title">
    <h3 id="studio-clear-title">Clear {store?.audioFiles ?? 0} cached audio files?</h3><p>This removes local copies, not your board answers.</p>
    {message&&<p role="alert">{message}</p>}<div className="studio-controls"><button type="button" className="mp-chip" disabled={busy} onClick={()=>setAudioConfirm(false)}>Cancel</button>
    <button type="button" className="mp-chip" disabled={busy||audioBusy} onClick={()=>void clear()}>Confirm clear audio</button></div>
  </dialog>}</>;
}

type Props={
  initial:StudioPage; initialSearch?:boolean; prefs:StudioPrefs; change:(update:Partial<StudioPrefs>)=>void;
  snapshot?:ActivitySnapshot; refresh:(data:ActivitySnapshot)=>void; chats:number;
  voice:ReactNode; connections:ReactNode; close:()=>void; error:string; retrySave?:()=>void; version?:string; audioBusy:boolean;
};
export default function AskDotStudio({initial,initialSearch,prefs,change,snapshot,refresh,chats,voice,connections,close,error,retrySave,version,audioBusy}:Props) {
  const [page,setPage]=useState<StudioPage>(initial);
  const [openNav,setOpenNav]=useState(()=>!matchMedia('(max-width: 760px)').matches);
  const [searchOpen,setSearchOpen]=useState(Boolean(initialSearch));
  const [query,setQuery]=useState('');
  const [name,setName]=useState(prefs.name);
  const native=useRef<HTMLDialogElement>(null);
  const pane=useRef<HTMLElement>(null);
  const searchBox=useRef<HTMLInputElement>(null);
  const searchTrigger=useRef<HTMLButtonElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const profileActive=useRef(false);
  const focusHeading=useRef(false);
  const current=pages.find(item=>item.id===page) ?? pages[0]!;
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const results=terms.length ? pages.filter(item=>terms.every(term=>(item.label+' '+item.keywords).toLowerCase().includes(term))) : [];
  useEffect(()=>{
    const node=native.current;
    if(node&&!node.open)node.showModal();
    return ()=>{if(node?.open)node.close();};
  },[]);
  useEffect(()=>{if(!profileActive.current)setName(prefs.name);},[prefs.name]);
  useEffect(()=>{
    setPage(initial);
  },[initial]);
  useEffect(()=>{
    if(pane.current?.dataset.page===page)pane.current.scrollTo({top:0});
    if(focusHeading.current)heading.current?.focus();
  },[page]);
  useEffect(()=>{if(searchOpen)searchBox.current?.focus();},[searchOpen]);
  function shutSearch() { setSearchOpen(false);setQuery('');requestAnimationFrame(()=>searchTrigger.current?.focus()); }
  function go(next:StudioPage) {
    focusHeading.current=true;
    setPage(next);if(next===page)requestAnimationFrame(()=>heading.current?.focus());
    setSearchOpen(false);setQuery('');
    if(matchMedia('(max-width: 760px)').matches)setOpenNav(false);
  }
  function exportPrefs() {
    const {name:_privateName,...selected}=prefs;
    const href=URL.createObjectURL(new Blob([JSON.stringify(selected,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=href;link.download='Minima-board-preferences.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(href),1000);
  }
  return <dialog ref={native} className="studio-settings" aria-label="Minima Settings" data-theme={prefs.settingsTheme} data-sidebar={openNav?'open':'closed'}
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
        <button type="button" className="mp-icon" aria-label="Switch settings theme" title="Switch settings theme" onClick={()=>change({settingsTheme:prefs.settingsTheme==='day'?'night':'day'})}>{prefs.settingsTheme==='day'?<Moon/>:<Sun/>}</button>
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
        <header className="studio-hero" data-art={page==='general'||page==='about'?'book':'none'}>
          <h2 className="studio-kicker"><current.icon aria-hidden="true"/> {current.label}</h2>
          <h1 ref={heading} tabIndex={-1}>{current.title[0]} <em>{current.title[1]}</em></h1><p>{current.desc}</p>
        </header>
        {error&&<div className="studio-note studio-controls"><p role="alert">{error}</p>{retrySave&&<button type="button" className="mp-chip" onClick={retrySave}>Retry save</button>}</div>}
        {page==='general'&&<>
          <Card title="Student profile">
            <Row title="Display name" detail="Only shown in your local settings."><form className="studio-controls" onSubmit={e=>{e.preventDefault();change({name:name.trim()});}}>
              <input aria-label="Display name" value={name} placeholder="Your name" maxLength={60} onFocus={()=>{profileActive.current=true;}} onBlur={()=>{profileActive.current=false;}} onChange={e=>setName(e.target.value)}/><button type="submit" className="mp-chip" disabled={name.trim()===prefs.name}>Save name</button>
            </form></Row>
            <Row title="Class" detail="Shown beside your local profile."><select aria-label="Class" value={prefs.grade} onChange={e=>change({grade:e.target.value as StudioPrefs['grade']})}>
              <option value="">Not set</option><option>Class 11</option><option>Class 12</option><option>Drop year</option></select></Row>
          </Card>
          <Card title="JEE scope"><p>Set the exam focus Minima includes with questions sent to Dot through the private channel.</p>
            <div className="studio-exams" role="group" aria-label="JEE scope">{exams.map(({label,icon:Icon})=><button type="button" className="studio-orbital" key={label} aria-pressed={prefs.exam===label} onClick={()=>change({exam:prefs.exam===label?'':label})}><Icon aria-hidden="true"/><span>{label}</span></button>)}</div>
            <small className="studio-note">{prefs.exam ? 'Select it again to clear the exam focus.' : 'No exam focus selected.'}</small>
          </Card>
          <Card title="Board behaviour">
            <Row title="Enter sends the message" detail="Shift+Enter always adds a line. When off, use Send or Ctrl+Enter."><Toggle label="Enter sends the message" checked={prefs.enterSends} onChange={value=>change({enterSends:value})}/></Row>
            <Row title="Resume the most recent conversation" detail="Open your last saved lesson when the private board starts."><Toggle label="Resume the most recent conversation" checked={prefs.resume} onChange={value=>change({resume:value})}/></Row>
          </Card>
          <Card title="Desktop integration"><Row title="Launch at sign-in and global shortcut" detail="These belong to the companion app; the private board opens from its desktop shortcut."><span className="studio-unavailable">Not available here</span></Row></Card>
        </>}
        {page==='appearance'&&<>
          <Card title="Surfaces and reading">
            <Row title="Settings theme" detail="Choose independently of the teaching board."><select aria-label="Settings theme" value={prefs.settingsTheme} onChange={e=>change({settingsTheme:e.target.value as StudioPrefs['settingsTheme']})}><option value="night">Emerald</option><option value="day">Ivory</option></select></Row>
            <Row title="Board theme" detail="Applies to the preview and the live board."><select aria-label="Board theme" value={prefs.boardTheme} onChange={e=>change({boardTheme:e.target.value as StudioPrefs['boardTheme']})}><option value="chalk">Blackboard</option><option value="paper">Ivory board</option></select></Row>
            <Row title="Lesson text size" detail="Resize the main explanation, not the application menus."><select aria-label="Lesson text size" value={prefs.lessonSize} onChange={e=>change({lessonSize:e.target.value as StudioPrefs['lessonSize']})}><option value="standard">Standard</option><option value="large">Large</option><option value="extra-large">Extra large</option></select></Row>
            <Row title="Welcome sketches" detail="Show or hide the decorative board illustrations."><Toggle label="Welcome sketches" checked={prefs.sketches} onChange={value=>change({sketches:value})}/></Row>
            <Row title="Interface motion" detail="Minima always respects the operating system’s reduced-motion setting."><Toggle label="Interface motion" checked={prefs.motion} onChange={value=>change({motion:value})}/></Row>
            <Row title="Companion and dock" detail="The private board doesn’t change your desktop companion."><span className="studio-unavailable">Not available here</span></Row>
          </Card><Lesson prefs={prefs}/>
        </>}
        {page==='voice'&&<><Card title="Teaching controls"><Row title="Live teaching on startup" detail="Reveal the next reply progressively while it plays. Reveal Answer still applies to one reply."><Toggle label="Live teaching on startup" checked={prefs.liveTeaching} onChange={value=>change({liveTeaching:value})}/></Row></Card><Card title="Narration">{voice}</Card></>}
        {page==='memory'&&<div className="studio-card"><MemorySettings/></div>}
        {page==='focus'&&<Card title="Focus rules and schedule"><ActivityPanel snapshot={snapshot} refresh={refresh} settingsMode variant="studio-focus"/></Card>}
        {page==='activity'&&<Card title="Your local activity"><ActivityPanel snapshot={snapshot} refresh={refresh} settingsMode={false}/></Card>}
        {page==='privacy'&&<Permissions snapshot={snapshot} refresh={refresh}/>}
        {page==='connections'&&<><Card title="Private Slack relay">{connections}</Card><Card title="Coaching platforms"><Row title="Vibrant Academy" detail="Coaching integration is not part of this settings release."><span className="studio-unavailable">Not connected</span></Row></Card></>}
        {page==='storage'&&<Storage chats={chats} audioBusy={audioBusy} exportPrefs={exportPrefs}/>}
        {page==='about'&&<><Card title="Minima Desktop"><Row title="Installed version" detail="Private board • Studio Settings"><strong>{version||'Unavailable'}</strong></Row>
          <Row title="Keyboard help" detail="Ctrl+K finds settings. Escape dismisses the active layer and then returns to your lesson."><kbd>Ctrl K</kbd></Row>
        </Card><Card title="Open-source notices">{Object.entries(notes).map(([file,notice])=><details key={file}><summary>{file.split('/').at(-1)?.replace(/-(OFL|LICENSE)\.txt$/i,'')}</summary><pre>{notice}</pre></details>)}</Card></>}
      </section>
    </div>
    {searchOpen&&<div className="studio-search" role="region" aria-label="Find a setting"><form onSubmit={e=>{e.preventDefault();if(results[0])go(results[0].id);}}>
      <Search aria-hidden="true"/><input type="search" ref={searchBox} aria-label="Search settings" value={query} maxLength={100} placeholder="Find a setting…" onChange={e=>setQuery(e.target.value)}/>
      <button type="button" className="mp-icon" aria-label="Close search" onClick={shutSearch}><X/></button>
      {results.map(result=><button type="button" className="studio-result" key={result.id} onClick={()=>go(result.id)}><result.icon aria-hidden="true"/><span>{result.label}</span><ChevronRight aria-hidden="true"/></button>)}
      {!results.length&&<p>{terms.length?'No matching settings.':'Try “font”, “voice”, or “permissions”.'}</p>}
    </form></div>}
  </dialog>;
}
