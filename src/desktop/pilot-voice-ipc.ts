import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { app, ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import { defaultVoicePrefs, pilotChatsSchema, voicePrefsSchema, voiceRequestSchema } from '../core/pilot-voice';
import type { VoicePrefs, VoiceSynth } from '../core/pilot-voice';
import { studioPrefsSchema } from '../core/studio-settings';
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
  const getService=()=>service ??= createPilotVoice(app.getPath('userData'),voiceKey);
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
  ipcMain.handle('ask-dot:studio-read',e=>{
    authorize(e);
    let prefs=null;
    try {const result=studioPrefsSchema.safeParse(JSON.parse(readFileSync(studioFile(getOwner()),'utf8')));if(result.success)prefs=result.data;}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    return {prefs,version:app.getVersion()};
  });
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
      const result=pilotChatsSchema.safeParse(JSON.parse(readFileSync(chatsFile(getOwner()),'utf8')));
      return result.success ? result.data : null;
    } catch { return null; }
  });
  ipcMain.handle('ask-dot:voice-write-chats',(e,input:unknown)=>{
    authorize(e);
    const chats=pilotChatsSchema.parse(input);
    const data=JSON.stringify(chats);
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
  ipcMain.handle('ask-dot:voice-configured',e=>{authorize(e);return Boolean(voiceKey());});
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
      const msg=stop.signal.aborted ? 'Audio was cancelled.' :
        !voiceKey() ? 'Audio is not configured. Set the tts-cache-router key for this Minima profile.' :
        /credit|402|balance/.test(code) ? 'Voice credits are unavailable. The board answer is still available.' :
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
  return {readPrefs,stopAll:()=>{for(const playback of active.values()) playback.stop.abort();}};
}