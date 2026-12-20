import { teachingPlanSchema, teachingTargetSchema } from './pilot-voice';
import type { VoiceDirective } from './pilot-voice';
import { z } from 'zod';
import { interactiveModel } from './ask-dot-interactive';
import {drawingGuide,readDynamicTeaching,recoverDrawing,type DynamicTeaching} from './dynamic-teaching';

export const PILOT_PROMPT_MAX = 1250;
const MAX_COMPACT_BOARD_CHARS = 4000;
const MAX_RAW_BOARD_CHARS = 16000;
export const PILOT_REQUEST = 'MINIMA_BOARD_REQUEST_V1\n';
export const PILOT_RESPONSE = 'MINIMA_BOARD_V1\n';

// Shared Board V1 wire contract, matching the personal Dot relay's board and Phase 5 narration format.
export const teachingBoardInstructions = [
  'Write all board text in English. Return MINIMA_BOARD_V1 on its own line, then exactly one JSON object under 3900 characters. Never append a separate narration array: put it in that object’s "teaching" field. If structured output is not possible, use English Markdown and LaTeX.',
  'Board: {title,accent?,kicker?,blocks:[{type:"prose",text}|{type:"math",latex,caption?}],notes?:[{title,text,tone:"mint"|"gold"}],diagram?,interactive?,teaching?,scenes?}. Use 1–8 blocks (prose <=850, latex <=240), <=4 notes; title <=72 and kicker <=32. Escape LaTeX backslashes in JSON.',
  'Diagram: {alt,caption?,grid?,shapes:[...]}, viewBox 0 0 480 300. Shapes: line {kind:"line",from:[x,y],to:[x,y],tone,dashed?}, circle {kind:"circle",center:[x,y],r,tone,filled?}, path {kind:"path",d,tone,dashed?}, label {kind:"label",at:[x,y],text,tone}. Tone: ink, muted, mint, gold, coral. No raw HTML/SVG or code.',
  'Optional interactive: graph {kind:"graph",alt,coefficients:[constant,x,...],domain:[lo,hi],cursor?,showTangent?} or molecule {kind:"molecule",alt,atoms:[{label,at:[x,y,z],tone?}],bonds:[[index,index]]}. Scenes are optional {diagram?,interactive?} objects, max 3.',
  "For Live Teaching unless Reveal Answer is on, include 1–10 teaching cues in the same reply. Use short takeaways, equations and visuals on the English board; use the spoken script to explain why. Group it in a few connected passages, not one cue per board block.",
  "A cue reveals at its start. Use {\"say\":\"Natural spoken explanation\",\"reveal\":[\"title\",\"block-0\"],\"highlight\":[\"block-0\"]}. Reveal and highlight are arrays of existing IDs: title, visual (for a diagram or interactive), notes, block-0 through block-7. Start a new cue exactly when a new idea or visual should appear, not mid-passage. Optional scene is a zero-based scene index.",
  "Narrate in the selected spoken language. For Hinglish, write all of say in Devanagari, transliterating English terms by sound without translating them (e.g. हाइड्रोजन बॉन्ड, लोन पेयर, कोवैलेंट बॉन्ड). This does not change English board text or cue IDs. Speak equations, notation and chemical formulas in words; no Markdown, LaTeX or JSON in say. Use a brief check only if it helps. If asked for a hint, stop before revealing the answer.",
].join('\n');

export type TeachingRejection = ReadonlyArray<{path: string; code: string}>;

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
  z.strictObject({ type: z.literal('math'), latex: words(240), caption: words(95).optional(), steps:z.array(words(240)).min(2).max(8).optional() }),
]);
const diagramSchema = z.strictObject({ alt: words(125), caption: words(125).optional(), grid: z.boolean().optional(), shapes: z.array(shape).min(1).max(30) });
const card = z.strictObject({
  interactive: interactiveModel.optional(),
  title: words(72), accent: words(42).optional(), kicker: words(32).optional(),
  blocks: z.array(block).min(1).max(8),
  notes: z.array(z.strictObject({ title: words(42), text: words(290), tone: z.enum(['mint', 'gold']).default('mint') })).max(4).optional(),
  diagram: diagramSchema.optional(),
  teaching: teachingPlanSchema.optional(),
  scenes: z.array(z.strictObject({diagram:diagramSchema.optional(),interactive:interactiveModel.optional()}).refine(v=>Boolean(v.diagram||v.interactive))).max(3).optional(),
});
type LegacyCard = z.infer<typeof card>; export type BoardCard = LegacyCard & {dynamic?:DynamicTeaching};

export function pilotRequest(prompt: string, previous?: string, teaching?:VoiceDirective) {
  const text = prompt.trim();
  if (!text || text.length > PILOT_PROMPT_MAX) return;
  const build=(context?:string)=>{
    const base={question:text,...(context?{context}:{}),...(teaching?{teaching}:{})};
    const rich=PILOT_REQUEST+JSON.stringify({...base,render:drawingGuide});
    return teaching?.live&&!teaching.reveal&&rich.length<=2000?rich:PILOT_REQUEST+JSON.stringify(base);
  };
  const prefix = build();
  if (previous) {
    const context = previous.trim().slice(0, 330);
    const withContext = build(context);
    if (withContext.length <= 2000) return withContext;
  }
  return prefix.length <= 2000 ? prefix : undefined;
}

export function decodeSlackText(text: string) {
  return text.replace(/&(amp|lt|gt);/g, (_, name: string) => name === 'amp' ? '&' : name === 'lt' ? '<' : '>');
}

/** Recover a bounded board envelope, never bypassing the board or cue validators. */
function parseBoardBody(body: string): unknown {
  try { return JSON.parse(body) as unknown; } catch { /* Try narrow compatibility repairs. */ }
  // Some model responses leave off the opening brace on a later typed block.
  const normalized = body.replace(/}(\s*,\s*)("type"\s*:\s*"(?:prose|math)"(?=\s*,))/g, '}$1{$2');
  try { return JSON.parse(normalized) as unknown; } catch { /* Check for a separate trailing cue array. */ }
  const split = /}\s*\r?\n\s*(?=\[)/.exec(normalized);
  if (!split) return undefined;
  try {
    const boundary = split.index + split[0].length;
    const board: unknown = JSON.parse(normalized.slice(0, split.index + 1));
    const cues: unknown = JSON.parse(normalized.slice(boundary));
    if (!board || typeof board !== 'object' || Array.isArray(board) || !Array.isArray(cues)) return undefined;
    return 'teaching' in board ? board : {...board, teaching:cues};
  } catch { return undefined; }
}

/** A bad visual target must not invalidate otherwise safe, speakable teaching. */
function cleanTeachingTargets(value: unknown, report?: (issues: TeachingRejection) => void): unknown {
  if (!value || typeof value !== 'object' || !('teaching' in value) ||
      !Array.isArray(value.teaching) || value.teaching.length > 10) return value;
  const issues: {path:string;code:string}[] = [];
  const teaching = value.teaching.map((cue: unknown, index: number) => {
    if (!cue || typeof cue !== 'object' || Array.isArray(cue)) return cue;
    const clean = {...cue} as Record<string,unknown>;
    for (const [field,max] of [['reveal',8],['highlight',6]] as const) {
      if (clean[field] === 'diagram' && field === 'reveal' && 'diagram' in value) {
        clean[field] = ['visual'];
        issues.push({path:['teaching',index,field].join('.'),code:'normalized_target'});
      }
      const targets = clean[field];
      if (!Array.isArray(targets) || targets.length > max) continue;
      clean[field] = targets.map((target: unknown) => {
        if (target !== 'diagram' || !('diagram' in value)) return target;
        if (issues.length < 12) issues.push({path:['teaching',index,field].join('.'),code:'normalized_target'});
        return 'visual';
      }).filter((target: unknown, position: number) => {
        const valid = teachingTargetSchema.safeParse(target).success;
        if (!valid && issues.length < 12) issues.push({path:['teaching',index,field,position].join('.'),code:'ignored_target'});
        return valid;
      });
    }
    return clean;
  });
  if (!issues.length) return value;
  report?.(issues);
  return {...value, teaching};
}

export function readBoardReply(raw: string, onTeachingRejected?: (issues: TeachingRejection) => void): { card: BoardCard } | { text: string } {
  const text = decodeSlackText(raw).trim();
  // Slack sometimes turns line breaks in a fenced reply into spaces.
  const marker = PILOT_RESPONSE.trimEnd();
  let body = text;
  const fence = '```';
  if (body.startsWith(fence) && body.endsWith(fence) && body.length >= 6) {
    body = body.slice(3, -3).trim().replace(/^(?:json|text)\s+/i, '');
  }
  if (!body.startsWith(marker) || !/^\s/.test(body.slice(marker.length))) return { text };
  const overLimit = { text: 'The board reply exceeded the size limit. Ask for a shorter explanation.' };
  if (body.length > MAX_RAW_BOARD_CHARS) return overLimit;
  const data = body.slice(marker.length).trimStart();
  try {
    let rawValue = parseBoardBody(data);
    let extension: unknown;
    if(rawValue && typeof rawValue==='object' && !Array.isArray(rawValue) && Object.hasOwn(rawValue,'d')){
      const {d,...base}=rawValue as Record<string,unknown>;
      rawValue=base;
      extension=d;
    }
    // Check compact legacy budget independently of the optional extension and JSON indentation.
    if (body.length > MAX_COMPACT_BOARD_CHARS &&
        (rawValue === undefined || PILOT_RESPONSE.length + JSON.stringify(rawValue).length > MAX_COMPACT_BOARD_CHARS)) return overLimit;
    const withDynamic = (base:LegacyCard):BoardCard => {
      if(extension===undefined)return base;
      const slots={
        blocks:base.blocks.length, notes:Boolean(base.notes?.length),
        visual:Boolean(base.diagram||base.interactive||base.scenes?.length), cues:base.teaching?.length??0,
      };
      let dynamic=readDynamicTeaching(extension,slots);
      if(!dynamic){
        dynamic=recoverDrawing(extension,slots);
        onTeachingRejected?.([{path:'d',code:dynamic?'partial_drawing':'invalid_dynamic_teaching'}]);
      }
      return dynamic ? {...base,dynamic} : base;
    };
    const normalized = rawValue && typeof rawValue === 'object' && 'kicker' in rawValue &&
      typeof rawValue.kicker === 'string' && rawValue.kicker.trim().length > 32
      ? {...rawValue, kicker: undefined} : rawValue;
    const value = cleanTeachingTargets(normalized, onTeachingRejected);
    const result = card.safeParse(value);
    if (result.success) return { card: withDynamic(result.data) };
    // One malformed widget should not hide the rest of a valid explanation.
    if (value && typeof value === 'object' && ('interactive' in value || 'teaching' in value || 'scenes' in value)) {
      const withoutWidget={...value} as Record<string,unknown>;
      if ('interactive' in withoutWidget && !interactiveModel.safeParse(withoutWidget.interactive).success) delete withoutWidget.interactive;
      if ('teaching' in withoutWidget) {
        const plan = teachingPlanSchema.safeParse(withoutWidget.teaching);
        if (!plan.success) {
          onTeachingRejected?.(plan.error.issues.slice(0, 12).map(issue => ({
            path: ['teaching', ...issue.path.filter(part => typeof part === 'number' ||
              part === 'say' || part === 'reveal' || part === 'highlight' || part === 'scene')].join('.'),
            code: issue.code,
          })));
          delete withoutWidget.teaching;
        }
      }
      if ('scenes' in withoutWidget && !card.shape.scenes.safeParse(withoutWidget.scenes).success) delete withoutWidget.scenes;
      const fallback = card.safeParse(withoutWidget);
      if (fallback.success) return { card: withDynamic(fallback.data) };
    }
    if (value && typeof value === 'object' && 'blocks' in value && Array.isArray(value.blocks)) {
      const prose = value.blocks.flatMap(v => v?.type === 'prose' && typeof v.text === 'string' ? [v.text.slice(0, 850)] : []).slice(0, 8);
      if (prose.length) return { text: prose.join('\n\n') };
    }
  } catch { /* Never interpret an invalid payload as markup. */ }
  return { text: 'The reply arrived, but its board data was invalid. Ask again in plain text.' };
}
