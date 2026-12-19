
import {ChevronRight,EyeOff,Globe,X} from 'lucide-react';
import {useEffect,useId,useRef,useState} from 'react';
import type {ActivitySnapshot} from '../core/pilot-activity-bridge';
import './website-browser-picker.css';

const browsers=['chrome','edge'] as const;
type Browser=(typeof browsers)[number];
const labels={chrome:'Google Chrome',edge:'Microsoft Edge'};

function BrowserMark({browser}:{browser:Browser}){
  const id=useId();
  return <svg viewBox="0 0 32 32" aria-hidden="true" className="website-browser-mark">
    {browser==='chrome'?<>
      <circle cx="16" cy="16" r="15" fill="#ea4335"/>
      <path d="M16 8.5h13a15 15 0 0 1-13 22.5l6.5-11.2Z" fill="#fbbc05"/>
      <path d="M9.5 19.8 3 8.5A15 15 0 0 0 16 31l6.5-11.2Z" fill="#34a853"/>
      <circle cx="16" cy="16" r="7.2" fill="#4285f4" stroke="white" strokeWidth="1.3"/>
    </>:<>
      <defs>
        <linearGradient id={id+'-a'} x1="0" x2="1" y1="1" y2="0"><stop stopColor="#1146bc"/><stop offset="1" stopColor="#00bbed"/></linearGradient>
        <linearGradient id={id+'-b'} x1="0" x2="1"><stop stopColor="#0bc795"/><stop offset="1" stopColor="#4cdf49"/></linearGradient>
      </defs>
      <path d="M30.7 20.5c-2.3 1.4-5.2 2.1-8.3 2.1-5.3 0-8.5-2.7-8.5-6.8 0-3.7 2.6-6.6 6.6-7.9C11 6.3 3.3 12.7 3.3 20c0 6.7 5.1 11 12.2 11 6.6 0 12.6-3.1 15.2-8.4.4-.8.4-1.5 0-2.1Z" fill={'url(#'+id+'-a)'}/>
      <path d="M1.3 19.6A15 15 0 0 1 16.4 1C25.3 1 31 6.8 31 13.3c0 2.3-.8 4.1-2.4 4.1H14.1c-.1-3.6 2.5-6.7 6.4-7.3-8.3-2.5-15.6 1.9-19.2 9.5Z" fill={'url(#'+id+'-b)'}/>
    </>}
  </svg>;
}

export default function WebsiteBrowserPicker({snapshot,refresh,disable,resume,privateMode=false,busy=false}:{
  snapshot?:ActivitySnapshot;
  refresh:(value:ActivitySnapshot)=>void;
  disable?:()=>Promise<boolean>;
  resume?:()=>Promise<boolean>;
  privateMode?:boolean;
  busy?:boolean;
}){
  const [open,setOpen]=useState(false);
  const [opening,setOpening]=useState<Browser>();
  const [pending,setPending]=useState<Browser>();
  const [error,setError]=useState('');
  const trigger=useRef<HTMLButtonElement>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const connection=snapshot?.browserConnection;
  const installed=connection?.installedBrowsers??[];
  const enabled=snapshot?.settings.permissions.browser===true;
  const remembered=connection?.approvedBrowsers??browsers.filter(browser=>connection?.[browser]==='connected');
  const approved=enabled?remembered:[];
  const privatePaused=snapshot?.settings.permissions.privateWeb===false;
  const grantedBrowsers=privateMode?(enabled?connection?.privateBrowsers??[]:[]):remembered;
  const shownBrowsers=privateMode?connection?.savedPrivateBrowsers??grantedBrowsers:remembered;
  const trackingOn=privateMode?!privatePaused:enabled;
  const turnOnLabel=privateMode?'Turn on private-window activity':'Turn on website activity';
  const turnOffLabel=privateMode?'Turn off private-window activity':'Turn off website activity';
  const pendingGranted=!!pending&&enabled&&grantedBrowsers.includes(pending)&&connection?.[pending]==='connected';
  const Icon=privateMode?EyeOff:Globe;
  const heading=privateMode?'Private windows':'Website activity permission';
  useEffect(()=>{
    if(!open||!pendingGranted)return;
    const frame=window.requestAnimationFrame(()=>{
      dialog.current?.close();
      setOpen(false);setPending(undefined);setError('');trigger.current?.focus();
    });
    return ()=>window.cancelAnimationFrame(frame);
  },[open,pendingGranted]);
  useEffect(()=>{
    if(!open)return;
    const node=dialog.current;
    if(node&&!node.open)node.showModal();
    return ()=>{if(node?.open)node.close();};
  },[open]);
  function close(){
    dialog.current?.close();
    setOpen(false);setError('');
    window.requestAnimationFrame(()=>trigger.current?.focus());
  }
  async function choose(browser:Browser){
    const managing=privateMode&&grantedBrowsers.includes(browser);
    setError('');setPending(managing?undefined:browser);setOpening(browser);
    try{
      if(privateMode){
        await window.minimaAskDot.ActivityOpenPrivateSettings(browser);
        if(managing)close();
      }else refresh(await window.minimaAskDot.ActivityChooseWebsiteBrowser(browser));
    }
    catch(e){
      setPending(undefined);
      const message=e instanceof Error?e.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/u,''):'';
      setError(message||'Could not open browser approval. Make sure the browser is running, then try again.');
    }finally{setOpening(undefined);}
  }
  const renderBadge=(browser:Browser)=><span className={'website-browser-chip'+(!enabled||!trackingOn||connection?.[browser]!=='connected'||!grantedBrowsers.includes(browser)?' is-paused':'')} key={browser} title={labels[browser]} aria-label={labels[browser]+(enabled&&trackingOn&&grantedBrowsers.includes(browser)?' approved':' saved')}><BrowserMark browser={browser}/></span>;
  async function remove(browser:Browser){
    setError('');
    if(snapshot?.settings.strictBlock){setError('Turn off Strict block first.');return;}
    setOpening(browser);
    try{
      refresh(await (privateMode?window.minimaAskDot.ActivityRemovePrivateBrowser(browser):window.minimaAskDot.ActivityRemoveWebsiteBrowser(browser)));
      if(!privateMode)trigger.current?.focus();
    }catch(e){
      const message=e instanceof Error?e.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/u,''):'';
      setError(message||'Could not remove this browser. Try again.');
    }finally{setOpening(undefined);}
  }
  return <>
    <div className="website-permission-controls">
    <button ref={trigger} type="button" className="studio-system-row website-permission-row" onClick={()=>{setOpen(true);setError('');}}
      disabled={!snapshot||busy} aria-haspopup="dialog" aria-label={heading}>
      <Icon aria-hidden="true"/>
      <span><strong>{heading}</strong><small>{privateMode?'Choose where to include Incognito or InPrivate activity.':'Choose which browsers Minima can use for website activity.'}</small></span>
      <span className="website-permission-summary">
        {!shownBrowsers.length&&<span className="website-permission-choose">Choose browsers</span>}
        <ChevronRight size={16} aria-hidden="true"/>
      </span>
    </button>
    {shownBrowsers.length>0&&<div className="website-approved-browsers">
      {shownBrowsers.map(browser=><div className="website-approved-browser" key={browser}>
        {renderBadge(browser)}
        <button type="button" className="website-browser-remove" disabled={busy||!!opening}
          aria-label={'Remove '+labels[browser]+(privateMode?' from Private windows':'')} title={privateMode?'Open browser settings to turn off private access':'Remove '+labels[browser]} onClick={()=>void remove(browser)}><X size={11} aria-hidden="true"/></button>
      </div>)}
    </div>}
    {!trackingOn&&shownBrowsers.length>0&&resume&&<button type="button" className="mp-chip website-permission-off" disabled={busy||!!opening} onClick={()=>{setError('');void resume();}}>{turnOnLabel}</button>}
    {trackingOn&&(!privateMode||shownBrowsers.length>0)&&disable&&<button type="button" className="mp-chip studio-danger website-permission-off" disabled={busy||!!opening} onClick={()=>{
      if(snapshot?.settings.strictBlock){setError('Turn off Strict block first.');return;}
      void disable().then(ok=>{if(ok){setPending(undefined);close();}});
    }}>{turnOffLabel}</button>}
    </div>
    {!privateMode&&!!connection?.pendingRemovals?.length&&<small role="status" className="website-picker-removal">Removed from Minima. Browser permissions will clear when {connection.pendingRemovals.map(browser=>labels[browser]).join(' and ')} reconnects.</small>}
    {!open&&error&&<p role="alert" className="website-picker-error">{error}</p>}
    {open&&<dialog ref={dialog} className="website-browser-dialog" aria-label={privateMode?'Choose private browsers':'Choose your browsers'}
      onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}}}
      onCancel={event=>{event.preventDefault();close();}}
      onClick={event=>{if(event.target===event.currentTarget)close();}}>
      <div className="website-picker-choices">
        {browsers.map(browser=>{
          const granted=enabled&&grantedBrowsers.includes(browser);
          const eligible=installed.includes(browser)&&(!privateMode||approved.includes(browser));
          const waiting=pending===browser&&!granted;
          return <button type="button" key={browser} className="website-picker-option"
            aria-label={labels[browser]} aria-busy={waiting||undefined}
            disabled={!eligible||(granted&&!privateMode)||!!opening||busy} onClick={()=>void choose(browser)}>
            <BrowserMark browser={browser}/>
          </button>;
        })}
      </div>
      {error&&<p role="alert" className="website-picker-error">{error}</p>}
    </dialog>}
  </>;
}
