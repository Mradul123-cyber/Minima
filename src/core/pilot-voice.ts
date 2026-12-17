import { z } from 'zod';

const voice=z.enum(['aarav','mira']);
const language=z.enum(['auto','en','hi','hinglish']);
const identifier=z.string().uuid();
const speech=z.string().trim().min(1).max(1000);
const target=z.string().regex(/^(title|visual|notes|block-[0-7])$/);

export const voicePrefsSchema=z.strictObject({voice,language,speed:z.number().min(.65).max(1.8)});
export const defaultVoicePrefs={voice:'aarav',language:'auto',speed:1} as const;
export const voiceRequestSchema=z.strictObject({
 id:identifier,conversationId:identifier,responseId:identifier,text:speech,voice,language,
});
export const voiceSendSchema=z.strictObject({live:z.boolean(),reveal:z.boolean()});
export const teachingCueSchema=z.strictObject({
 say:speech,
 reveal:z.array(target).max(8).optional(),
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
export const pilotChatsSchema=z.array(z.strictObject({
 id:identifier,
 turns:z.array(z.strictObject({id:identifier,prompt:z.string().max(2000),reply:z.string().max(40000).optional(),error:z.string().max(500).optional()})).max(300),
})).max(12);
export type PilotChats=z.infer<typeof pilotChatsSchema>;