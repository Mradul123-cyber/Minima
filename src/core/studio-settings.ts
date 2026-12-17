import { z } from 'zod';

export const studioPrefsSchema = z.object({
  name: z.string().trim().max(60),
  grade: z.enum(['', 'Class 11', 'Class 12', 'Drop year']),
  exam: z.enum(['', 'JEE Main', 'JEE Advanced', 'Both exams']),
  settingsTheme: z.enum(['night', 'day']),
  boardTheme: z.enum(['chalk', 'paper']),
  lessonSize: z.enum(['standard', 'large', 'extra-large']),
  enterSends: z.boolean(),
  resume: z.boolean(),
  sketches: z.boolean(),
  motion: z.boolean(),
  liveTeaching: z.boolean(),
});
export type StudioPrefs = z.infer<typeof studioPrefsSchema>;

export const studioDefaults: StudioPrefs = {
  name: '', grade: '', exam: '', settingsTheme: 'night', boardTheme: 'chalk',
  lessonSize: 'standard', enterSends: true, resume: false,
  sketches: true, motion: true, liveTeaching: false,
};

export function studioNeedsRestart(error:unknown) {
  const message=error instanceof Error?error.message:String(error);
  return /no handler registered for ['\"]?ask-dot:studio-(?:read|save)/i.test(message)
    || /(?:StudioRead|StudioSave) is not a function/i.test(message);
}

export const studioStorageSchema = z.object({ archiveBytes: z.number().int().nonnegative(), audioBytes: z.number().int().nonnegative(), audioFiles: z.number().int().nonnegative() });
export type StudioStorage = z.infer<typeof studioStorageSchema>;
