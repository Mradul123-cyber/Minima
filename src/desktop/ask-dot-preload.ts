import type { VoiceChunk } from '../core/pilot-voice';
import { contextBridge, ipcRenderer } from 'electron';
import type { AskDotBridge } from '../core/ask-dot';
import type { CompanionState, DesktopCompanionBridge } from '../core/desktop-companion';

const bridge: AskDotBridge = {
  TakeDockDraft: () => ipcRenderer.invoke('ask-dot:take-dock-draft'),
  OnDockDraft: fn => {
    const listener = () => fn();
    ipcRenderer.on('ask-dot:dock-draft',listener);
    return () => ipcRenderer.removeListener('ask-dot:dock-draft',listener);
  },
  Status: () => ipcRenderer.invoke('ask-dot:status'),
  Connect: () => ipcRenderer.invoke('ask-dot:connect'),
  Disconnect: () => ipcRenderer.invoke('ask-dot:disconnect'),
  Send: (text, previous, firstTurn, voiceMode, lecture) => ipcRenderer.invoke('ask-dot:send', text, previous, firstTurn, voiceMode,lecture),
  LectureOpen: (id,raw,theme)=>ipcRenderer.invoke('ask-dot:lecture-open',id,raw,theme),
  LectureFrame: (id,frame)=>ipcRenderer.invoke('ask-dot:lecture-frame',id,frame),
  LectureClose: ()=>ipcRenderer.invoke('ask-dot:lecture-close'),
  LectureStats: id=>ipcRenderer.invoke('ask-dot:lecture-stats',id),
  CloudflareInfo: () => ipcRenderer.invoke('reasoning:cloudflare-info'),
  CloudflareSend: turn => ipcRenderer.invoke('reasoning:cloudflare-send',turn),
  DailyReportRead: date=>ipcRenderer.invoke('ask-dot:daily-report-read',date),
  DailyReportSetEnabled: enabled=>ipcRenderer.invoke('ask-dot:daily-report-set-enabled',enabled),
  DailyReportSetHour: hour=>ipcRenderer.invoke('ask-dot:daily-report-set-hour',hour),
  Activity: () => ipcRenderer.invoke('ask-dot:activity'),
  ActivityRuleIcons: () => ipcRenderer.invoke('ask-dot:activity-rule-icons'),
  ActivityApps: () => ipcRenderer.invoke('ask-dot:activity-apps'),
  ActivityBrowseApps: () => ipcRenderer.invoke('ask-dot:activity-browse-apps'),
  ActivitySave: settings => ipcRenderer.invoke('ask-dot:activity-save', settings),
  ActivityAction: action => ipcRenderer.invoke('ask-dot:activity-action', action),
  ActivityCancelSiteReview: () => ipcRenderer.invoke('ask-dot:activity-cancel-site-review'),
  ActivityReviewSite: ruleId => ipcRenderer.invoke('ask-dot:activity-review-site', ruleId),
  ActivityRemoveWebsiteBrowser: browser => ipcRenderer.invoke('ask-dot:activity-remove-website-browser',browser),
  ActivityChooseWebsiteBrowser: browser => ipcRenderer.invoke('ask-dot:activity-choose-website-browser',browser),
  ActivityRequestTabAccess: browser => ipcRenderer.invoke('ask-dot:activity-request-tab-access',browser),
  ActivityClassify: items => ipcRenderer.invoke('ask-dot:activity-classify',items),
  ActivityReviewClassificationSites: ids => ipcRenderer.invoke('ask-dot:activity-review-classification-sites',ids),
  ActivityDismissClassificationSite: id => ipcRenderer.invoke('ask-dot:activity-dismiss-classification-site',id),
  ActivityOpenPrivateSettings: browser => ipcRenderer.invoke('ask-dot:activity-private-settings', browser),
  ActivityRemovePrivateBrowser: browser => ipcRenderer.invoke('ask-dot:activity-remove-private-browser',browser),
  ActivityInstallExtension: browser => ipcRenderer.invoke('ask-dot:activity-install-extension', browser),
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
const view = new URLSearchParams(location.search).get('view');
if (view === 'ask-dot') contextBridge.exposeInMainWorld('minimaAskDot', Object.freeze(bridge));
else if (view === 'minima-goku' || view === 'minima-dock') {
  const companion: DesktopCompanionBridge = {
    state: () => ipcRenderer.invoke('minima-companion:state'),
    onState: fn => {
      const listener = (_: unknown, state: CompanionState) => fn(state);
      ipcRenderer.on('minima-companion:state', listener);
      return () => ipcRenderer.removeListener('minima-companion:state', listener);
    },
    click: () => ipcRenderer.invoke('minima-companion:click'),
    dragStart: () => ipcRenderer.invoke('minima-companion:drag-start'),
    dragEnd: cancel => ipcRenderer.invoke('minima-companion:drag-end',cancel),
    dismiss: () => ipcRenderer.invoke('minima-companion:dismiss'),
    saveDraft: draft => ipcRenderer.invoke('minima-companion:save-draft',draft),
    onDraftCleared: fn => {
      const listener = () => fn();
      ipcRenderer.on('minima-companion:draft-cleared',listener);
      return () => ipcRenderer.removeListener('minima-companion:draft-cleared',listener);
    },
    openBoard: draft => ipcRenderer.invoke('minima-companion:open-board',draft),
    dictate: () => ipcRenderer.invoke('minima-companion:dictate'),
  };
  contextBridge.exposeInMainWorld('minimaCompanion',Object.freeze(companion));
}
