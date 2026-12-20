import { useEffect, useRef, useState, type PointerEvent, type SVGProps } from 'react';
import { DOCK_DRAFT_LIMIT, type CompanionState } from '../core/desktop-companion';
import goku from './assets/goku.png';
import './desktop-companion.css';

const icons = {
  attach: 'M20.5 11.5 11 21a6 6 0 0 1-8.5-8.5L13 2a4.25 4.25 0 0 1 6 6L9 18a2.4 2.4 0 0 1-3.4-3.4l9.2-9.2',
  send: 'M3 3.5 21 12 3 20.5 6.6 12 3 3.5ZM6.6 12H21',
  close: 'M6 6l12 12M6 18 18 6',
  area: 'M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3m-8 0H5a2 2 0 0 1-2-2v-3M9 12h6m-3-3v6',
  screen: 'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 21h8m-4-3v3',
  capture: 'M1.5 7V4.5a2 2 0 0 1 2-2H6M18 2.5h2.5a2 2 0 0 1 2 2V7m0 10v2.5a2 2 0 0 1-2 2H18m-12 0H3.5a2 2 0 0 1-2-2V17M5 9h3l1.6-2.5h4.8L16 9h3v8H5ZM14.5 12.7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  mic: 'M8 5.5a4 4 0 0 1 8 0v5a4 4 0 0 1-8 0ZM4 11a8 8 0 0 0 16 0m-8 8v3.5',
  file: 'M6 2h8l5 5v15H5V2Zm8 0v6h5M9 13h6m-6 4h4',
};
function Icon({type,...props}:SVGProps<SVGSVGElement> & {type:keyof typeof icons}) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={type === 'capture' ? 1.55 : 1.8}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d={icons[type]}/></svg>;
}
function Goku() {
  // Keep the boots planted. The layers overlap at the sash as the chest rises.
  return <span className="goku" aria-hidden="true">
    <img className="companion-image" src={goku} data-companion="goku" alt="" draggable={false}/>
    <span className="upper-body">
      <img src={goku} alt="" draggable={false}/>
      <svg className="blink" viewBox="0 0 180 432">
        <defs>
          <linearGradient id="lid" x2="0" y2="1">
            <stop stopColor="#bb643c"/>
            <stop offset="1" stopColor="#ffb97f"/>
          </linearGradient>
        </defs>
        <ellipse cx="95" cy="91" rx="8.4" ry="7.7" fill="url(#lid)"/>
        <ellipse cx="116.6" cy="89.7" rx="5.1" ry="7.4" fill="url(#lid)"/>
        <path d="M89 92q5 5 12 0m12-1q4 4 7-1" fill="none" stroke="#472016" strokeWidth="2" strokeLinecap="round"/>
      </svg>
    </span>
  </span>;
}

export default function DesktopCompanion({ dock }: { dock: boolean }) {
  const bridge = window.minimaCompanion;
  const [state, setState] = useState<CompanionState>({open:false,faceLeft:false,dark:true});
  const [held,setHeld] = useState(false);
  const [draft,setDraft] = useState('');
  const [notice,setNotice] = useState('');
  const pointer = useRef<number | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    let active = true;
    const off = bridge.onState(setState);
    void bridge.state().then(s => { if (active) setState(s); }).catch(() => {});
    return () => { active = false; off(); };
  }, [bridge]);
  function down(e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 || pointer.current !== null) return;
    e.preventDefault();
    pointer.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setHeld(true);
    void bridge.dragStart().catch(() => setHeld(false));
  }
  function up(e: PointerEvent<HTMLButtonElement>, cancel = false) {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    setHeld(false);
    void bridge.dragEnd(cancel).catch(() => {});
  }
  function openBoard() {
    void bridge.openBoard(draft).catch(() => setNotice('Could not open the board.'));
  }
  useEffect(() => bridge.onDraftCleared(() => setDraft('')), [bridge]);
  useEffect(() => {
    if (dock && state.open) area.current?.focus();
  }, [dock,state.open]);
  if (!dock) return <button className="orb-button" type="button"
      aria-label={state.open ? 'Open Minima board' : 'Open Minima dock'} aria-expanded={state.open}
      data-open={state.open} data-face-left={state.faceLeft} data-held={held}
      onPointerDown={down} onPointerUp={e=>up(e)} onPointerCancel={e=>up(e,true)} onLostPointerCapture={e=>up(e,true)}
      onClick={e => { if (e.detail === 0) void bridge.click().catch(() => {}); }}>
    <Goku/>
  </button>;
  return <main className="panel" data-dark={state.dark} data-open={state.open} aria-label="Minima dock"
    onKeyDown={e => { if(e.key==='Escape'){e.preventDefault();void bridge.dismiss().catch(()=>{});} }}>
    {notice && <span className="dock-notice" role="status">{notice}</span>}
    <form className="composer" onSubmit={e=>{e.preventDefault();openBoard();}}>
      <button type="button" aria-label="Attachments unavailable" title="The private board sends text only" disabled><Icon type="attach"/></button>
      <textarea ref={area} rows={1} aria-label="Dock question" placeholder="Ask Minima..." maxLength={DOCK_DRAFT_LIMIT} value={draft}
        onChange={e=>{setDraft(e.target.value);void bridge.saveDraft(e.target.value).catch(()=>{});}}
        onKeyDown={e=>{
          if(e.key!=='Enter'||e.shiftKey||e.nativeEvent.isComposing||e.keyCode===229)return;
          e.preventDefault();
          if(!e.repeat)openBoard();
        }}/>
      <button className="capture" type="button" aria-label="Screen capture unavailable" title="The private board sends text only" disabled><Icon type="capture"/></button>
      <button type="button" title="Windows voice typing (Win + H)" aria-label="Voice typing" onClick={()=>{
        area.current?.focus();
        void bridge.dictate().then(r=>{if(!r.ok)setNotice(r.error);}).catch(()=>setNotice('Focus the prompt and press Windows + H.'));
      }}><Icon type="mic"/></button>
      <button className="send" type="submit" title="Open board with question" aria-label="Open board with question"><Icon type="send"/></button>
    </form>
  </main>;
}
