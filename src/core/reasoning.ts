import { z } from 'zod';
import { voiceSendSchema } from './pilot-voice';

export type ReasoningProvider = 'slack' | 'cloudflare';
export const CLOUDFLARE_MODEL = '@cf/openai/gpt-oss-120b';
export const DAILY_NEURONS = 10_000;
export const cloudflareTurnSchema = z.strictObject({
  question: z.string().trim().min(1).max(2000),
  history: z.array(z.strictObject({
    question: z.string().max(550),
    answer: z.string().max(850),
  })).max(4),
  exam: z.enum(['JEE Main','JEE Advanced','Both exams']).optional(),
  useMemory: z.boolean(),
  voice: voiceSendSchema,
});
export type CloudflareTurn = z.infer<typeof cloudflareTurnSchema>;
export type ReasoningMetrics = {
  latencyMs: number; inputTokens?: number; outputTokens?: number; reasoningTokens?: number;
  estimatedNeurons?: number; reservedNeurons?: number;
};
export type CloudflareInfo = { configured: boolean; remainingNeurons?: number; resetAt?: string; last?: ReasoningMetrics };
export type CloudflareReply = { ok: true; text: string } | { ok: false; error: string };
