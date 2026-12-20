import { Activity, AudioLines, BadgeCheck, Brain, ChevronRight, CircleHelp, Clock, Download, EyeOff, FileText, Link2, LockKeyhole, Monitor, ScanLine, Shield, Trash2, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { RestoreResult } from '../core/studio-backup';
import { activityListConflict } from '../core/pilot-activity';
import type { ActivitySnapshot } from '../core/pilot-activity-bridge';
import type { StudioStorage as MeasuredStorage } from '../core/studio-settings';
import WebsiteBrowserPicker from './WebsiteBrowserPicker';
import { MinimaMark } from './AskDotReply';
import { ActivityRestartNotice, supportsActivitySettings } from './AskDotActivity';
import './studio-system.css';

type Refresh = (value:ActivitySnapshot)=>void;
const notices=import.meta.glob('./assets/studio-settings/*.txt',{eager:true,query:'?raw',import:'default'}) as Record<string,string>;

function Section({title,children}:{title:string;children:ReactNode}) {
  return <section className="studio-system-section"><h2>{title}</h2>{children}</section>;
}
function Row({icon:Icon,title,detail,children}:{icon:LucideIcon;title:string;detail:string;children?:ReactNode}) {
  return <div className="studio-system-row"><Icon aria-hidden="true"/><div><strong>{title}</strong><p>{detail}</p></div>{children}</div>;
}
function Next({label,action}:{label:string;action?:()=>void}) {
  return action ? <button type="button" className="studio-system-next" aria-label={label} onClick={action}><ChevronRight aria-hidden="true"/></button> : null;
}
function Confirm({id,title,copy,label,busy,error,cancel,confirm}:{id:string;title:string;copy:string;label:string;busy:boolean;error?:string;cancel:()=>void;confirm:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const node=ref.current;
    if (node&&!node.open) node.showModal();
    return ()=>{if(node?.open)node.close();};
  },[]);
  return <dialog ref={ref} className="studio-confirm mp-memory-confirm" aria-labelledby={id} onCancel={e=>{e.preventDefault();if(!busy)cancel();}}>
    <h3 id={id}>{title}</h3><p>{copy}</p>{error&&<p role="alert">{error}</p>}
    <div className="studio-controls"><button type="button" className="mp-chip" autoFocus disabled={busy} onClick={cancel}>Cancel</button>
      <button type="button" className="mp-chip studio-danger" disabled={busy} onClick={confirm}>{label}</button></div>
  </dialog>;
}

const permissionRows=[
  ['applications',Monitor,'App activity permission','Observe the active app and time spent, not window titles, screenshots or keystrokes.'],
] as const;

export function StudioPrivacy({snapshot,refresh}:{snapshot?:ActivitySnapshot;refresh:Refresh}) {
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [confirm,setConfirm]=useState<'clear'|'revoke'>();
  const [excluded,setExcluded]=useState<{apps:string;sites:string}>();
  const [listError,setListError]=useState('');
  const [permissionLockedHint,setPermissionLockedHint]=useState<'applications'|'browser'>();
  const [revokeLockedHint,setRevokeLockedHint]=useState(false);
  const listNotice=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{if(listError)listNotice.current?.scrollIntoView({block:'nearest'});},[listError]);
  const settings=snapshot?.settings;
  async function run(action:()=>Promise<ActivitySnapshot>,success:string,report=setError) {
    if(busy)return false;
    setBusy(true);setMessage('');report('');
    try {refresh(await action());setMessage(success);setConfirm(undefined);return true;}
    catch(error){
      const conflict=error instanceof Error?error.message.match(/(?:Turn off Strict block first\. Then remove|Remove) .+ from (?:Never track|Manage distractions) before adding it to (?:Manage distractions|Never track)\.$/u)?.[0]:undefined;
      const locked=error instanceof Error&&error.message.endsWith('Turn off Strict block first.');
      report(conflict??(locked?'Turn off Strict block first.':'Could not save the change. Check the entries and try again.'));return false;
    }
    finally {setBusy(false);}
  }
  const save=(next:NonNullable<typeof settings>,success:string,report=setError)=>run(()=>window.minimaAskDot.ActivitySave(next),success,report);
  if(settings&&!supportsActivitySettings(settings))return <ActivityRestartNotice/>;
  const parse=(value:string)=>[...new Set(value.split(/[,\n]/).map(item=>item.trim().toLowerCase()).filter(Boolean))];
  return <>
    <Section title="Activity access">
      {permissionRows.map(([key,icon,label,detail])=><Row key={key} icon={icon} title={label} detail={detail}>
        {settings&&<div className="studio-switch-side">
          {settings.strictBlock&&permissionLockedHint===key&&<span className="studio-switch-hint" role="alert">Turn off Strict block first.</span>}
          <label className="studio-switch"><input type="checkbox" role="switch" aria-label={label} checked={settings.permissions[key]} disabled={busy} onChange={event=>{
            const checked=event.currentTarget.checked;
            if(!checked&&settings.strictBlock){setError('');setMessage('');setPermissionLockedHint(key);return;}
            setPermissionLockedHint(undefined);
            const permissions={...settings.permissions,[key]:checked};
            void save({...settings,permissions,enabled:settings.enabled&&(permissions.applications||permissions.browser)},checked?'Permission granted.':'Permission revoked.');
          }}/><span aria-hidden="true"/></label>
        </div>}
      </Row>)}
      <WebsiteBrowserPicker snapshot={snapshot} refresh={refresh} busy={busy}
        disable={()=>settings?save({...settings,permissions:{...settings.permissions,browser:false}},'Website activity paused. Browser choices kept.'):Promise.resolve(false)}
        resume={()=>settings?save({...settings,permissions:{...settings.permissions,browser:true}},'Website activity turned on.'):Promise.resolve(false)}/>
      <WebsiteBrowserPicker snapshot={snapshot} refresh={refresh} busy={busy} privateMode
        disable={()=>settings?save({...settings,permissions:{...settings.permissions,privateWeb:false}},'Private-window activity paused.'):Promise.resolve(false)}
        resume={()=>settings?save({...settings,permissions:{...settings.permissions,privateWeb:true}},'Private-window activity resumed.'):Promise.resolve(false)}/>
    </Section>
    <Section title="Data controls">
      <Row icon={EyeOff} title="Never track list" detail="Excluded apps and sites will not be tracked, reminded about or blocked. Existing records are not deleted.">
        {!excluded&&<button type="button" className="mp-chip" disabled={!settings||busy} onClick={()=>{setListError('');setError('');if(settings)setExcluded({apps:settings.excludeApps.join('\n'),sites:settings.excludeSites.join('\n')});}}>Edit never track list</button>}
      </Row>
      {excluded&&settings&&<form className="studio-system-form" aria-label="Edit Never track list" onSubmit={event=>{
        event.preventDefault();
        const next={...settings,excludeApps:parse(excluded.apps),excludeSites:parse(excluded.sites)};
        const conflict=activityListConflict(settings,next);
        if(conflict){setMessage('');setListError(conflict);return;}
        if(next.excludeApps.length>200||next.excludeSites.length>200){setMessage('');setListError('Use up to 200 apps and 200 websites in Never track.');return;}
        if([...next.excludeApps,...next.excludeSites].some(value=>value.length>250)){setMessage('');setListError('Keep each app or website entry to 250 characters or fewer.');return;}
        void save(next,'Never track list saved.',setListError).then(ok=>{if(ok)setExcluded(undefined);});
      }}>
        <label>Apps<textarea aria-label="Never track apps" maxLength={10000} rows={3} placeholder="example.exe" value={excluded.apps} onChange={e=>{setListError('');setExcluded({...excluded,apps:e.currentTarget.value});}}/></label>
        <label>Websites<textarea aria-label="Never track websites" maxLength={10000} rows={3} placeholder="example.org" value={excluded.sites} onChange={e=>{setListError('');setExcluded({...excluded,sites:e.currentTarget.value});}}/></label>
        <p>Enter one app or website per line.</p>
        {listError&&<p ref={listNotice} className="studio-system-inline-error" role="alert">{listError}</p>}
        <div className="studio-controls"><button type="button" className="mp-chip" onClick={()=>{setExcluded(undefined);setListError('');}}>Cancel</button><button type="submit" className="mp-chip studio-primary" disabled={busy}>Save never track list</button></div>
      </form>}
      <Row icon={Clock} title="Activity retention" detail="Activity history is stored on this device and automatically expires."><span className="studio-system-pill">60 days</span></Row>
      <Row icon={Trash2} title="Clear activity history" detail="Removes recorded activity without deleting your lists or learning memories."><button type="button" className="mp-chip studio-danger" disabled={!settings||busy} onClick={()=>{setError('');setConfirm('clear');}}>Clear history</button></Row>
      <Row icon={LockKeyhole} title="Revoke all activity access" detail="Turns off monitoring, reminders, blocking, both permissions and future Daily Reports. Keeps your lists and history.">
        <div className="studio-switch-side">
          {settings?.strictBlock&&revokeLockedHint&&<span className="studio-switch-hint" role="alert">Turn off Strict block first.</span>}
          <button type="button" className="mp-chip studio-danger" disabled={!settings||busy} onClick={()=>{
            setError('');setMessage('');
            if(settings?.strictBlock){setRevokeLockedHint(true);return;}
            setRevokeLockedHint(false);setConfirm('revoke');
          }}>Revoke all activity access</button>
        </div>
      </Row>
    </Section>
    {message&&<p className="studio-system-feedback" role="status">{message}</p>}{!confirm&&error&&<p role="alert">{error}</p>}
    {confirm&&<Confirm id="studio-activity-confirmation" title={confirm==='clear'?'Clear local activity history?':'Revoke all activity access?'}
      copy={confirm==='clear'?'Removes recorded activity from this profile.':'Reactivation requires your explicit permission. Lists, history, saved Daily Reports and Slack are unchanged.'}
      label={confirm==='clear'?'Confirm clear history':'Confirm revoke'} busy={busy} error={error} cancel={()=>{setConfirm(undefined);setError('');}}
      confirm={()=>void run(()=>window.minimaAskDot.ActivityAction(confirm),confirm==='clear'?'Local activity history cleared.':'All activity access revoked.')}/>}
  </>;
}

function SlackMark() {
  return <svg viewBox="0 0 40 40" aria-hidden="true">{['#36c5f0','#2eb67d','#ecb22e','#e01e5a'].map((color,i)=><g key={color} transform={'rotate('+i*90+' 20 20)'} fill={color} stroke="none"><rect x="1" y="11" width="18" height="8" rx="4"/><path d="M19 9h-4a4 4 0 1 1 4-4Z"/></g>)}</svg>;
}
export function StudioConnections({connections,reasoning}:{connections:ReactNode;reasoning:ReactNode}) {
  return <>
    <Section title="Reasoning provider">{reasoning}</Section>
    <Section title="Learning companion"><div className="studio-system-service"><span className="studio-system-service-mark"><SlackMark/></span><div><h3>Slack</h3>{connections}</div></div></Section>
    <Section title="Coaching platforms"><Row icon={Link2} title="Vibrant Academy" detail="Not available in this settings release."><span className="studio-system-pill">Not connected</span></Row></Section>
  </>;
}

function bytes(value:number) {
  return value<1024?value.toLocaleString()+' B':value<1048576?(value/1024).toFixed(1)+' KB':(value/1048576).toFixed(1)+' MB';
}
export function StudioStorage({audioBusy,chatCount,historyBusy,clearChats,refreshAfterRestore,openMemory,openActivity}:{audioBusy:boolean;chatCount:number;historyBusy:boolean;clearChats:()=>Promise<void>;refreshAfterRestore:()=>Promise<void>;openMemory?:()=>void;openActivity?:()=>void}) {
  const [store,setStore]=useState<MeasuredStorage>();
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [confirm,setConfirm]=useState<'audio'|'chats'|'memories'|'backup'|'restore'>();
  const [password,setPassword]=useState('');
  const [repeat,setRepeat]=useState('');
  const backupDialog=useRef<HTMLDialogElement>(null);
  const backupOpen=confirm==='backup';
  const restoreOpen=confirm==='restore';
  const restoreDialog=useRef<HTMLDialogElement>(null);
  const [preview,setPreview]=useState<Extract<RestoreResult,{status:'preview'}>>();
  useEffect(()=>{
    const node=restoreDialog.current;
    if(restoreOpen&&node&&!node.open)node.showModal();
  },[restoreOpen]);
  useEffect(()=>{
    const node=backupDialog.current;
    if(backupOpen&&node&&!node.open)node.showModal();
  },[backupOpen]);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    void window.minimaAskDot.StudioStorage().then(value=>{if(active)setStore(value);}).catch(()=>{if(active)setError("Could not measure the private board's local storage.");});
    return ()=>{active=false;};
  },[]);
  function closeExport() {setConfirm(undefined);setPassword('');setRepeat('');setError('');}
  async function saveExport(kind:'memories'|'backup') {
    if(busy||historyBusy)return;
    if(kind==='backup'&&(password.trim().length<12||password!==repeat)){
      setError('Enter a matching passphrase of at least 12 characters.');return;
    }
    setBusy(true);setError('');setMessage('');
    try {
      const result=await window.minimaAskDot.StudioExport(kind==='backup'?{kind,passphrase:password}:{kind});
      closeExport();
      if(result.saved)setMessage(kind==='backup'?'Encrypted backup saved.':'Memory export saved.');
    } catch {
      setError('Could not save this export. Try a new file name in another folder.');
    } finally {setBusy(false);}
  }
  function closeRestore() {
    if(preview)void window.minimaAskDot.StudioRestore({action:'cancel',id:preview.id}).catch(()=>{});
    setPreview(undefined);
    closeExport();
  }
  async function restoreBackup() {
    if(busy||historyBusy||audioBusy)return;
    if(!preview&&password.trim().length<12){setError('Enter the passphrase used to create this backup.');return;}
    setBusy(true);setError('');setMessage('');
    try {
      const result=await window.minimaAskDot.StudioRestore(preview?{action:'apply',id:preview.id}:{action:'preview',passphrase:password});
      if(result.status==='preview'){setPreview(result);setPassword('');}
      else if(result.status==='restored'){
        closeRestore();
        await refreshAfterRestore();
      }
    } catch(cause) {
      const safe=['Incorrect passphrase or damaged backup.','This file is not a supported encrypted Minima backup.',
        'The backup contains unsupported Minima data.','Restore preview expired. Open the backup again.',
        'Restore could not be completed. Your previous data was retained.',
        'Restore stopped and rollback could not finish. Keep your backup file.',
        'Finish your reply or connection before restoring.'];
      const errorText=cause instanceof Error?cause.message:'';
      setError(safe.find(message=>errorText.endsWith(message))??'Could not open or restore this backup. Check the file and try again.');
      if(preview)setPreview(undefined);
    } finally {setBusy(false);}
  }
  async function clearHistory() {
    if(busy||historyBusy||!chatCount)return;
    setBusy(true);setError('');setMessage('');
    try {
      await clearChats();
      setConfirm(undefined);setMessage('Local chats cleared.');
      void window.minimaAskDot.StudioStorage().then(setStore).catch(()=>{});
    } catch {setError('Could not clear saved chats. Try again.');}
    finally {setBusy(false);}
  }
  async function clear() {
    if(busy||audioBusy)return;
    setBusy(true);setError('');setMessage('');
    try {setStore(await window.minimaAskDot.StudioClearAudio());setMessage('Local voice cache cleared.');setConfirm(undefined);}
    catch {setError('Could not clear cached voice audio. Stop playback and try again.');}
    finally {setBusy(false);}
  }
  return <>
    <Section title="Manage storage">
      <Row icon={FileText} title="Managed documents" detail="This private board does not manage copies of documents."><span className="studio-system-pill">Not stored here</span></Row>
      <Row icon={AudioLines} title="Voice cache" detail={store?bytes(store.audioBytes)+' · Local audio for repeat listening.':'Local audio for repeat listening.'}>
        <button type="button" className="mp-chip" disabled={!store?.audioFiles||audioBusy||busy} onClick={()=>{setError('');setConfirm('audio');}}>Clear voice cache</button>
      </Row>
      <Row icon={ScanLine} title="Screen captures" detail="The private board does not retain copies of captures."><span className="studio-system-pill">Not stored here</span></Row>
    </Section>
    <Section title="Personal data">
      <Row icon={Trash2} title="Clear all chats" detail="Permanently delete every chat saved on this device, including chats in folders.">
        <button type="button" className="mp-chip studio-danger" disabled={!chatCount||historyBusy||busy} onClick={()=>{setError('');setMessage('');setConfirm('chats');}}>Clear all chats</button>
      </Row>
      <Row icon={Download} title="Export memories" detail="Save a readable JSON file of your learning memories and concept links only.">
        <button type="button" className="mp-chip" disabled={busy||historyBusy} onClick={()=>{setError('');setMessage('');setConfirm('memories');}}>Export memories</button>
      </Row>
      <Row icon={Download} title="Full backup" detail="Save your chats, folders, memories and settings in one encrypted file.">
        <button type="button" className="mp-chip" disabled={busy||historyBusy} onClick={()=>{setError('');setMessage('');setConfirm('backup');}}>Full backup</button>
      </Row>
      <Row icon={Download} title="Restore backup" detail="Open an encrypted Minima backup and review what it will replace.">
        <button type="button" className="mp-chip" disabled={busy||historyBusy||audioBusy} onClick={()=>{setError('');setMessage('');setConfirm('restore');}}>Restore backup</button>
      </Row>
      <Row icon={Brain} title="Manage memories" detail="Review or remove saved learning information."><Next label="Manage memories" action={openMemory}/></Row>
      <Row icon={Activity} title="Manage activity history" detail="View activity history, retention and exclusions."><Next label="Manage activity history" action={openActivity}/></Row>
    </Section>
    {message&&<p className="studio-system-feedback" role="status">{message}</p>}{!confirm&&error&&<p role="alert">{error}</p>}
    {confirm==='audio'&&<Confirm id="studio-clear-title" title={'Clear '+(store?.audioFiles??0)+' cached audio files?'} copy="This removes local copies, not your board answers. A replay may need synthesis again." label="Confirm clear audio" busy={busy||audioBusy} error={error} cancel={()=>{setConfirm(undefined);setError('');}} confirm={()=>void clear()}/>}
    {confirm==='chats'&&<Confirm id="studio-clear-chats-title" title={'Delete all '+chatCount+' local '+(chatCount===1?'chat':'chats')+'?'} copy="This cannot be undone. Folders, memories, preferences and messages in Slack stay as they are." label="Confirm clear all chats" busy={busy||historyBusy} error={error} cancel={()=>{setConfirm(undefined);setError('');}} confirm={()=>void clearHistory()}/>}
    {confirm==='memories'&&<Confirm id="studio-export-memories-title" title="Export learning memories?" copy="The file includes your saved learning observations and is not encrypted. Keep it somewhere private." label="Save memory export" busy={busy||historyBusy} error={error} cancel={closeExport} confirm={()=>void saveExport('memories')}/>}
    {restoreOpen&&<dialog ref={restoreDialog} className="studio-confirm mp-memory-confirm" aria-labelledby="studio-restore-title" onCancel={e=>{e.preventDefault();e.stopPropagation();if(!busy)closeRestore();}}>
      <form onSubmit={e=>{e.preventDefault();void restoreBackup();}}>
        <h3 id="studio-restore-title">{preview?'Replace local Minima data?':'Restore encrypted backup'}</h3>
        {preview?<><p>Backup from {new Date(preview.exportedAt).toLocaleString()}: Chats: {preview.chats}. Folders: {preview.folders}. Memories: {preview.memories}. Also includes settings.</p>
          <p>This replaces the current profile's chats, folders, memories and preferences. It does not merge them. Save a backup of your current data first if you want to keep it.</p>
          <p>Slack, credentials and activity history are unchanged. If activity settings are restored, tracking is turned off until you re-enable it.</p></>
          :<><p>Enter the passphrase, then choose your .minima file. Nothing changes until you confirm.</p>
            <label className="studio-export-password">Backup passphrase<input type="password" autoComplete="off" minLength={12} maxLength={256} required value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/></label></>}
        {error&&<p role="alert">{error}</p>}
        <div className="studio-controls"><button type="button" className="mp-chip" disabled={busy} onClick={closeRestore}>Cancel</button><button type="submit" className={'mp-chip'+(preview?' studio-danger':'')} disabled={busy||historyBusy||audioBusy}>{preview?'Replace local data':'Choose backup'}</button></div>
      </form>
    </dialog>}
    {backupOpen&&<dialog ref={backupDialog} className="studio-confirm mp-memory-confirm" aria-labelledby="studio-full-backup-title" onCancel={e=>{e.preventDefault();if(!busy)closeExport();}}>
      <form onSubmit={e=>{e.preventDefault();void saveExport('backup');}}>
        <h3 id="studio-full-backup-title">Save encrypted backup</h3>
        <p>Includes saved chats, folders, learning memories and settings. Excludes credentials, activity history and cached audio.</p>
        <p>Keep the passphrase somewhere safe. You will need it to restore this backup.</p>
        <label className="studio-export-password">Backup passphrase<input type="password" autoComplete="new-password" minLength={12} maxLength={256} required value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/></label>
        <label className="studio-export-password">Repeat passphrase<input type="password" autoComplete="new-password" minLength={12} maxLength={256} required value={repeat} disabled={busy} onChange={e=>setRepeat(e.target.value)}/></label>
        {error&&<p role="alert">{error}</p>}
        <div className="studio-controls"><button type="button" className="mp-chip" disabled={busy} onClick={closeExport}>Cancel</button><button type="submit" className="mp-chip" disabled={busy||historyBusy}>Save backup</button></div>
      </form>
    </dialog>}
  </>;
}

export function StudioAbout({version}:{version?:string}) {
  const dataDialog=useRef<HTMLDialogElement>(null);
  const dataTrigger=useRef<HTMLButtonElement>(null);
  const credits=useRef<HTMLDialogElement>(null);
  const creditsTrigger=useRef<HTMLButtonElement>(null);
  return <>
    <section className="studio-system-about" aria-label="Minima private board"><div className="studio-system-landscape" aria-hidden="true"/><div><div className="studio-brand"><MinimaMark/><span>Minima</span></div><p>Private board · Studio Settings</p></div></section>
    <Section title="About Minima">
      <Row icon={BadgeCheck} title="Installed version" detail="The version reported by this Minima installation."><strong>{version||'Unavailable'}</strong></Row>
      <Row icon={CircleHelp} title="Keyboard help" detail="Ctrl+K finds settings. Escape dismisses the active layer and then returns to your lesson."><kbd>Ctrl K</kbd></Row>
    </Section>
    <Section title="Privacy & credits">
      <button type="button" ref={dataTrigger} className="studio-system-row studio-system-detail-link" aria-label="Your data" aria-haspopup="dialog" onClick={()=>dataDialog.current?.showModal()}>
        <Shield aria-hidden="true"/><span><strong>Your data</strong><small>What Minima stores, shares, and needs permission to use.</small></span><ChevronRight aria-hidden="true"/>
      </button>
      <button type="button" ref={creditsTrigger} className="studio-system-row studio-system-detail-link" aria-label="Licences and credits" aria-haspopup="dialog" onClick={()=>credits.current?.showModal()}>
        <FileText aria-hidden="true"/><span><strong>Licences and credits</strong><small>Fonts, icons and original artwork.</small></span><ChevronRight aria-hidden="true"/>
      </button>
    </Section>
    <dialog ref={credits} className="studio-system-licences" aria-labelledby="studio-licences-title" onCancel={e=>{e.preventDefault();e.stopPropagation();credits.current?.close();}} onClose={()=>creditsTrigger.current?.focus()}>
      <div className="studio-system-licences-top"><h2 id="studio-licences-title">Licences and credits</h2><button type="button" aria-label="Close licences and credits" className="mp-icon" autoFocus onClick={()=>credits.current?.close()}><X aria-hidden="true"/></button></div>
      <p>Original profile scenes, exam icons and Minima board artwork. Typefaces by the Inter, Lora, Manrope and Caveat projects. Selected icons from Lucide.</p>
      <pre tabIndex={0} aria-label="Full licence texts">{Object.entries(notices).map(([file,notice])=>{
        const name=file.split('/').at(-1)?.replace(/-(OFL|LICENSE)\.txt$/i,'')??'Licence';
        return name.charAt(0).toUpperCase()+name.slice(1)+'\n\n'+notice.trim();
      }).join('\n\n'+'─'.repeat(32)+'\n\n')}</pre>
    </dialog>
    <dialog ref={dataDialog} className="studio-system-licences studio-system-data" aria-labelledby="studio-data-title"
      onCancel={e=>{e.preventDefault();e.stopPropagation();dataDialog.current?.close();}} onClose={()=>dataTrigger.current?.focus()}>
      <div className="studio-system-licences-top"><h2 id="studio-data-title">Your data</h2><button type="button" aria-label="Close data summary" className="mp-icon" autoFocus onClick={()=>dataDialog.current?.close()}><X aria-hidden="true"/></button></div>
      <p>Minima stores your study data on this device. Connected features send the information they need to work, as explained below.</p>
      <section><h3>Stored on this device</h3><p>Your profile and preferences, saved conversations, learning memories, cached narration, and any activity history you choose to record. Activity history is kept locally for up to 60 days and can be cleared at any time. Manage conversations in History, memories in Memory, and cached audio in Storage &amp; data.</p></section>
      <section><h3>Tutoring and learning memory</h3><p>To ask Dot from the board, connect Slack in <strong>Connections</strong>. Minima sends your question and, when relevant, a short excerpt of the previous exchange to the configured private Slack conversation. With memory enabled through that connection, Minima can share a compact learning profile or selected memories relevant to the question, not the whole knowledge graph. This text relay does not send files, screenshots, or raw audio. Clearing local data does not delete messages already sent to Slack. If you select Cloudflare instead, your question and up to four recent turns go to Cloudflare. Sharing selected learning memories with Cloudflare is optional and off by default.</p></section>
      <section><h3>Narration and dictation</h3><p>To hear a voice preview, use Read aloud, or hear Live teaching, configure the voice service. If audio is not cached locally, Minima sends the narration text and voice settings to the configured speech service. Device voice typing is handled by Windows and starts only when you request it. Review the transcript before sending it as a prompt.</p></section>
      <section><h3>Focus and activity tracking</h3><p>Monitoring is off by default. If enabled and permitted, Minima records active app names or site domains, time spent and activity classifications. Website tracking requires the Minima browser extension. Private windows are excluded unless you allow Minima Focus Link in Incognito or InPrivate in the browser. When enabled, private visits count in local Activity and can contribute to Daily Report totals if you opt in. YouTube Smart monitoring checks the title and channel locally without including them in activity history. Minima does not record window titles, keystrokes, clipboard contents or screenshots.</p></section>
      <section><h3>Reminders, blocking, and Daily Reports</h3><p>Reminders and blocking only act on your distraction list. Never track exclusions take priority. Raw app and browsing history stays on this device. If you enable Daily Reports, Minima shares the previous day’s activity totals and learning memory updates with your Dot through the private Slack connection. Nothing is sent to parents or other people.</p></section>
    </dialog>
  </>;
}
