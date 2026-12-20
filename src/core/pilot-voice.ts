import { z } from 'zod';

const voice=z.enum(['aarav','mira']);
const spokenLanguage=z.enum(['en','hi','hinglish']);
const language=z.union([spokenLanguage,z.literal('auto')]);
const preferenceLanguage=language.transform(value=>value==='auto'?'hinglish':value);
const identifier=z.string().uuid();
const speech=z.string().trim().min(1).max(1000);
export const teachingTargetSchema=z.string().regex(/^(title|visual|notes|block-[0-7])$/);
const target=teachingTargetSchema;

export const voicePlaybackSpeed = { min: 0.5, max: 2, step: 0.05 } as const;
export const voicePrefsSchema=z.strictObject({voice,language:preferenceLanguage,speed:z.number().min(voicePlaybackSpeed.min).max(voicePlaybackSpeed.max)});
export const defaultVoicePrefs={voice:'aarav',language:'hinglish',speed:1} as const;
export const voiceRequestSchema=z.strictObject({
 id:identifier,conversationId:identifier,responseId:identifier,text:speech,voice,language,
});
export const voiceSendSchema=z.strictObject({live:z.boolean(),reveal:z.boolean()});
const revealTargets = z.preprocess(
  value => typeof value === 'string' && target.safeParse(value).success ? [value] : value,
  z.array(target).max(8),
);
export const teachingCueSchema=z.strictObject({
 say:speech,
 reveal:revealTargets.optional(),
 highlight:z.array(target).max(6).optional(),
 scene:z.number().int().min(0).max(2).optional(),
});
export const teachingPlanSchema=z.array(teachingCueSchema).min(1).max(10);

export type VoicePrefs=z.infer<typeof voicePrefsSchema>;
export type VoiceRequest=z.infer<typeof voiceRequestSchema>;
export type VoiceSend=z.infer<typeof voiceSendSchema>;
export type VoiceDirective=VoiceSend & {language:VoicePrefs['language']};
export type TeachingCue=z.infer<typeof teachingCueSchema>;
export type VoiceStats={freshChars:number;routerChars:number;localReplays:number;estimatedUsd:number;freshUsd:number;routerUsd:number;estimatedLocalSavingsUsd:number;durationSeconds:number;firstAudioMs:number;failures:number};
export type VoiceSynth={ok:true;source:'fresh'|'router'|'local';duration:number}|{ok:false;error:string};
export type VoiceChunk={ id:string; pcm:Uint8Array };
export const maxHistoryChats=1000;
export const folderNameSchema=z.string().trim().min(1).max(60);
export const pilotChatsSchema=z.array(z.strictObject({
 id:identifier,
 folderId:identifier.optional(),
 turns:z.array(z.strictObject({id:identifier,prompt:z.string().max(2000),reply:z.string().max(40000).optional(),error:z.string().max(500).optional()})).max(300),
})).max(maxHistoryChats);
export type PilotChats=z.infer<typeof pilotChatsSchema>;
export const historyFolderSchema=z.strictObject({id:identifier,name:folderNameSchema});
export const pilotHistorySchema=z.strictObject({chats:pilotChatsSchema,folders:z.array(historyFolderSchema).max(200)}).refine(({chats,folders})=>{
 const ids=new Set(folders.map(folder=>folder.id));
 return ids.size===folders.length && new Set(folders.map(folder=>folder.name.toLowerCase())).size===folders.length &&
   new Set(chats.map(chat=>chat.id)).size===chats.length && chats.every(chat=>!chat.folderId||ids.has(chat.folderId));
},'History contains duplicate IDs, duplicate folder names, or an unknown folder.');
export const legacyPilotHistorySchema=pilotChatsSchema.transform(chats=>({chats,folders:[]}));
export const savedPilotHistorySchema=z.union([pilotHistorySchema,legacyPilotHistorySchema]);
export type PilotHistory=z.infer<typeof pilotHistorySchema>;