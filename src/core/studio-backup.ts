import { z } from 'zod';
import { activityClassification, activitySettingsSchema, migrateActivitySettings } from './pilot-activity';
import { pilotHistorySchema, voicePrefsSchema } from './pilot-voice';
import { studioPrefsSchema } from './studio-settings';

const folderId=z.string().regex(/^[a-z0-9][a-z0-9.-]{0,115}$/);
const tag=z.string().trim().min(1).max(64);
export const memorySnapshotSchema=z.strictObject({
  folders:z.array(z.strictObject({
    id:folderId,parentId:folderId.nullable(),kind:z.enum(['subject','chapter','category','global']),
    name:z.string().min(1).max(200),position:z.number().int(),
  })).max(3000),
  entries:z.array(z.strictObject({
    id:z.string().uuid(),folderId,text:z.string().trim().min(1).max(600),
    tags:z.array(tag).max(1000),observations:z.array(z.string().trim().min(1).max(350)).max(10000),
    updatedAt:z.iso.datetime(),status:z.enum(['active','resolved']),
  })).max(50000),
  aliases:z.array(z.strictObject({concept:tag,alias:tag})).max(50000),
  relationships:z.array(z.strictObject({from:tag,to:tag,relation:tag})).max(50000),
});
// Backup format v1 already shipped with legacy activity preferences.
// Validate its bounded structure, then migrate only preferences with a current equivalent.
const legacyActivityBackupSchema=z.strictObject({
  mode:z.enum(['disabled','continuous','scheduled','study-only']),
  intervention:z.enum(['passive','gentle','focused','strict']),
  permissions:z.strictObject({
    applications:z.boolean(),browser:z.boolean(),restrictions:z.boolean(),reminders:z.boolean(),personalization:z.boolean(),shareSummary:z.boolean(),
  }),
  schedules:z.array(z.strictObject({
    days:z.array(z.number().int().min(0).max(6)).min(1).max(7),
    startMinute:z.number().int().min(0).max(1439),endMinute:z.number().int().min(0).max(1439),
  })).max(24),
  rules:z.array(z.strictObject({
    id:z.string().trim().min(1).max(64),kind:z.enum(['app','site']),target:z.string().trim().min(1).max(250),
    classification:activityClassification,restriction:z.enum(['allow','restrict','none']),
  })).max(200),
  excludeApps:z.array(z.string().trim().min(1).max(250)).max(200),
  excludeSites:z.array(z.string().trim().min(1).max(250)).max(200),
  retentionDays:z.number().int().min(1).max(90),focusMinutes:z.number().int().min(1).max(240),
  breakMinutes:z.number().int().min(1).max(90),reminderCooldownMinutes:z.number().int().min(1).max(120),
  dailyGoalMinutes:z.number().int().min(0).max(1440),
}).refine(settings=>new Set(settings.rules.map(rule=>rule.id)).size===settings.rules.length)
  .transform(migrateActivitySettings);
export const backupActivitySchema=z.union([activitySettingsSchema,legacyActivityBackupSchema]).nullable();

export const backupPayloadSchema=z.strictObject({
  format:z.literal('minima-backup'),version:z.literal(1),exportedAt:z.iso.datetime(),
  data:z.strictObject({
    history:pilotHistorySchema,studio:studioPrefsSchema.strict(),voice:voicePrefsSchema,activity:backupActivitySchema,
  }),
  memories:memorySnapshotSchema,
});
export const backupPassphraseSchema=z.string().min(12).max(256).refine(value=>value.trim().length>=12);
export const restoreRequestSchema=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('preview'),passphrase:backupPassphraseSchema}),
  z.strictObject({action:z.literal('apply'),id:z.string().uuid()}),
  z.strictObject({action:z.literal('cancel'),id:z.string().uuid()}),
]);
export type MemorySnapshot=z.infer<typeof memorySnapshotSchema>;
export type BackupPayload=z.infer<typeof backupPayloadSchema>;
export type RestoreRequest=z.infer<typeof restoreRequestSchema>;
export type RestoreResult={status:'cancelled'|'restored'}|{status:'preview';id:string;exportedAt:string;chats:number;folders:number;memories:number};
