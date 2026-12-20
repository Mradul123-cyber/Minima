import { z } from 'zod';

export const studioPrefsSchema = z.object({
  name: z.string().trim().max(60),
  grade: z.enum(['', 'Class 10', 'Class 11', 'Class 12', 'Drop year', 'Other']),
  examYear: z.enum(['', '2026', '2027', '2028', '2029', '2030', '2031']).default(''),
  avatarColor: z.enum(['Pine', 'Indigo', 'Copper', 'Graphite']).default('Pine'),
  exam: z.enum(['', 'JEE Main', 'JEE Advanced', 'Both exams']),
  boardTheme: z.enum(['chalk', 'paper']),
  lessonSize: z.enum(['standard', 'large', 'extra-large']),
  enterSends: z.boolean(),
  resume: z.boolean(),
  sketches: z.boolean(),
  showCompanion: z.boolean().default(true),
  companionSize: z.enum(['small','medium','large']).default('medium'),
  motion: z.boolean(),
  liveTeaching: z.boolean(),
});
export type StudioPrefs = z.infer<typeof studioPrefsSchema>;

export const studioDefaults: StudioPrefs = {
  name: '', grade: '', examYear: '', avatarColor: 'Pine', exam: 'Both exams', boardTheme: 'chalk',
  lessonSize: 'standard', enterSends: true, resume: false,
  sketches: true, motion: true, liveTeaching: true, showCompanion:true, companionSize:'medium',
};

export function studioNeedsRestart(error:unknown) {
  const message=error instanceof Error?error.message:String(error);
  return /no handler registered for ['\"]?ask-dot:studio-(?:read|save)/i.test(message)
    || /(?:StudioRead|StudioSave) is not a function/i.test(message);
}

export const studioStorageSchema = z.object({ archiveBytes: z.number().int().nonnegative(), audioBytes: z.number().int().nonnegative(), audioFiles: z.number().int().nonnegative() });
export type StudioStorage = z.infer<typeof studioStorageSchema>;
