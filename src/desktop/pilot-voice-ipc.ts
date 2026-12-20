import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, lstatSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { app, ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import { defaultVoicePrefs, pilotHistorySchema, savedPilotHistorySchema, voicePrefsSchema, voiceRequestSchema } from '../core/pilot-voice';
import type { VoicePrefs, VoiceSynth } from '../core/pilot-voice';
import { studioDefaults, studioPrefsSchema } from '../core/studio-settings';
import type { BackupPayload } from '../core/studio-backup';
import { spokenText } from '../core/pilot-narration';
import { createPilotVoice } from './pilot-voice';
import { openNativeDictation } from './pilot-dictation';

const identifier = z.string().uuid();
const keyName = 'TTS_CACHE_ROUTER_API_KEY';
function voiceKey() {
  const loaded = process.env[keyName]?.trim();
  if (loaded) return loaded;
  try {
    const line=readFileSync(join(app.getPath('userData'),'voice.env'),'utf8').split(/\r?\n/)
      .find(v=>v.trimStart().startsWith(keyName+'='));
    const value=line?.slice(line.indexOf('=')+1).trim();
    return value?.replace(/^(["'])(.*)\1$/,'$2') || undefined;
  } catch { return undefined; }
}

export function installPilotVoice(authorize:(e:IpcMainInvokeEvent)=>void, getOwner:()=>string, getWindow:()=>BrowserWindow|undefined) {
  let service: ReturnType<typeof createPilotVoice> | undefined;
  const configuredKey=voiceKey;
  const getService=()=>service ??= createPilotVoice(app.getPath('userData'),configuredKey);
  const active=new Map<string,{stop:AbortController; conversation:string;owner:string}>();
  const prefFile=(owner:string)=>join(app.getPath('userData'),'voice-prefs-'+createHash('sha256').update(owner).digest('hex').slice(0,24)+'.json');
  function readPrefs(owner:string):VoicePrefs {
    try {
      const parsed=voicePrefsSchema.safeParse(JSON.parse(readFileSync(prefFile(owner),'utf8')));
      if(parsed.success) return parsed.data;
    } catch { /* No saved settings yet. */ }
    return {...defaultVoicePrefs};
  }
  const chatsFile=(owner:string)=>prefFile(owner).replace('voice-prefs-','voice-chats-');
  const studioFile=(owner:string)=>prefFile(owner).replace('voice-prefs-','studio-prefs-');
  function storageInfo(owner:string) {
    let archiveBytes=0;
    try {const item=lstatSync(chatsFile(owner));if(item.isFile())archiveBytes=item.size;}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    return {archiveBytes,...getService().cacheInfo(owner)};
  }
  function readOptional<T>(path:string,parse:(input:unknown)=>T):T|null {
    try {return parse(JSON.parse(readFileSync(path,'utf8')));}
    catch(error) {if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;}
  }
  const readStudio=(owner:string)=>readOptional(studioFile(owner),input=>studioPrefsSchema.parse(input));
  const readHistory=(owner:string)=>readOptional(chatsFile(owner),input=>savedPilotHistorySchema.parse(input));
  function backupSnapshot(owner:string) {
    return {
      studio:readStudio(owner)??studioDefaults,
      voice:readOptional(prefFile(owner),input=>voicePrefsSchema.parse(input))??defaultVoicePrefs,
      history:readHistory(owner)??{chats:[],folders:[]},
    };
  }
  function restoreSnapshot(owner:string,data:BackupPayload['data']) {
    if([...active.values()].some(row=>row.owner===owner))throw new Error('Stop playback before restoring.');
    const paths=[studioFile(owner),prefFile(owner),chatsFile(owner)];
    const values=[JSON.stringify(data.studio),JSON.stringify(data.voice),JSON.stringify(data.history)];
    if(Buffer.byteLength(values[2]??'')>8*1024*1024)throw new Error('Chat history in backup is too large.');
    const files=paths.map((path,index)=>{
      let previous:Buffer|undefined;
      try {previous=readFileSync(path);} catch(error) {if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
      return {path,previous,next:values[index]??'',temp:path+'.restore-'+randomUUID()};
    });
    const written:typeof files=[];
    const undo=()=>{
      for(const item of [...written].reverse()){
        if(item.previous===undefined)rmSync(item.path,{force:true});
        else {
          writeFileSync(item.temp,item.previous,{mode:0o600,flag:'wx'});
          try {renameSync(item.temp,item.path);} finally {rmSync(item.temp,{force:true});}
        }
      }
    };
    try {
      for(const item of files)writeFileSync(item.temp,item.next,{encoding:'utf8',mode:0o600,flag:'wx'});
      for(const item of files){renameSync(item.temp,item.path);written.push(item);}
    } catch(error) {
      for(const item of files)rmSync(item.temp,{force:true});
      undo();
      throw error;
    }
    return undo;
  }
  ipcMain.handle('ask-dot:studio-read',e=>{authorize(e);return {prefs:readStudio(getOwner()),version:app.getVersion()};});
  ipcMain.handle('ask-dot:studio-save',(e,input:unknown)=>{
    authorize(e);
    const path=studioFile(getOwner()),temp=path+'.tmp';
    writeFileSync(temp,JSON.stringify(studioPrefsSchema.parse(input)),{encoding:'utf8',mode:0o600});
    renameSync(temp,path);
  });
  ipcMain.handle('ask-dot:studio-storage',e=>{authorize(e);return storageInfo(getOwner());});
  ipcMain.handle('ask-dot:studio-clear-audio',e=>{
    authorize(e);
    const owner=getOwner();
    if([...active.values()].some(row=>row.owner===owner))throw Error('Stop playback first.');
    getService().clearCache(owner);
    return storageInfo(owner);
  });
  ipcMain.handle('ask-dot:voice-read-chats',e=>{
    authorize(e);
    try {
      return readHistory(getOwner());
    } catch {
      throw new Error('Could not read saved conversations.');
    }
  });
  ipcMain.handle('ask-dot:voice-write-chats',(e,input:unknown)=>{
    authorize(e);
    const history=pilotHistorySchema.parse(input);
    const data=JSON.stringify(history);
    if (Buffer.byteLength(data)>8*1024*1024) throw new Error('Local conversation archive is full.');
    const path=chatsFile(getOwner());
    const temp=path+'.tmp';
    writeFileSync(temp,data,'utf8');
    renameSync(temp,path);
  });
  ipcMain.handle('ask-dot:voice-prefs',e=>{authorize(e);return readPrefs(getOwner());});
  ipcMain.handle('ask-dot:voice-save-prefs',(e,input:unknown)=>{
    authorize(e);
    const path=prefFile(getOwner());
    const prefs=voicePrefsSchema.parse(input);
    const temp=path+'.tmp';
    writeFileSync(temp,JSON.stringify(prefs),'utf8');
    renameSync(temp,path);
  });
  ipcMain.handle('ask-dot:voice-configured',e=>{authorize(e);return Boolean(configuredKey());});
  ipcMain.handle('ask-dot:voice-stats',e=>{authorize(e);return getService().stats(getOwner());});
  ipcMain.handle('ask-dot:voice-dictation',e=>{
    authorize(e);
    const win=getWindow();
    return win ? openNativeDictation(win) : {ok:false,error:'Open the private board first.'};
  });
  ipcMain.handle('ask-dot:voice-synthesize',async (e,input:unknown):Promise<VoiceSynth>=>{
    authorize(e);
    const req=voiceRequestSchema.parse(input);
    const owner=getOwner();
    const text=spokenText(req.text);
    if(!text) return {ok:false,error:'This part has no speakable narration.'};
    if(active.has(req.id)||active.size>=2) return {ok:false,error:'Voice is busy. Try replay when the current audio finishes.'};
    const stop=new AbortController();
    active.set(req.id,{stop,conversation:req.conversationId,owner});
    try {
      const result=await getService().synthesize(owner,{...req,text},pcm=>{
        if(!stop.signal.aborted&&!e.sender.isDestroyed()) e.sender.send('ask-dot:voice-pcm',{id:req.id,pcm});
      },stop.signal);
      return {ok:true,...result};
    } catch(error) {
      const code=error instanceof Error ? error.message.toLowerCase() : '';
// Report only known classifications. Never log provider bodies, narration or keys.
      const reason = stop.signal.aborted ? 'cancelled' : /credit|402|balance/.test(code) ? 'credits' :
        /key was rejected|unauthorized/.test(code) ? 'authorization' : /capacity|rate.limit/.test(code) ? 'rate-limit' :
        /timed out/.test(code) ? 'timeout' : /interrupted/.test(code) ? 'connection' :
        /metadata|incomplete|without a sentence|invalid audio/.test(code) ? 'incomplete-audio' : 'provider';
      if(reason!=='cancelled')console.warn('Minima narration:',reason);
      const msg=stop.signal.aborted ? 'Audio was cancelled.' :
        !configuredKey() ? 'Audio is not configured. Set the tts-cache-router key for this Minima profile.' :
        reason==='credits' ? 'Voice credits are unavailable. The board answer is still available.' :
        reason==='authorization' ? 'The voice provider rejected the configured key. The board answer is still available.' :
        reason==='rate-limit' ? 'The voice service is at capacity. The board answer is still available.' :
        reason==='timeout' ? 'The voice service timed out. The board answer is still available.' :
        reason==='connection' ? 'The connection to the voice service ended early. The board answer is still available.' :
        reason==='incomplete-audio' ? 'The voice service returned incomplete audio. The board answer is still available.' :
        'The voice service could not finish this segment. The board answer is still available.';
      return {ok:false,error:msg};
    } finally {active.delete(req.id);}
  });
  ipcMain.handle('ask-dot:voice-cancel',(e,id:unknown)=>{
    authorize(e);
    const playback=active.get(identifier.parse(id));
    if(playback?.owner===getOwner()) playback.stop.abort();
  });
  ipcMain.handle('ask-dot:voice-clear-chat',(e,id:unknown)=>{
    authorize(e);
    const chat=identifier.parse(id);
    const owner=getOwner();
    for(const playback of active.values()) if(playback.owner===owner&&playback.conversation===chat) playback.stop.abort();
    getService().clearConversation(owner,chat);
  });
  return {readPrefs,readStudio,backupSnapshot,restoreSnapshot,stopAll:()=>{for(const playback of active.values()) playback.stop.abort();}};
}