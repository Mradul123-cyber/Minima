import type { PilotHistory, VoiceChunk, VoicePrefs, VoiceRequest, VoiceSend, VoiceStats, VoiceSynth } from './pilot-voice';
import type { MemoryFolder, MemoryResult, MemorySearch } from './knowledge-memory';
import type { ActivityAction, ActivityAppChoice, ActivitySnapshot } from './pilot-activity-bridge';
import type { RestoreRequest, RestoreResult } from './studio-backup';
import type { StudioPrefs, StudioStorage } from './studio-settings';
import type { ActivitySettings } from './pilot-activity';
import type { DailyReportSnapshot } from './daily-report';
import type { CloudflareInfo, CloudflareTurn } from './reasoning';
export const ASK_DOT_MAX = 2000;
export const ASK_DOT_CHANNEL_TEST = 'Reply with MINIMA-CHANNEL-READBACK-OK';
export const SLACK_REDIRECT = 'http://localhost:17382/slack/callback';
export const SLACK_SCOPES = 'chat:write,im:history';

export interface SlackTarget {
  clientId: string;
  teamId: string;
  ownerId: string;
  dmId: string;
  dotId: string;
  pilotChannelId?: string;
}

export type AskDotStatus = 'setup' | 'disconnected' | 'connected' | 'channel-test' | 'board-pilot';
export type AskDotResult = { ok: true; text: string } | { ok: false; error: string };

export function slackTarget(raw: unknown): SlackTarget | undefined {
  if (!raw || typeof raw !== 'object') return;
  const { clientId, teamId, ownerId, dmId, dotId, pilotChannelId } = raw as Record<string, unknown>;
  if (typeof clientId !== 'string' || !/^[0-9]{1,30}\.[0-9]{1,30}$/.test(clientId)
    || typeof teamId !== 'string' || !/^T[A-Z0-9]{8,20}$/.test(teamId)
    || typeof ownerId !== 'string' || !/^[UW][A-Z0-9]{8,20}$/.test(ownerId)
    || typeof dmId !== 'string' || !/^D[A-Z0-9]{8,20}$/.test(dmId)
    || typeof dotId !== 'string' || !/^[UW][A-Z0-9]{8,20}$/.test(dotId)
    || ownerId === dotId) return;
  if (pilotChannelId !== undefined && (typeof pilotChannelId !== 'string' || !/^[CG][A-Z0-9]{8,20}$/.test(pilotChannelId))) return;
  return { clientId, teamId, ownerId, dmId, dotId, ...(pilotChannelId ? { pilotChannelId } : {}) };
}

export interface AskDotBridge {
  TakeDockDraft?: () => Promise<string>;
  OnDockDraft?: (fn: () => void) => () => void;
  Status: () => Promise<AskDotStatus>;
  Connect: () => Promise<AskDotResult>;
  Disconnect: () => Promise<AskDotStatus>;
  Send: (text: string, previous?: string, firstTurn?: boolean, voiceMode?: VoiceSend, lecture?:boolean) => Promise<AskDotResult>;
  LectureOpen: (id:string, raw:string, theme:'paper'|'chalk')=>Promise<{readyMs:number}>;
  LectureFrame: (id:string, frame:import('./experimental-lecture').LectureFrame)=>Promise<void>;
  LectureClose: ()=>Promise<void>;
  LectureStats: (id:string)=>Promise<{readyMs:number;frames:number;maxFrameMs:number;lastCue:number}|undefined>;
  CloudflareInfo: () => Promise<CloudflareInfo>;
  CloudflareSend: (turn: CloudflareTurn) => Promise<AskDotResult>;
  DailyReportRead:(date?:string)=>Promise<DailyReportSnapshot>;
  DailyReportSetEnabled:(enabled:boolean)=>Promise<DailyReportSnapshot>;
  DailyReportSetHour:(hour:number)=>Promise<DailyReportSnapshot>;
  MemoryFolders: () => Promise<MemoryFolder[]>;
  MemorySearch: (filter: MemorySearch) => Promise<MemoryResult>;
  MemoryEdit: (input: {id:string; text:string}) => Promise<void>;
  MemoryDelete: (input: {id:string}) => Promise<void>;
  MemoryClear: (input: {folderId?:string}) => Promise<void>;
  MemoryRelayStatus: () => Promise<'connected' | 'needs-permission' | 'off'>;
  ReadVoiceChats: () => Promise<PilotHistory | null>;
  WriteVoiceChats: (history:PilotHistory) => Promise<void>;
  VoiceReadPreferences: () => Promise<VoicePrefs>;
  VoiceWritePreferences: (prefs:VoicePrefs) => Promise<void>;
  VoiceConfigured: () => Promise<boolean>;
  VoiceSynthesize: (req:VoiceRequest) => Promise<VoiceSynth>;
  VoiceCancel: (id:string) => Promise<void>;
  OnVoiceChunk: (fn:(event:VoiceChunk)=>void) => () => void;
  VoiceStats: () => Promise<VoiceStats>;
  VoiceClearConversation: (id:string) => Promise<void>;
  VoiceDictation: () => Promise<{ok:true}|{ok:false;error:string}>;
  Activity: () => Promise<ActivitySnapshot | undefined>;
  ActivityRuleIcons: () => Promise<Record<string,import('./activity-identity').ActivityPng>>;
  ActivityApps: () => Promise<ActivityAppChoice[]>;
  ActivityBrowseApps: () => Promise<ActivityAppChoice[]>;
  ActivitySave: (settings: ActivitySettings) => Promise<ActivitySnapshot>;
  ActivityAction: (action: ActivityAction) => Promise<ActivitySnapshot>;
  ActivityCancelSiteReview: () => Promise<ActivitySnapshot>;
  ActivityReviewSite: (ruleId:string) => Promise<ActivitySnapshot>;
  ActivityRemoveWebsiteBrowser: (browser:'chrome'|'edge')=>Promise<ActivitySnapshot>;
  ActivityChooseWebsiteBrowser: (browser:'chrome'|'edge')=>Promise<ActivitySnapshot>;
  ActivityRequestTabAccess: (browser:'chrome'|'edge')=>Promise<void>;
  ActivityClassify: (items:import('./pilot-activity-bridge').ActivityClassificationEdit[])=>Promise<ActivitySnapshot>;
  ActivityReviewClassificationSites:(ids:string[])=>Promise<ActivitySnapshot>;
  ActivityDismissClassificationSite:(id:string|string[])=>Promise<ActivitySnapshot>;
  ActivityOpenPrivateSettings: (browser: 'chrome'|'edge') => Promise<void>;
  ActivityRemovePrivateBrowser: (browser:'chrome'|'edge')=>Promise<ActivitySnapshot>;
  ActivityInstallExtension: (browser: 'chrome'|'edge') => Promise<void>;
  StudioRead: () => Promise<{prefs: StudioPrefs | null; version:string}>;
  StudioSave: (prefs:StudioPrefs) => Promise<void>;
  StudioStorage: () => Promise<StudioStorage>;
  StudioClearAudio: () => Promise<StudioStorage>;
  StudioRestore: (request:RestoreRequest) => Promise<RestoreResult>;
  StudioExport: (request:{kind:'memories'}|{kind:'backup';passphrase:string}) => Promise<{saved:boolean}>;
  Close: () => Promise<void>;
}
declare global {
  interface Window { minimaAskDot: AskDotBridge }
}
