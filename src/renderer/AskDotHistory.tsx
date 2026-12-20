import { Folder, FolderPlus, History, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { folderNameSchema } from '../core/pilot-voice';
import type { PilotHistory } from '../core/pilot-voice';
import './ask-dot-history.css';

export function chatTitle(chat:PilotHistory['chats'][number]) {
  const label=chat.turns[0]?.prompt.trim().split(/\s+/).slice(0,8).join(' ')||'New conversation';
  return label.length>58?label.slice(0,57)+'…':label;
}

export default function AskDotHistory({history,disabled,close,open,save,remove}:{
  history:PilotHistory;disabled:boolean;close:()=>void;open:(id:string)=>void;
  save:(next:PilotHistory)=>Promise<void>;remove:(ids:ReadonlySet<string>)=>Promise<void>;
}) {
  const [folder,setFolder]=useState('');
  const [selecting,setSelecting]=useState(false);
  const [selected,setSelected]=useState<ReadonlySet<string>>(new Set());
  const [action,setAction]=useState<'move'|'folder'|'delete'>();
  const [target,setTarget]=useState('');
  const [name,setName]=useState('');
  const [working,setWorking]=useState(false);
  const [error,setError]=useState('');
  const shown=history.chats.filter(row=>!folder||(folder==='unfiled'?!row.folderId:row.folderId===folder));
  const ids=new Set(shown.filter(row=>selected.has(row.id)).map(row=>row.id));
  const locked=working||disabled;
  const reset=()=>{setAction(undefined);setError('');setName('');};
  function pick(id:string) {
    const next=new Set(selected);
    if(next.has(id))next.delete(id);else next.add(id);
    setSelected(next);
  }
  async function apply(task:()=>Promise<void>,nextFolder?:string) {
    if(locked)return;
    setWorking(true);setError('');
    try {
      await task();
      if(nextFolder!==undefined)setFolder(nextFolder);
      setSelected(new Set());setSelecting(false);reset();
    } catch(cause) {
      setError(cause instanceof Error?cause.message:'Could not update History. Try again.');
    } finally {setWorking(false);}
  }
  function move(where:string,created?:PilotHistory['folders'][number]) {
    if(!ids.size&&!created)return;
    const next={chats:history.chats.map(row=>ids.has(row.id)?{...row,folderId:where||undefined}:row),
      folders:created?[...history.folders,created]:history.folders};
    void apply(()=>save(next),where||'unfiled');
  }
  function create() {
    const result=folderNameSchema.safeParse(name);
    if(!result.success){setError('Use a folder name from 1 to 60 characters.');return;}
    if(history.folders.some(row=>row.name.toLowerCase()===result.data.toLowerCase())){setError('That folder already exists.');return;}
    if(history.folders.length>=200){setError('Minima supports up to 200 folders.');return;}
    const id=crypto.randomUUID();
    move(id,{id,name:result.data});
  }
  return <aside className="mp-panel mp-history" aria-label="Conversation history" onKeyDown={e=>{
    if(e.key==='Escape'&&!working){e.stopPropagation();if(action)reset();else close();}
  }}>
    <div><h2>History</h2><button type="button" className="mp-icon" aria-label="Close panel" disabled={working} onClick={close}><X/></button></div>
    <div className="mp-history-toolbar">
      <label><Folder aria-hidden="true"/><select aria-label="Filter chats by folder" value={folder} disabled={Boolean(action)||working} onChange={e=>{setFolder(e.target.value);setSelected(new Set());reset();}}>
        <option value="">All chats</option><option value="unfiled">Unfiled</option>
        {history.folders.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
      <button type="button" className="mp-chip" disabled={locked||Boolean(action)} onClick={()=>{reset();setAction('folder');}}><FolderPlus/> New folder</button>
      <button type="button" className="mp-chip" disabled={locked||Boolean(action)||(!shown.length&&!selecting)} onClick={()=>{setSelecting(!selecting);setSelected(new Set());reset();}}>{selecting?'Done':'Select'}</button>
    </div>
    {selecting&&<div className="mp-history-toolbar">
      <label><input type="checkbox" aria-label="Select all shown chats" checked={shown.length>0&&ids.size===shown.length} disabled={locked||Boolean(action)||!shown.length} onChange={()=>setSelected(ids.size===shown.length?new Set():new Set(shown.map(row=>row.id)))}/> {ids.size} selected</label>
      <button type="button" className="mp-chip" disabled={!ids.size||locked||Boolean(action)} onClick={()=>{reset();setTarget('');setAction('move');}}>Move</button>
      <button type="button" className="mp-chip mp-history-danger" disabled={!ids.size||locked||Boolean(action)} onClick={()=>{reset();setAction('delete');}}>Delete selected</button>
    </div>}
    {action==='move'&&<div className="mp-history-action" role="group" aria-label="Move chats">
      <label>Move {ids.size} {ids.size===1?'chat':'chats'} to <select value={target} disabled={locked} onChange={e=>setTarget(e.target.value)}><option value="">Unfiled</option>{history.folders.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <div className="mp-history-toolbar"><button type="button" className="mp-chip" disabled={locked} onClick={()=>move(target)}>Move chats</button><button type="button" className="mp-chip" disabled={locked} onClick={()=>setAction('folder')}>Create folder</button><button type="button" className="mp-chip" disabled={working} onClick={reset}>Cancel</button></div>
    </div>}
    {action==='folder'&&<form className="mp-history-action" onSubmit={e=>{e.preventDefault();if(!locked)create();}}>
      <label>Folder name<input value={name} maxLength={60} disabled={locked} onChange={e=>setName(e.target.value)}/></label>
      <div className="mp-history-toolbar"><button className="mp-chip" type="submit" disabled={locked||!name.trim()}>{ids.size?'Create and move':'Create folder'}</button><button className="mp-chip" type="button" disabled={working} onClick={reset}>Cancel</button></div>
    </form>}
    {action==='delete'&&<div className="mp-history-action" role="group" aria-label="Confirm selected chat deletion">
      <strong>Delete {ids.size} {ids.size===1?'chat':'chats'}?</strong><small>This permanently removes the selected chats from this device. Replies in Slack stay there.</small>
      <div className="mp-history-toolbar"><button type="button" className="mp-chip mp-history-danger" disabled={locked} onClick={()=>void apply(()=>remove(ids))}>Confirm delete</button><button type="button" className="mp-chip" disabled={working} onClick={reset}>Cancel</button></div>
    </div>}
    {error&&<p role="alert">{error}</p>}
    {shown.length?shown.map(row=><div className="mp-chat-history" key={row.id}>
      {selecting&&<input type="checkbox" aria-label={'Select '+chatTitle(row)} checked={ids.has(row.id)} disabled={locked||Boolean(action)} onChange={()=>pick(row.id)}/>}
      <button type="button" className="mp-chip mp-history-row" disabled={working||Boolean(action)||(locked&&selecting)} onClick={()=>selecting?pick(row.id):open(row.id)}><History aria-hidden="true"/><span>{chatTitle(row)}{!folder&&row.folderId&&<small>{history.folders.find(f=>f.id===row.folderId)?.name}</small>}</span></button>
      {!selecting&&<button type="button" className="mp-icon" aria-label={'Delete conversation: '+chatTitle(row)} disabled={locked||Boolean(action)} onClick={()=>{setSelecting(true);setSelected(new Set([row.id]));setAction('delete');}}><Trash2/></button>}
    </div>):<p>{folder?'No chats in this view.':'No conversations yet.'}</p>}
  </aside>;
}
