import type { VoiceChunk } from '../core/pilot-voice';
import { contextBridge, ipcRenderer } from 'electron';
import type { AskDotBridge } from '../core/ask-dot';

const bridge: AskDotBridge = {
  Status: () => ipcRenderer.invoke('ask-dot:status'),
  Connect: () => ipcRenderer.invoke('ask-dot:connect'),
  Disconnect: () => ipcRenderer.invoke('ask-dot:disconnect'),
  Send: (text, previous, firstTurn, voiceMode, shareActivity) => ipcRenderer.invoke('ask-dot:send', text, previous, firstTurn, voiceMode, shareActivity),
  Activity: () => ipcRenderer.invoke('ask-dot:activity'),
  ActivitySave: settings => ipcRenderer.invoke('ask-dot:activity-save', settings),
  ActivityAction: action => ipcRenderer.invoke('ask-dot:activity-action', action),
  ActivityPair: extensionIds => ipcRenderer.invoke('ask-dot:activity-pair', extensionIds),
  ActivityCopyPairing: () => ipcRenderer.invoke('ask-dot:activity-copy-pairing'),
  MemoryFolders: () => ipcRenderer.invoke('ask-dot:memory-folders'),
  MemorySearch: input => ipcRenderer.invoke('ask-dot:memory-search', input),
  MemoryEdit: input => ipcRenderer.invoke('ask-dot:memory-edit', input),
  MemoryDelete: input => ipcRenderer.invoke('ask-dot:memory-delete', input),
  MemoryClear: input => ipcRenderer.invoke('ask-dot:memory-clear', input),
  MemoryRelayStatus: () => ipcRenderer.invoke('ask-dot:memory-relay-status'),
  ReadVoiceChats: () => ipcRenderer.invoke('ask-dot:voice-read-chats'),
  WriteVoiceChats: chats => ipcRenderer.invoke('ask-dot:voice-write-chats',chats),
  VoiceReadPreferences: () => ipcRenderer.invoke('ask-dot:voice-prefs'),
  VoiceWritePreferences: prefs => ipcRenderer.invoke('ask-dot:voice-save-prefs', prefs),
  VoiceConfigured: () => ipcRenderer.invoke('ask-dot:voice-configured'),
  VoiceSynthesize: req => ipcRenderer.invoke('ask-dot:voice-synthesize', req),
  VoiceCancel: id => ipcRenderer.invoke('ask-dot:voice-cancel', id),
  OnVoiceChunk: fn => {
    const cb = (_: unknown, data: VoiceChunk) => fn(data);
    ipcRenderer.on('ask-dot:voice-pcm',cb);
    return () => ipcRenderer.removeListener('ask-dot:voice-pcm',cb);
  },
  VoiceStats: () => ipcRenderer.invoke('ask-dot:voice-stats'),
  VoiceClearConversation: id => ipcRenderer.invoke('ask-dot:voice-clear-chat',id),
  VoiceDictation: () => ipcRenderer.invoke('ask-dot:voice-dictation'),
  StudioRead: () => ipcRenderer.invoke('ask-dot:studio-read'),
  StudioSave: prefs => ipcRenderer.invoke('ask-dot:studio-save',prefs),
  StudioStorage: () => ipcRenderer.invoke('ask-dot:studio-storage'),
  StudioClearAudio: () => ipcRenderer.invoke('ask-dot:studio-clear-audio'),
  StudioRestore: request => ipcRenderer.invoke('ask-dot:studio-restore',request),
  StudioExport: request => ipcRenderer.invoke('ask-dot:studio-export',request),
  Close: () => ipcRenderer.invoke('ask-dot:close'),
};
if (new URLSearchParams(location.search).get('view') === 'ask-dot') contextBridge.exposeInMainWorld('minimaAskDot', Object.freeze(bridge));