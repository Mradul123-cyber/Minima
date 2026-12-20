import { ArrowUp, BookOpen, Camera, History, Layers, Mic, Moon, Paperclip, PencilLine, Settings, SquarePen, Sun, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { AskDotStatus } from '../core/ask-dot';
import type { CloudflareInfo, ReasoningProvider } from '../core/reasoning';
import { ASK_DOT_CHANNEL_TEST, ASK_DOT_MAX } from '../core/ask-dot';
import { PILOT_PROMPT_MAX, readBoardReply } from '../core/ask-dot-board';
import { MinimaMark, PilotReply } from './AskDotReply';
import type { BoardPresentation } from './AskDotReply';
import AskDotStudio from './AskDotStudio';
import type { StudioPage } from './AskDotStudio';
import { studioDefaults, studioNeedsRestart } from '../core/studio-settings';
import type { StudioPrefs } from '../core/studio-settings';
import { usePilotSpeech } from './AskDotVoice';
import { defaultVoicePrefs, voicePlaybackSpeed } from '../core/pilot-voice';
import type { VoicePrefs } from '../core/pilot-voice';
import { planBoardNarration,spokenText } from '../core/pilot-narration';
import {readLectureReply} from '../core/experimental-lecture';
import {prepareWriting} from '../core/teaching-stage';
import {TeachingPlayer} from './TeachingPlayer';
import { WelcomeArt, WelcomeHeading } from './AskDotArt';
import type { ActivityAction, ActivitySnapshot } from '../core/pilot-activity-bridge';
import AskDotHistory, { chatTitle as title } from './AskDotHistory';
import { maxHistoryChats, legacyPilotHistorySchema } from '../core/pilot-voice';
import type { PilotHistory } from '../core/pilot-voice';
import './ask-dot.css';

type Turn = { id:string; prompt: string; reply?: string; error?: string };
type Chat = PilotHistory['chats'][number];
const cacheKey = 'minima-board-pilot-chats-v1';
function readChats(): Chat[] {
  try {
    const value = JSON.parse(localStorage.getItem(cacheKey) ?? '[]');
    if (Array.isArray(value)) return (value as Chat[]).slice(0,12).map(chat=>({...chat,turns:chat.turns.map(turn=>({...turn,id:turn.id||crypto.randomUUID()}))}));
  } catch { /* Storage is optional for the pilot. */ }
  return [];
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
  const [provider,setProvider] = useState<ReasoningProvider>('slack');
  const [experimental,setExperimental]=useState(false);
  const [lecturePlaying,setLecturePlaying]=useState<string>();
  const [lectureMetrics,setLectureMetrics]=useState<Record<string,{latency?:number;bytes?:number;ready?:number;frames?:number;frameMs?:number;lastCue?:number}>>({});
  const [cloudflare,setCloudflare] = useState<CloudflareInfo>();
  const [useCloudflareMemory,setUseCloudflareMemory] = useState(false);
  const refreshCloudflare = useCallback(() => window.minimaAskDot.CloudflareInfo?.().then(setCloudflare).catch(()=>{}), []);
  const [prompt, setPrompt] = useState('');
  const [history,setHistory]=useState<PilotHistory>({chats:[],folders:[]});
  const chats=history.chats;
  const historyQueue=useRef<Promise<void>>(Promise.resolve());
  const lastHistory=useRef(history);
  const historyLocked=useRef(false);
  const [historySaving,setHistorySaving]=useState(false);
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
  const onActivityAction=(action:ActivityAction)=>void window.minimaAskDot.ActivityAction(action).then(setActivity).catch(()=>setNotice('Minima could not change the activity setting.'));
  useEffect(()=>{
    let mounted=true;
    const poll=()=>void window.minimaAskDot.Activity?.().then(s=>{if(mounted)setActivity(s);}).catch(()=>{});
    poll();
    const timer=window.setInterval(poll,studioOpen ? 3000 : 5000);
    const visible=()=>{if(!document.hidden)poll();};
    window.addEventListener('focus',poll);document.addEventListener('visibilitychange',visible);
    return ()=>{mounted=false;window.clearInterval(timer);window.removeEventListener('focus',poll);document.removeEventListener('visibilitychange',visible);};
  },[studioOpen]);
  const [memoryRelay, setMemoryRelay] = useState<'connected' | 'needs-permission' | 'off'>('off');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<'connect' | 'send'>();
  const light=prefs.boardTheme==='paper';
  const composer = useRef<HTMLTextAreaElement>(null);
  const feedEnd = useRef<HTMLDivElement>(null);
  const [voicePrefs,setVoicePrefs]=useState<VoicePrefs>({...defaultVoicePrefs});
  const [voiceConfigured,setVoiceConfigured]=useState(false);
  const teaching=prefs.liveTeaching;
  const [instant,setInstant]=useState(false);
  const [playback,setPlayback]=useState<{id:string;view:BoardPresentation;mode:'teaching'|'fallback'}>();
  const [spoken,setSpoken]=useState<ReadonlySet<string>>(new Set());

  const currentChat=useRef<string|undefined>(undefined);
  const speechVersion=useRef(0);
  const speech=usePilotSpeech(voicePrefs);

  function applyStudio(update:Partial<StudioPrefs>) {
    const next={...prefsRef.current,...update};
    prefsRef.current=next;
    setPrefs(next);
    if(update.liveTeaching===false){stopSpeaking();setInstant(false);}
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
  async function refreshAfterRestore() {
    historyLocked.current=true;
    setChatsReady(false);
    await Promise.allSettled([historyQueue.current,prefsQueue.current]);
    try {
      const [history,settings,voice]=await Promise.all([
        window.minimaAskDot.ReadVoiceChats(),window.minimaAskDot.StudioRead(),window.minimaAskDot.VoiceReadPreferences(),
      ]);
      if(!history||!settings.prefs)throw new Error('Restored profile could not be read.');
      lastHistory.current=history;
      setHistory(history);
      prefsRef.current=settings.prefs;
      setPrefs(settings.prefs);
      setVoicePrefs(voice);
      setStudioIssue(undefined);
      newChat();closeStudio();
      setChatsReady(true);
      setNotice('Minima backup restored.');
    } catch {
      closeStudio();
      setNotice('Backup restored. Quit Minima from the tray and reopen it to load the restored profile.');
    } finally {historyLocked.current=false;}
  }

  function stopSpeaking() {
    speechVersion.current++;
    speech.stop();
    setLecturePlaying(undefined);
    void window.minimaAskDot.LectureClose?.().catch(()=>{});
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
    const narration=planBoardNarration(turn.reply, issues=>console.warn('Minima narration validation:',issues));
    const {mode,cues}=narration;
    const dynamic='dynamic' in narration?narration.dynamic:undefined;
    if (!cues.length) return;
    const parsed=progressive&&mode==='teaching'?readBoardReply(turn.reply):undefined;
    const card=parsed&&'card' in parsed?parsed.card:undefined;
    const writing=card?prepareWriting(card,cues,dynamic):undefined;
    const revealed=new Set<string>(['title']);
    const hasVisualCue=cues.some(c=>c.reveal?.includes('visual')||c.scene!==undefined);
    let scene:number|undefined;
    setPlayback({id:turn.id,mode,view:{revealed:progressive?new Set(revealed):undefined,writing}});
    try {
      await speech.play(cues.map((cue,index)=>({text:cue.say,key:String(index)})),{conversationId,responseId:turn.id},key=>{
        if(version!==speechVersion.current||key===undefined) return;
        const index=Number(key);
        const cue=cues[index];
        if(!cue) return;
        for(const target of cue.reveal ?? []) revealed.add(target);
        if(cue.scene!==undefined) {scene=cue.scene;revealed.add('visual');}
        if(writing&&!hasVisualCue&&index===cues.length-1)revealed.add('visual');
        setSpoken(current=>new Set([...current,turn.id]));
        setPlayback({id:turn.id,mode,view:{revealed:progressive ? new Set(revealed) : undefined,highlighted:new Set(cue.highlight ?? []),scene,writing}});
      },writing?({key,seconds,duration,complete})=>{
        if(version!==speechVersion.current||key===undefined)return;
        const idx=Number(key);
        const estimated=Math.max(1,(cues[idx]?.say.length??0)/14);
        writing.clock.publish(idx,complete?1:duration?seconds/duration:Math.min(.84,seconds/estimated));
      }:undefined,{exact:Boolean(writing&&dynamic)});
    } catch { /* The voice hook presents its playback error. */ }
    finally { if(version===speechVersion.current) setPlayback(undefined); }
  }

  async function playLecture(turn:Turn,conversationId:string,staticOnly=false){
    const lecture=turn.reply&&readLectureReply(turn.reply);
    if(!lecture||!turn.reply)return;
    const raw=turn.reply;
    stopSpeaking();
    const version=speechVersion.current;
    const last=lecture.cues.length-1;
    if(!staticOnly)speech.unlock();
    try{
      const open=await window.minimaAskDot.LectureOpen(turn.id,raw,prefsRef.current.boardTheme);
      if(version!==speechVersion.current)return;
      setLectureMetrics(m=>({...m,[turn.id]:{...m[turn.id],ready:open.readyMs}}));
      if(staticOnly){
        await window.minimaAskDot.LectureFrame(turn.id,{cue:last,seconds:0,progress:1,static:true});
        return;
      }
      const cues=lecture.cues.map(say=>spokenText(say)).filter(Boolean);
      if(cues.length!==lecture.cues.length){setNotice('This lecture has an invalid voice cue. Use View complete lecture.');return;}
      await window.minimaAskDot.LectureFrame(turn.id,{cue:0,seconds:0,progress:0,static:false});
      if(version!==speechVersion.current)return;
      setLecturePlaying(turn.id);
      let lastSent=-1;
      let cueSent=-1;
      await speech.play(cues.map((text,i)=>({text,key:String(i)})),{conversationId,responseId:turn.id},key=>{
        if(key!==undefined&&version===speechVersion.current)setSpoken(x=>new Set([...x,turn.id]));
      },sample=>{
        if(version!==speechVersion.current||sample.key===undefined||!sample.duration)return;
        const cue=Number(sample.key),now=performance.now();
        if(!sample.complete&&cue===cueSent&&now-lastSent<40)return;
        cueSent=cue;lastSent=now;
        void window.minimaAskDot.LectureFrame(turn.id,{cue,seconds:sample.seconds,duration:sample.duration,
          progress:sample.complete?1:Math.min(1,sample.seconds/sample.duration),static:false}).catch(()=>{});
      },{exact:true,language:'hinglish'});
      if(version!==speechVersion.current)return;
      await window.minimaAskDot.LectureFrame(turn.id,{cue:last,seconds:0,progress:1,static:true});
      const stats=await window.minimaAskDot.LectureStats(turn.id);
      if(stats)setLectureMetrics(m=>({...m,[turn.id]:{...m[turn.id],frames:stats.frames,frameMs:stats.maxFrameMs,lastCue:stats.lastCue}}));
    }catch{if(version===speechVersion.current)setNotice('The experimental lecture window could not open safely.');}
    finally{if(version===speechVersion.current)setLecturePlaying(undefined);}
  }

  const persistHistory=useCallback((next:PilotHistory)=>{
    historyQueue.current=historyQueue.current.catch(()=>{}).then(async()=>{
      await window.minimaAskDot.WriteVoiceChats(next);
      try {localStorage.removeItem(cacheKey);} catch { /* The main-process file is authoritative. */ }
    });
    return historyQueue.current;
  },[]);
  async function changeHistory(next:PilotHistory,deleted?:ReadonlySet<string>) {
    if(!chatsReady||historyLocked.current||busy)throw new Error('Wait for Minima to finish before editing History.');
    historyLocked.current=true;
    setHistorySaving(true);
    try {
      if(deleted&&currentChat.current&&deleted.has(currentChat.current))stopSpeaking();
      await persistHistory(next);
      lastHistory.current=next;
      setHistory(next);
      if(deleted&&currentChat.current&&deleted.has(currentChat.current))newChat();
      if(deleted) {
        const removed=await Promise.allSettled([...deleted].map(id=>window.minimaAskDot.VoiceClearConversation(id)));
        if(removed.some(result=>result.status==='rejected'))setNotice('Chats deleted. Some audio remained cached; clear it in Storage & data.');
      }
    } catch { throw new Error('Could not save changes to History. Try again.'); }
    finally {historyLocked.current=false;setHistorySaving(false);}
  }
  function removeConversations(ids:ReadonlySet<string>) {
    return changeHistory({...history,chats:chats.filter(row=>!ids.has(row.id))},ids);
  }
  const chat = chats.find(c => c.id === active);
  const usingCloudflare = provider === 'cloudflare';
  const live = usingCloudflare ? cloudflare?.configured === true : status === 'board-pilot' || status === 'connected';
  const limit = usingCloudflare || status === 'connected' ? ASK_DOT_MAX : PILOT_PROMPT_MAX;
  useEffect(() => {
    const bridge = window.minimaAskDot;
    if (!bridge.TakeDockDraft || !bridge.OnDockDraft) return;
    let active = true;
    let queue = Promise.resolve();
    const take = () => {
      queue = queue.then(async () => {
        if (!active) return;
        const incoming = await bridge.TakeDockDraft?.();
        if (!incoming || !active) return;
        boardTouched.current = true;
        setPrompt(current => current ? current + '\n' + incoming : incoming);
        requestAnimationFrame(() => composer.current?.focus());
      }).catch(() => {});
    };
    const off = bridge.OnDockDraft(take);
    take();
    return () => { active = false; off(); };
  }, []);
  useEffect(() => { if (studio?.page === 'connections') void refreshCloudflare(); }, [studio?.page, refreshCloudflare]);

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
      }
    }).catch(error=>{if(alive&&prefsChange.current===0)setStudioIssue(studioNeedsRestart(error)?'restart':'load');});
    void Promise.all([window.minimaAskDot.ReadVoiceChats(),prefsLoad]).then(([saved])=>{
      if(!alive)return;
      const recovery=saved?null:legacyPilotHistorySchema.safeParse(readChats());
      const next=saved??(recovery?.success?recovery.data:{chats:[],folders:[]});
      lastHistory.current=next;
      setHistory(next);
      if(!saved&&next.chats.length)void persistHistory(next).catch(()=>setNotice('Could not recover the previous local chat history.'));
      const latest=next.chats[0];
      if(latest&&prefsRef.current.resume&&!boardTouched.current){currentChat.current=latest.id;setActive(latest.id);}
      setChatsReady(true);
    }).catch(()=>{if(alive)setNotice('Could not load saved chats. Existing data has not been changed.');});
    return ()=>{alive=false;};
  },[persistHistory]);
  useEffect(() => {
    if(!chatsReady||history===lastHistory.current)return;
    lastHistory.current=history;
    void persistHistory(history).catch(()=>setNotice('Could not save this conversation locally.'));
  }, [history,chatsReady,persistHistory]);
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
    setHistory(value => {
      const current = value.chats.find(c => c.id === id) ?? { id, turns: [] };
      return {...value,chats:[transform(current),...value.chats.filter(c=>c.id!==id)]};
    });
  }
  async function send(e?: FormEvent, fixed = false) {
    e?.preventDefault();
    const text = fixed ? ASK_DOT_CHANNEL_TEST : prompt.trim();
    if (!text || busy || historyLocked.current || !chatsReady || (!live && !fixed) || (fixed && usingCloudflare)) return;
    if (!active&&chats.length>=maxHistoryChats) {setNotice('History is full. Delete some chats before starting a new one.');return;}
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
      const response = readLectureReply(previous.reply)?.summary ?? ('card' in parsed ? parsed.card.blocks.find(b => b.type === 'prose')?.text ?? parsed.card.title : parsed.text);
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
    const lectureRequested=experimental&&!usingCloudflare&&!fixed;
    const requestStarted=performance.now();
    let outcome: Turn;
    try {
      const res = usingCloudflare ? await window.minimaAskDot.CloudflareSend({
        question:text, exam:prefs.exam || undefined, useMemory:useCloudflareMemory, voice:mode,
        history:(chat?.turns ?? []).filter(t => t.reply).slice(-4).map(t => {
          const parsed = readBoardReply(t.reply ?? '');
          const answer = readLectureReply(t.reply ?? '')?.summary ?? ('card' in parsed ? parsed.card.blocks.map(b => b.type === 'prose' ? b.text : b.latex).join('\n') : parsed.text);
          return {question:t.prompt.slice(0,550),answer:answer.slice(0,850)};
        }),
      }) : await window.minimaAskDot.Send(text, context, turnIndex === 0,mode,lectureRequested);
      outcome = res.ok ? { id:turnId,prompt: text, reply: res.text } : { id:turnId,prompt: text, error: res.error };
      if (!usingCloudflare) setStatus(await window.minimaAskDot.Status().catch(() => status));
    } catch { outcome = { id:turnId,prompt: text, error: usingCloudflare ? 'Could not confirm the Cloudflare reply. No fallback was sent.' : 'Could not confirm the reply. Check the private Slack thread before trying again.' }; }
    if (usingCloudflare) void refreshCloudflare();
    updateChat(id, c => ({ ...c, turns: c.turns.map((t, i) => i === turnIndex ? outcome : t) }));
    setBusy(undefined);
    const producedLecture=outcome.reply?readLectureReply(outcome.reply):undefined;
    if(producedLecture&&outcome.reply)setLectureMetrics(m=>({...m,[turnId]:{
      latency:Math.round(performance.now()-requestStarted),bytes:new TextEncoder().encode(outcome.reply).length,
    }}));
    if (autoTeach && outcome.reply && currentChat.current===id && versionAtSend===speechVersion.current){
      if(producedLecture)void playLecture(outcome,id);
      else void say(outcome,id,true);
    }
  }

  return <main className="minima-pilot" data-theme={prefs.boardTheme} data-lesson-size={prefs.lessonSize} data-motion={prefs.motion?'on':'off'}><div className="mp-board">
    <header className="mp-bar">
      <div className="mp-tools"><button className="mp-brand" type="button" aria-label="Minima home" onClick={newChat}><MinimaMark/>Minima</button>
        <span className="mp-rule"/>
        <Tool label="Conversation history" onClick={() => setPanel(panel === 'history' ? undefined : 'history')}><History/></Tool>
        <Tool label="New conversation" onClick={newChat}><SquarePen/></Tool>
      </div>
      <div className="mp-tools">{activity?.sensorOn&&<button type="button" className="mp-chip mp-activity-indicator" onClick={()=>openStudio('activity')}>● Activity on</button>}<Tool label={light ? 'Switch to dark theme' : 'Switch to light theme'} onClick={() => applyStudio({boardTheme:light?'chalk':'paper'})}>{light ? <Moon/> : <Sun/>}</Tool>
        <Tool label="Settings" onClick={() => openStudio()}><Settings/></Tool>
        <span className="mp-rule"/><Tool label="Close Minima board" onClick={() => void window.minimaAskDot.Close()}><X/></Tool>
      </div>
    </header>
    {panel==='history'&&<AskDotHistory history={history} disabled={!chatsReady||historySaving||Boolean(busy)} close={()=>setPanel(undefined)} open={openChat} save={changeHistory} remove={removeConversations}/>}
    {studio&&<AskDotStudio initial={studio.page} initialSearch={studio.search} prefs={prefs} change={applyStudio} snapshot={activity} refresh={setActivity}
      close={closeStudio} version={studioVersion} audioBusy={speech.busy} chatCount={chats.length}
      historyBusy={!chatsReady||historySaving||Boolean(busy)} refreshAfterRestore={refreshAfterRestore} clearChats={()=>removeConversations(new Set(chats.map(row=>row.id)))} error={studioError} retrySave={studioIssue==='save'?saveStudio:undefined}
      voice={{prefs:voicePrefs,onChange:changeVoice,speech,configured:voiceConfigured}}
      reasoning={<div className="studio-connection">
        <p><strong>Reasoning provider</strong></p>
        <div role="group" aria-label="Reasoning provider">
          <button type="button" className="mp-chip" aria-pressed={!usingCloudflare} onClick={()=>setProvider('slack')} disabled={Boolean(busy)}>Dot + Slack</button>
          <button type="button" className="mp-chip" aria-pressed={usingCloudflare} onClick={()=>{setProvider('cloudflare');void refreshCloudflare();}} disabled={Boolean(busy)}>Cloudflare Workers AI</button>
        </div>
        {!usingCloudflare && <label><input type="checkbox" checked={experimental} onChange={e=>setExperimental(e.target.checked)} disabled={Boolean(busy)}/> Experimental visual lectures</label>}
        {experimental&&!usingCloudflare&&<p>Dot creates a bespoke lecture. It opens in an isolated window. Standard teaching remains unchanged when this is off.</p>}
        {usingCloudflare && <>
          <p>GPT-OSS 120B · High reasoning · Text only</p>
          <p>Cloudflare receives your question and up to four recent turns from this chat. Dot + Slack remains the default when Minima reopens.</p>
          <label><input type="checkbox" checked={useCloudflareMemory} onChange={e=>setUseCloudflareMemory(e.target.checked)} disabled={Boolean(busy)}/> Include relevant learning memories</label>
          {cloudflare?.configured === false && <p>Add Cloudflare credentials locally, then reopen Connections.</p>}
          {cloudflare?.configured && cloudflare.remainingNeurons === undefined && <p>Local allowance is unavailable. Minima won’t send if it can’t record usage.</p>}
          {cloudflare?.remainingNeurons !== undefined && <p>Estimated daily allowance left in Minima: {cloudflare.remainingNeurons.toLocaleString()} neurons · resets at 00:00 UTC</p>}
          {cloudflare?.last && <p>Last request: {(cloudflare.last.latencyMs / 1000).toFixed(2)} s · {cloudflare.last.inputTokens ?? '—'} input · {cloudflare.last.outputTokens ?? '—'} output · {cloudflare.last.reasoningTokens ?? '—'} reasoning · {cloudflare.last.estimatedNeurons !== undefined
            ? '~' + cloudflare.last.estimatedNeurons + ' neurons' : 'usage unavailable; ~' + cloudflare.last.reservedNeurons + ' neurons reserved'}</p>}
        </>}
      </div>}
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
        {chat.turns.map((t,i)=>{
          const lecture=t.reply?readLectureReply(t.reply):undefined;
          const measurement=lectureMetrics[t.id];
          return <article className="mp-turn" key={t.id}>
          <div className="mp-student">{t.prompt}</div>
          {lecture ? <section className="mp-answer" aria-label="Experimental visual lecture">
            <div className="mp-mentor"><MinimaMark/>Experimental lecture</div>
            <div className="mp-lesson"><h1>{lecture.title}</h1></div>
            <div className="mp-copy">{lecture.summary}</div>
            <div className="mp-narration-actions">
              {lecturePlaying===t.id&&<span role="status">Teaching narration</span>}
              <button type="button" className="mp-chip" disabled={speech.busy} onClick={()=>void playLecture(t,chat.id)}>{spoken.has(t.id)?'Replay lecture':'Play lecture'}</button>
              <button type="button" className="mp-chip" onClick={()=>void playLecture(t,chat.id,true)}>View complete lecture</button>
              <label>Speed <select aria-label="Lecture playback speed" value={voicePrefs.speed} onChange={e=>changeVoice({...voicePrefs,speed:Number(e.target.value)})}>
                {[...new Set([.5,.75,1,1.25,1.5,2,voicePrefs.speed])].sort((a,b)=>a-b).map(v=><option key={v} value={v}>{v}x</option>)}
              </select></label>
            </div>
            {measurement&&<p className="mp-status" data-lecture-metrics={JSON.stringify(measurement)}>{[
              measurement.latency!==undefined?(measurement.latency/1000).toFixed(2)+' s question to reply':undefined,
              measurement.bytes!==undefined?measurement.bytes.toLocaleString()+' bytes':undefined,
              measurement.ready!==undefined?measurement.ready+' ms window load':undefined,
              measurement.frames!==undefined?measurement.frames+' clock updates':undefined,
            ].filter(Boolean).join(' · ')}</p>}
          </section> : t.reply ? <>
            {playback?.id===t.id&&playback.view.writing?.dynamic?
              <TeachingPlayer view={playback.view.writing} speed={voicePrefs.speed}
                onReplay={()=>void say(t,chat.id,true)} onStatic={stopSpeaking}
                paused={speech.paused} onPause={speech.togglePause}>
                <PilotReply reply={t.reply} presentation={playback.view}/>
              </TeachingPlayer>
              :<PilotReply reply={t.reply} presentation={playback?.id===t.id ? playback.view : undefined}/>}
            <div className="mp-narration-actions">
              {playback?.id===t.id && <span role="status" className="mp-status">{playback.mode==='teaching' ? 'Teaching narration' : 'Reading board text'}</span>}
              <button type="button" className="mp-chip" disabled={speech.busy} onClick={()=>{void speech.unlock();void say(t,chat.id,teaching&&!instant);}}>
                {spoken.has(t.id) ? 'Replay' : 'Read aloud'}
              </button>
            </div>
          </> : <p className="mp-pending">{t.error ?? (busy === 'send' && i === chat.turns.length - 1 ? 'Minima is working on it…' : 'The reply was not saved. Check the private Slack thread.')}</p>}
        </article>})}
        <div ref={feedEnd}/>
      </div>}
      <form className="mp-composer" aria-label="Ask Minima" onSubmit={e => void send(e)}>
        <Tool label="Attach a PDF or image" muted onClick={() => setNotice('This board sends text only. Attachments are not sent.')}><Paperclip/></Tool>
        <textarea ref={composer} value={prompt} onChange={e => {boardTouched.current=true;setPrompt(e.target.value);}}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
            if(!prefs.enterSends&&!e.ctrlKey&&!e.metaKey)return;
            e.preventDefault();
            if (!e.repeat) e.currentTarget.form?.requestSubmit();
          }} maxLength={limit} rows={1} placeholder="Ask Minima anything..." aria-label="Question"/>
        <Tool label="Capture screen" muted onClick={() => setNotice('This board does not send screen captures.')}><Camera/></Tool>
                <Tool label="Voice typing" onClick={()=>{
          composer.current?.focus();
          void window.minimaAskDot.VoiceDictation().then(r=>{if(!r.ok)setNotice(r.error);}).catch(()=>setNotice('Use Windows+H to start Windows voice typing.'));
        }}><Mic/></Tool>
        <button className="mp-send" type="submit" title="Send" aria-label="Send" disabled={Boolean(busy) || !live || !chatsReady || !prompt.trim()}><ArrowUp/></button>
      </form>
      <div className="mp-teaching-controls">
        <button type="button" className="mp-chip" aria-pressed={teaching} onClick={()=>{
          if(!teaching) void speech.unlock();
          applyStudio({liveTeaching:!teaching});
        }}>Live teaching</button>
        {teaching && <label><input type="checkbox" checked={instant} onChange={e=>setInstant(e.target.checked)}/> Reveal answer</label>}
        {teaching && <label>Speed <select aria-label="Playback speed" value={voicePrefs.speed} onChange={e=>changeVoice({...voicePrefs,speed:Number(e.target.value)})}>
          {[...new Set([voicePlaybackSpeed.min,.75,1,1.25,1.5,voicePlaybackSpeed.max,voicePrefs.speed])].sort((a,b)=>a-b).map(v=><option key={v} value={v}>{v}×</option>)}
        </select></label>}
      </div>
      {activity?.intervention?.action==='remind'&&<section className="mp-activity-prompt" aria-label="Distraction reminder">
        <span>You’ve spent time on {activity.intervention.target}. Ready to get back to studying?</span>
        <div><button className="mp-chip" type="button" onClick={()=>onActivityAction('resume')}>Dismiss reminder</button></div>
      </section>}
      {activity?.intervention?.kind==='app'&&activity.intervention.action==='block'&&<section className="mp-activity-prompt" aria-label="App blocked">
        <strong>{activity.intervention.target} was blocked</strong>
        <div>
          <button className="mp-chip" type="button" onClick={()=>onActivityAction('resume')}>Back to study</button>
        </div>
      </section>}
      {activity?.smartYoutube&&<section className="mp-activity-prompt" aria-label="Correct YouTube classification">
        <span>YouTube: {activity.smartYoutube.classification}</span>
        <div>{(['productive','distracting'] as const).map(classification=><button className="mp-chip" type="button" key={classification}
          disabled={activity.smartYoutube?.classification===classification} onClick={()=>onActivityAction({kind:'correct',classification})}>Mark {classification}</button>)}</div>
      </section>}
      {speech.error && <p className="mp-status" role="status">{speech.error}</p>}
      {teaching && !voiceConfigured && <p className="mp-status">Voice is not configured. Visual answers still work.</p>}
      {!chat && <nav className="mp-starters" aria-label="Study starters">
        <button className="mp-chip" type="button" onClick={() => useStarter('Explain the concept of')}><BookOpen/> Explain a concept</button>
        <button className="mp-chip" type="button" onClick={() => useStarter('Solve this problem:')}><PencilLine/> Solve a problem</button>
        <button className="mp-chip" type="button" onClick={() => useStarter('Quiz me on')}><Layers/> Quiz me</button>
      </nav>}
      {usingCloudflare && <p className="mp-status">Cloudflare Workers AI · GPT-OSS 120B (High){cloudflare?.configured === false ? ' · Setup required' : ''}</p>}
      {!usingCloudflare && status === 'disconnected' && !studioOpen && <button type="button" className="mp-connect" disabled={Boolean(busy)} onClick={() => void connect()}>Connect Slack</button>}
      {!usingCloudflare && status === 'channel-test' && <button type="button" className="mp-connect" disabled={Boolean(busy)} onClick={() => void send(undefined, true)}>Send channel test</button>}
      {!usingCloudflare && status === 'setup' && <p className="mp-status">Private Slack setup required. Open Settings.</p>}
      {notice && <p className="mp-status" role="status">{notice}</p>}
      {!chat && chats[0] && <button type="button" className="mp-resume" onClick={() => chats[0] && openChat(chats[0].id)}><History/> Continue <strong>{title(chats[0])}</strong><span aria-hidden="true">→</span></button>}
    </section>
    {!chat && <div className="mp-ledge" aria-hidden="true"><div className="mp-chalk"><i/><i/><i/></div><div className="mp-eraser">minima</div></div>}
  </div></main>;
}
