import { teachingPlanSchema } from './pilot-voice';
import type { VoiceDirective } from './pilot-voice';
import { z } from 'zod';
import { interactiveModel } from './ask-dot-interactive';

export const PILOT_PROMPT_MAX = 1250;
export const PILOT_REQUEST = 'MINIMA_BOARD_REQUEST_V1\n';
export const PILOT_RESPONSE = 'MINIMA_BOARD_V1\n';

const tone = z.enum(['mint', 'gold', 'ink', 'muted', 'coral']);
const coord = z.number().min(-480).max(960);
const xy = z.tuple([coord, coord]);
const words = (max: number) => z.string().trim().min(1).max(max);
const stroke = { tone, dashed: z.boolean().optional() };
const shape = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('line'), from: xy, to: xy, ...stroke }),
  z.strictObject({ kind: z.literal('circle'), center: xy, r: z.number().min(1).max(300), tone, filled: z.boolean().optional() }),
  z.strictObject({ kind: z.literal('path'), d: z.string().trim().min(2).max(550).regex(/^[Mm][MLHVCSQTAZmlhvcsqtaz0-9., +\-]+$/), ...stroke }),
  z.strictObject({ kind: z.literal('label'), at: xy, text: words(45), tone }),
]);
const block = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('prose'), text: words(850) }),
  z.strictObject({ type: z.literal('math'), latex: words(240), caption: words(95).optional() }),
]);
const diagramSchema = z.strictObject({ alt: words(125), caption: words(125).optional(), grid: z.boolean().optional(), shapes: z.array(shape).min(1).max(30) });
const card = z.strictObject({
  interactive: interactiveModel.optional(),
  title: words(72), accent: words(42).optional(), kicker: words(32).optional(),
  blocks: z.array(block).min(1).max(8),
  notes: z.array(z.strictObject({ title: words(42), text: words(290), tone: z.enum(['mint', 'gold']) })).max(4).optional(),
  diagram: diagramSchema.optional(),
  teaching: teachingPlanSchema.optional(),
  scenes: z.array(z.strictObject({diagram:diagramSchema.optional(),interactive:interactiveModel.optional()}).refine(v=>Boolean(v.diagram||v.interactive))).max(3).optional(),
});
export type BoardCard = z.infer<typeof card>;

export function pilotRequest(prompt: string, previous?: string, teaching?:VoiceDirective) {
  const text = prompt.trim();
  if (!text || text.length > PILOT_PROMPT_MAX) return;
  const prefix = PILOT_REQUEST + JSON.stringify({ question: text, ...(teaching ? {teaching} : {}) });
  if (previous) {
    const context = previous.trim().slice(0, 330);
    const withContext = PILOT_REQUEST + JSON.stringify({ question: text, context, ...(teaching ? {teaching} : {}) });
    if (withContext.length <= 2000) return withContext;
  }
  return prefix.length <= 2000 ? prefix : undefined;
}

export function decodeSlackText(text: string) {
  return text.replace(/&(amp|lt|gt);/g, (_, name: string) => name === 'amp' ? '&' : name === 'lt' ? '<' : '>');
}

export function readBoardReply(raw: string): { card: BoardCard } | { text: string } {
  const text = decodeSlackText(raw).trim();
  // Slack sometimes turns line breaks in a fenced reply into spaces.
  const marker = PILOT_RESPONSE.trimEnd();
  let body = text;
  const fence = '```';
  if (body.startsWith(fence) && body.endsWith(fence) && body.length >= 6) {
    body = body.slice(3, -3).trim().replace(/^(?:json|text)\s+/i, '');
  }
  if (!body.startsWith(marker) || !/^\s/.test(body.slice(marker.length))) return { text };
  if (body.length > 4000) return { text: 'The board reply exceeded the pilot size limit. Ask for a shorter explanation.' };
  const data = body.slice(marker.length).trimStart();
  try {
    const value: unknown = JSON.parse(data);
    const result = card.safeParse(value);
    if (result.success) return { card: result.data };
    // One malformed widget should not hide the rest of a valid explanation.
    if (value && typeof value === 'object' && ('interactive' in value || 'teaching' in value || 'scenes' in value)) {
            const withoutWidget={...value} as Record<string,unknown>;
      if ('interactive' in withoutWidget && !interactiveModel.safeParse(withoutWidget.interactive).success) delete withoutWidget.interactive;
      if ('teaching' in withoutWidget && !teachingPlanSchema.safeParse(withoutWidget.teaching).success) delete withoutWidget.teaching;
      if ('scenes' in withoutWidget && !card.shape.scenes.safeParse(withoutWidget.scenes).success) delete withoutWidget.scenes;
      const fallback = card.safeParse(withoutWidget);
      if (fallback.success) return { card: fallback.data };
    }
    if (value && typeof value === 'object' && 'blocks' in value && Array.isArray(value.blocks)) {
      const prose = value.blocks.flatMap(v => v?.type === 'prose' && typeof v.text === 'string' ? [v.text.slice(0, 850)] : []).slice(0, 8);
      if (prose.length) return { text: prose.join('\n\n') };
    }
  } catch { /* Never interpret an invalid payload as markup. */ }
  return { text: 'The reply arrived, but its board data was invalid. Ask again in plain text.' };
}
