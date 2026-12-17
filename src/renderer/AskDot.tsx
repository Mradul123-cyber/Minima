import { ArrowUp, BookOpen, Camera, History, Layers, Mic, Moon, Paperclip, PencilLine, Settings, SquarePen, Sun, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { AskDotStatus } from '../core/ask-dot';
import { ASK_DOT_CHANNEL_TEST, ASK_DOT_MAX } from '../core/ask-dot';
import { PILOT_PROMPT_MAX, readBoardReply } from '../core/ask-dot-board';
import { MinimaMark, PilotReply } from './AskDotReply';
import type { BoardPresentation } from './AskDotReply';
import AskDotStudio from './AskDotStudio';
import type { StudioPage } from './AskDotStudio';
import { studioDefaults, studioNeedsRestart } from '../core/studio-settings';
import type { StudioPrefs } from '../core/studio-settings';
import { VoiceSettings, usePilotSpeech } from './AskDotVoice';
import { defaultVoicePrefs } from '../core/pilot-voice';
import type { VoicePrefs } from '../core/pilot-voice';
import { fallbackNarration, spokenText } from '../core/pilot-narration';
import { WelcomeArt, WelcomeHeading } from './AskDotArt';
import type { ActivitySnapshot } from '../core/pilot-activity-bridge';
import './ask-dot.css';

type Turn = { id:string; prompt: string; reply?: string; error?: string };
type Chat = { id: string; turns: Turn[] };
const cacheKey = 'minima-board-pilot-chats-v1';
function readChats(): Chat[] {
  try {
    const value = JSON.parse(localStorage.getItem(cacheKey) ?? '[]');
    if (Array.isArray(value)) return (value as Chat[]).slice(0,12).map(chat=>({...chat,turns:chat.turns.map(turn=>({...turn,id:turn.id||crypto.randomUUID()}))}));
  } catch { /* Storage is optional for the pilot. */ }
  return [];
}
function title(chat: Chat) {
  const first = chat.turns[0]?.prompt.split(/\s+/).slice(0, 8).join(' ') ?? 'New conversation';
  return first.length > 58 ? first.slice(0, 57) + '…' : first;
}
function Tool({ label, children, onClick, muted }: {label: string; children: ReactNode; onClick: () => void; muted?: boolean}) {
  return <button type="button" className={'mp-icon' + (muted ? ' is-muted' : '')} aria-label={label} title={label} onClick={onClick}>{children}</button>;
}
function connectionText(status: AskDotStatus | undefined) {
  if (status === 'board-pilot' || status === 'connected' || status === 'channel-test') return 'Slack connected';
  return status === 'setup' ? 'Slack setup required' : status === 'disconnected' ? 'Slack not connected' : 'Checking Slack';
}

export default function AskDot() {
  const [status, setStatus] = useState<AskDotStatus>();
  const [prompt, setPrompt] = useState('');
  const [chats, setChats] = useState<Chat[]>(readChats);
  const [chatsReady,setChatsReady]=useState(false);
  const [active, setActive] = useState<string>();
  const [panel, setPanel] = useState<'history'>();
  const [studio,setStudio]=useState<{page:StudioPage;search?:boolean}>();
  const [prefs,setPrefs]=useState<StudioPrefs>(()=>({...studioDefaults,boardTheme:localStorage.getItem('minima-pilot-theme')==='light'?'paper':'chalk'}));
  const prefsRef=useRef(prefs);
  const prefsQueue=useRef<Promise<void>>(Promise.resolve());
  const prefsChange=useRef(0);
  const [studioVersion,setStudioVersion]=useState<string>();
  const [studioIssue,setStudioIssue]=useState<'restart'|'load'|'save'>();
  const studioError=studioIssue==='restart'?'This window is still using the previous Minima build. Finish or copy any draft, quit Minima from the private board tray, then reopen Minima Private Board. Reloading this window doesn’t update the settings service.'
    :studioIssue==='save'?'These settings are only applied in this window until they’re saved.'
      :studioIssue==='load'?'Could not load the saved Settings. Your saved file has not been changed.':'';
  const boardTouched=useRef(false);
  const studioOpen=Boolean(studio);
  const [activity,setActivity]=useState<ActivitySnapshot>();
  const [shareActivity,setShareActivity]=useState(false);
  useEffect(()=>{
    let mounted=true;
    const poll=()=>void window.minimaAskDot.Activity?.().then(s=>{if(mounted)setActivity(s);}).catch(()=>{});
    poll();
    const timer=window.setInterval(poll,studioOpen ? 3000 : 5000);
    return ()=>{mounted=false;window.clearInterval(timer);};
  },[studioOpen]);
  const mayShareActivity=activity?.settings.permissions.personalization===true&&activity.settings.permissions.shareSummary===true;
  const [memoryRelay, setMemoryRelay] = useState<'connected' | 'needs-permission' | 'off'>('off');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<'connect' | 'send'>();
  const light=prefs.boardTheme==='paper';
  const composer = useRef<HTMLTextAreaElement>(null);
  const feedEnd = useRef<HTMLDivElement>(null);
  const [voicePrefs,setVoicePrefs]=useState<VoicePrefs>({...defaultVoicePrefs});
  const [voiceConfigured,setVoiceConfigured]=useState(false);
  const [teaching,setTeaching]=useState(false);
  const [instant,setInstant]=useState(false);
  const [playback,setPlayback]=useState<{id:string;view:BoardPresentation}>();
  const [spoken,setSpoken]=useState<ReadonlySet<string>>(new Set());
  const [deleteChat,setDeleteChat]=useState<string>();
  const currentChat=useRef<string|undefined>(undefined);
  const speechVersion=useRef(0);
  const speech=usePilotSpeech(voicePrefs);

  function applyStudio(update:Partial<StudioPrefs>) {
    const next={...prefsRef.current,...update};
    prefsRef.current=next;
    setPrefs(next);
    if(update.liveTeaching!==undefined)setTeaching(update.liveTeaching);
    saveStudio();
  }
  function saveStudio() {
    const next=prefsRef.current;
    const seq=++prefsChange.current;
    prefsQueue.current=prefsQueue.current.catch(()=>{}).then(()=>window.minimaAskDot.StudioSave(next));
    void prefsQueue.current.then(()=>{if(seq===prefsChange.current)setStudioIssue(undefined);},error=>{
      if(seq===prefsChange.current)setStudioIssue(studioNeedsRestart(error)?'restart':'save');
    });
  }
  function openStudio(page:StudioPage='general',search=false) {
    boardTouched.current=true;
    setPanel(undefined);
    setStudio({page,search});
  }
  function closeStudio() {setStudio(undefined);requestAnimationFrame(()=>composer.current?.focus());}

  function stopSpeaking() {
    speechVersion.current++;
    speech.stop();
    setPlayback(undefined);
  }

  function changeVoice(prefs:VoicePrefs) {
    setVoicePrefs(prefs);
    void window.minimaAskDot.VoiceWritePreferences(prefs).catch(()=>setNotice('Could not save voice preferences.'));
  }

  async function say(turn:Turn,conversationId:string,progressive=false) {
    if (!turn.reply) return;
    stopSpeaking();
    const version=speechVersion.current;
    const parsed=readBoardReply(turn.reply);
    const authored='card' in parsed ? parsed.card.teaching : undefined;
    const fallback=fallbackNarration(turn.reply);
    const plan=authored?.map(cue=>({...cue,say:spokenText(cue.say)})).filter(cue=>cue.say) ?? [];
    const cues=plan.length ? plan : fallback.map(step=>({say:step.text,reveal:step.key?[step.key]:[],highlight:step.key?[step.key]:[],scene:undefined}));
    if (!cues.length) return;
    const revealed=new Set<string>(['title']);
    let scene:number|undefined;
    if (progressive) setPlayback({id:turn.id,view:{revealed:new Set(revealed)}});
    try {
      await speech.play(cues.map((cue,index)=>({text:cue.say,key:String(index)})),{conversationId,responseId:turn.id},key=>{
        if(version!==speechVersion.current) return;
        const cue=cues[Number(key)];
        if(!cue) return;
        for(const target of cue.reveal ?? []) revealed.add(target);
        if(cue.scene!==undefined) {scene=cue.scene;revealed.add('visual');}
        setSpoken(current=>new Set([...current,turn.id]));
        setPlayback({id:turn.id,view:{revealed:progressive ? new Set(revealed) : undefined,highlighted:new Set(cue.highlight ?? []),scene}});
      });
    } catch { /* The voice hook presents its playback error. */ }
    finally { if(version===speechVersion.current) setPlayback(undefined); }
  }

  async function removeConversation(id:string) {
    try {
      if(currentChat.current===id) newChat();
      await window.minimaAskDot.VoiceClearConversation(id);
      setChats(value=>value.filter(item=>item.id!==id));
      setDeleteChat(undefined);
    } catch {setNotice('Could not delete this conversation’s cached audio. Try again.');}
  }
  const chat = chats.find(c => c.id === active);
  const live = status === 'board-pilot' || status === 'connected';
  const limit = status === 'connected' ? ASK_DOT_MAX : PILOT_PROMPT_MAX;

  useEffect(() => {
    void window.minimaAskDot.VoiceReadPreferences().then(setVoicePrefs).catch(()=>{});
    void window.minimaAskDot.VoiceConfigured().then(setVoiceConfigured).catch(()=>{});
  }, []);
  useEffect(() => { void window.minimaAskDot.Status().then(setStatus).catch(() => setNotice('Minima could not start this private board.')); void window.minimaAskDot.MemoryRelayStatus().then(setMemoryRelay).catch(() => {}); }, []);
  useEffect(() => {
    let alive=true;
    const prefsLoad=Promise.resolve().then(()=>window.minimaAskDot.StudioRead()).then(data=>{
      if(!alive)return;
      setStudioVersion(data.version);
      if(data.prefs&&prefsChange.current===0) {
        prefsRef.current=data.prefs;
        setPrefs(data.prefs);
        setTeaching(data.prefs.liveTeaching);
      }
    }).catch(error=>{if(alive&&prefsChange.current===0)setStudioIssue(studioNeedsRestart(error)?'restart':'load');});
    void Promise.all([window.minimaAskDot.ReadVoiceChats().catch(()=>null),prefsLoad]).then(([saved])=>{
      if(!alive)return;
      if(saved)setChats(saved);
      const latest=saved?.[0];
      if(latest&&prefsRef.current.resume&&!boardTouched.current){currentChat.current=latest.id;setActive(latest.id);}
      setChatsReady(true);
    });
    return ()=>{alive=false;};
  },[]);
  useEffect(() => {
    if(!chatsReady) return;
    try { localStorage.setItem(cacheKey, JSON.stringify(chats.slice(0, 12))); } catch { /* Fall back to the main-process archive. */ }
    void window.minimaAskDot.WriteVoiceChats(chats).catch(()=>setNotice('Could not save this conversation locally.'));
  }, [chats,chatsReady]);
  useEffect(() => {
    function onKey(event:KeyboardEvent) {
      if(studioOpen||event.defaultPrevented||event.altKey||!(event.ctrlKey||event.metaKey)||event.key.toLowerCase()!=='k')return;
      event.preventDefault();boardTouched.current=true;setPanel(undefined);setStudio({page:'general',search:true});
    }
    window.addEventListener('keydown',onKey);
    return ()=>window.removeEventListener('keydown',onKey);
  },[studioOpen]);
  useEffect(() => { if (chat) feedEnd.current?.scrollIntoView({ block: 'end' }); }, [chat]);

  async function connect() {
    if (busy) return;
    setBusy('connect');
    setNotice('Complete Slack authorization in your browser.');
    try {
      const res = await window.minimaAskDot.Connect();
      setNotice(res.ok ? '' : res.error);
      setStatus(await window.minimaAskDot.Status());
      setMemoryRelay(await window.minimaAskDot.MemoryRelayStatus());
      if (res.ok) { setPanel(undefined); setStudio(undefined); requestAnimationFrame(()=>composer.current?.focus()); }
    } catch { setNotice('Could not connect to Slack.'); }
    finally { setBusy(undefined); }
  }
  function newChat() {
    boardTouched.current=true;
    stopSpeaking(); currentChat.current=undefined;
    setActive(undefined);
    setPrompt('');
    setPanel(undefined);
    setNotice('');
    composer.current?.focus();
  }
  function openChat(id: string) {
    boardTouched.current=true;
    stopSpeaking(); currentChat.current=id;
    setActive(id);
    setPanel(undefined);
    setNotice('');
    setPrompt('');
  }
  function useStarter(starter: string) {
    boardTouched.current=true;
    setPrompt(starter + ' ');
    requestAnimationFrame(() => {
      const node = composer.current;
      node?.focus();
      node?.setSelectionRange(node.value.length, node.value.length);
    });
  }
  function updateChat(id: string, transform: (c: Chat) => Chat) {
    setChats(all => {
      const current = all.find(c => c.id === id) ?? { id, turns: [] };
      return [transform(current), ...all.filter(c => c.id !== id)].slice(0, 12);
    });
  }
  async function send(e?: FormEvent, fixed = false) {
    e?.preventDefault();
    const text = fixed ? ASK_DOT_CHANNEL_TEST : prompt.trim();
    if (!text || busy || !chatsReady || (!live && !fixed)) return;
    boardTouched.current=true;
    const id = active ?? crypto.randomUUID();
    const turnId=crypto.randomUUID();
    const autoTeach=teaching && !instant && !fixed && voiceConfigured;
    if(autoTeach) void speech.unlock();
    stopSpeaking();
    currentChat.current=id;
    const versionAtSend=speechVersion.current;
    const turnIndex = chat?.turns.length ?? 0;
    const previous = status === 'board-pilot' ? chat?.turns.filter(t => t.reply).at(-1) : undefined;
    let context: string | undefined;
    if (previous?.reply) {
      const parsed = readBoardReply(previous.reply);
      const response = 'card' in parsed ? parsed.card.blocks.find(b => b.type === 'prose')?.text ?? parsed.card.title : parsed.text;
      context = 'Previous question: ' + previous.prompt.slice(0, 145) + '\nPrevious answer: ' + response.slice(0, 155);
    }
    if(!fixed&&status==='board-pilot'&&prefs.exam)context=('Student exam focus: '+(prefs.exam==='Both exams'?'JEE Main and JEE Advanced':prefs.exam)+'.\n'+(context??'')).slice(0,330);
    setActive(id);
    setPanel(undefined);
    setBusy('send');
    setNotice('');
    setPrompt('');
    updateChat(id, c => ({ ...c, turns: [...c.turns, { id:turnId, prompt: text }] }));
    const mode={live:teaching && !fixed,reveal:instant};
    setInstant(false);
    setShareActivity(false);
    let outcome: Turn;
    try {
      const res = await window.minimaAskDot.Send(text, context, turnIndex === 0,mode,mayShareActivity&&shareActivity);
      outcome = res.ok ? { id:turnId,prompt: text, reply: res.text } : { id:turnId,prompt: text, error: res.error };
      setStatus(await window.minimaAskDot.Status().catch(() => status));
    } catch { outcome = { id:turnId,prompt: text, error: 'Could not confirm the reply. Check the private Slack thread before trying again.' }; }
    updateChat(id, c => ({ ...c, turns: c.turns.map((t, i) => i === turnIndex ? outcome : t) }));
    setBusy(undefined);
    if (autoTeach && outcome.reply && currentChat.current===id && versionAtSend===speechVersion.current) void say(outcome,id,true);
  }

  return <main className="minima-pilot" data-theme={prefs.boardTheme} data-lesson-size={prefs.lessonSize} data-motion={prefs.motion?'on':'off'}><div className="mp-board">
    <header className="mp-bar">
      <div className="mp-tools"><button className="mp-brand" type="button" aria-label="Minima home" onClick={newChat}><MinimaMark/>Minima</button>
        <span className="mp-rule"/>
        <Tool label="Conversation history" onClick={() => setPanel(panel === 'history' ? undefined : 'history')}><History/></Tool>
        <Tool label="New conversation" onClick={newChat}><SquarePen/></Tool>
      </div>
      <div className="mp-tools">{activity?.sensorOn&&<button type="button" className="mp-chip mp-activity-indicator" onClick={()=>openStudio('activity')}>● Activity on</button>}{activity?.status.focus&&<button type="button" className="mp-chip mp-activity-indicator" onClick={()=>void window.minimaAskDot.ActivityAction('emergency').then(setActivity).catch(()=>setNotice('Use the Minima tray menu to end focus.'))}>End focus</button>}<Tool label={light ? 'Chalk board' : 'Light board'} onClick={() => applyStudio({boardTheme:light?'chalk':'paper'})}>{light ? <Moon/> : <Sun/>}</Tool>
        <Tool label="Settings" onClick={() => openStudio()}><Settings/></Tool>
        <span className="mp-rule"/><Tool label="Close Minima board" onClick={() => void window.minimaAskDot.Close()}><X/></Tool>
      </div>
    </header>
    {panel==='history'&&<aside className="mp-panel" aria-label="Conversation history">
      <div><h2>History</h2><Tool label="Close panel" onClick={()=>setPanel(undefined)}><X/></Tool></div>
      {chats.length?chats.map(c=><div className="mp-chat-history" key={c.id}>
        <button type="button" className="mp-chip mp-history-row" onClick={()=>openChat(c.id)}><History/>{title(c)}</button>
        {deleteChat===c.id?<><button type="button" className="mp-chip" onClick={()=>void removeConversation(c.id)}>Confirm delete</button><button type="button" className="mp-chip" onClick={()=>setDeleteChat(undefined)}>Cancel</button></>
          :<button type="button" className="mp-icon" aria-label={'Delete conversation: '+title(c)} onClick={()=>setDeleteChat(c.id)}><X/></button>}
      </div>):<p>No conversations yet.</p>}
    </aside>}
    {studio&&<AskDotStudio initial={studio.page} initialSearch={studio.search} prefs={prefs} change={applyStudio} snapshot={activity} refresh={setActivity} chats={chats.length}
      close={closeStudio} version={studioVersion} audioBusy={speech.busy} error={studioError} retrySave={studioIssue==='save'?saveStudio:undefined}
      voice={<>{!voiceConfigured&&<p>Narration isn’t configured for this private board.</p>}<VoiceSettings prefs={voicePrefs} onChange={changeVoice} speech={speech} configured={voiceConfigured}/></>}
      connections={<div className="studio-connection">
        <p><strong>{connectionText(status)}</strong></p>
        {memoryRelay==='connected'&&<p>Memory and chat share this connection. Minima sends only selected context to your private channel.</p>}
        {memoryRelay==='needs-permission'&&<p>Connect Slack to enable chat and memory. Minima verifies that the channel contains only you and Dot.</p>}
        <p>This private relay sends text and a short excerpt of the preceding turn. It doesn’t send files, captures, or voice.</p>
        {status==='setup'&&<p>The local private Slack configuration is missing.</p>}
        {status==='disconnected'&&<button type="button" className="mp-chip" disabled={Boolean(busy)} onClick={()=>void connect()}>Connect Slack</button>}
        {status&&status!=='setup'&&status!=='disconnected'&&<button type="button" className="mp-chip" disabled={Boolean(busy)} onClick={()=>{
          void window.minimaAskDot.Disconnect().then(async next=>{setStatus(next);setMemoryRelay(await window.minimaAskDot.MemoryRelayStatus());}).catch(()=>setNotice('Could not disconnect Slack.'));
        }}>Disconnect Slack</button>}
        {notice&&<p role="status">{notice}</p>}
      </div>}
    />}
    {!chat && prefs.sketches && <WelcomeArt/>}
    <section className={'mp-workspace' + (chat ? ' mp-active' : ' mp-home')} aria-label={chat ? 'Conversation' : 'New conversation'}>
      {!chat && <div className="mp-welcome"><WelcomeHeading/></div>}
      {chat && <div className="mp-feed" aria-live="polite">
        {chat.turns.map((t, i) => <article className="mp-turn" key={t.id}>
          <div className="mp-student">{t.prompt}</div>
                    {t.reply ? <>
            <PilotReply reply={t.reply} presentation={playback?.id===t.id ? playback.view : undefined}/>
            <div className="mp-narration-actions">
              <button type="button" className="mp-chip" disabled={speech.busy} onClick={()=>{void speech.unlock();void say(t,chat.id);}}>
                {spoken.has(t.id) ? 'Replay' : 'Read aloud'}
              </button>
            </div>
          </> : <p className="mp-pending">{t.error ?? (busy === 'send' && i === chat.turns.length - 1 ? 'Minima is working on it…' : 'The reply was not saved. Check the private Slack thread.')}</p>}
        </article>)}
        <div ref={feedEnd}/>
      </div>}
      <form className="mp-composer" aria-label="Ask Minima" onSubmit={e => void send(e)}>
        <Tool label="Attach a PDF or image" muted onClick={() => setNotice('The private relay is text-only. Attachments are not sent.')}><Paperclip/></Tool>
        <textarea ref={composer} value={prompt} onChange={e => {boardTouched.current=true;setPrompt(e.target.value);}}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
            if(!prefs.enterSends&&!e.ctrlKey&&!e.metaKey)return;
            e.preventDefault();
            if (!e.repeat) e.currentTarget.form?.requestSubmit();
          }} maxLength={limit} rows={1} placeholder="Ask Minima anything..." aria-label="Question"/>
        <Tool label="Capture screen" muted onClick={() => setNotice('Screen captures are not sent through the private relay.')}><Camera/></Tool>
                <Tool label="Voice typing" onClick={()=>{
          composer.current?.focus();
          void window.minimaAskDot.VoiceDictation().then(r=>{if(!r.ok)setNotice(r.error);}).catch(()=>setNotice('Use Windows+H to start Windows voice typing.'));
        }}><Mic/></Tool>
        <button className="mp-send" type="submit" title="Send" aria-label="Send" disabled={Boolean(busy) || !live || !chatsReady || !prompt.trim()}><ArrowUp/></button>
      </form>
      <div className="mp-teaching-controls">
        <button type="button" className="mp-chip" aria-pressed={teaching} onClick={()=>{
          if(teaching){stopSpeaking();setInstant(false);} else void speech.unlock();
          setTeaching(!teaching);
        }}>Live teaching</button>
        {teaching && <label><input type="checkbox" checked={instant} onChange={e=>setInstant(e.target.checked)}/> Reveal answer</label>}
        {teaching && <label>Speed <select aria-label="Playback speed" value={voicePrefs.speed} onChange={e=>changeVoice({...voicePrefs,speed:Number(e.target.value)})}>
          {[...new Set([.75,1,1.25,1.5,voicePrefs.speed])].sort().map(v=><option key={v} value={v}>{v}×</option>)}
        </select></label>}
      </div>
      {mayShareActivity&&<label className="mp-status"><input type="checkbox" checked={shareActivity} onChange={e=>setShareActivity(e.target.checked)}/> Let Dot request activity totals for this message</label>}
      {activity?.advice&&<p className="mp-status" role="status">{activity.advice}</p>}
      {speech.error && <p className="mp-status" role="status">{speech.error}</p>}
      {teaching && !voiceConfigured && <p className="mp-status">Voice is not configured. Visual answers still work.</p>}
      {!chat && <nav className="mp-starters" aria-label="Study starters">
        <button className="mp-chip" type="button" onClick={() => useStarter('Explain the concept of')}><BookOpen/> Explain a concept</button>
        <button className="mp-chip" type="button" onClick={() => useStarter('Solve this problem:')}><PencilLine/> Solve a problem</button>
        <button className="mp-chip" type="button" onClick={() => useStarter('Quiz me on')}><Layers/> Quiz me</button>
      </nav>}
      {status === 'disconnected' && !studioOpen && <button type="button" className="mp-connect" disabled={Boolean(busy)} onClick={() => void connect()}>Connect Slack</button>}
      {status === 'channel-test' && <button type="button" className="mp-connect" disabled={Boolean(busy)} onClick={() => void send(undefined, true)}>Send channel test</button>}
      {status === 'setup' && <p className="mp-status">Private Slack setup required. Open Settings.</p>}
      {notice && <p className="mp-status" role="status">{notice}</p>}
      {!chat && chats[0] && <button type="button" className="mp-resume" onClick={() => chats[0] && openChat(chats[0].id)}><History/> Continue <strong>{title(chats[0])}</strong><span aria-hidden="true">→</span></button>}
    </section>
    {!chat && <div className="mp-ledge" aria-hidden="true"><div className="mp-chalk"><i/><i/><i/></div><div className="mp-eraser">minima</div></div>}
  </div></main>;
}
