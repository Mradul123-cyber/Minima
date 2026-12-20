import { readBoardReply } from './ask-dot-board';
import type { TeachingRejection } from './ask-dot-board';

export type NarrationStep = { text: string; key?: string };

const COMMANDS: Record<string, string> = {
  alpha: 'alpha', beta: 'beta', gamma: 'gamma', Gamma: 'gamma', delta: 'delta', Delta: 'delta',
  epsilon: 'epsilon', varepsilon: 'epsilon', theta: 'theta', vartheta: 'theta', lambda: 'lambda',
  mu: 'mu', nu: 'nu', pi: 'pi', rho: 'rho', sigma: 'sigma', Sigma: 'capital sigma', tau: 'tau',
  phi: 'phi', varphi: 'phi', chi: 'chi', psi: 'psi', omega: 'omega', Omega: 'omega',
  pm: 'plus or minus', mp: 'minus or plus', times: 'times', cdot: 'times', div: 'divided by',
  le: 'less than or equal to', leq: 'less than or equal to', ge: 'greater than or equal to',
  geq: 'greater than or equal to', ne: 'does not equal', neq: 'does not equal', approx: 'is approximately',
  equiv: 'is equivalent to', sim: 'is similar to', in: 'is in', notin: 'is not in', infty: 'infinity',
  to: 'goes to', rightarrow: 'goes to', longrightarrow: 'goes to', Rightarrow: 'implies',
  Longrightarrow: 'implies', leftarrow: 'comes from', leftrightarrow: 'is reversible with',
  sin: 'sine', cos: 'cosine', tan: 'tangent', log: 'log', ln: 'natural log', lim: 'limit',
  sum: 'sum', prod: 'product', int: 'integral', partial: 'partial', nabla: 'del', prime: 'prime',
  circ: 'degrees', percent: 'percent', ell: 'ell',
};
const SYMBOLS: Record<string, string> = {
  '+': 'plus', '-': 'minus', '−': 'minus', '=': 'equals', '<': 'is less than',
  '>': 'is greater than', '≤': 'is at most', '≥': 'is at least', '≠': 'does not equal',
  '≈': 'is approximately', '×': 'times', '·': 'times', '*': 'times', '/': 'over',
  '÷': 'divided by', '±': 'plus or minus', '→': 'goes to', '⟶': 'goes to', '⇌': 'is reversible with',
  '⇒': 'implies', '∞': 'infinity', '%': 'percent', '°': 'degrees',
  'π': 'pi', 'Δ': 'delta', 'θ': 'theta', 'λ': 'lambda', 'μ': 'mu', 'σ': 'sigma',
};
const SUPERSCRIPT: Record<string, string> = Object.fromEntries(Array.from('⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻').map((c, i) => [c, '0123456789+-'[i] ?? '']));
const SUBSCRIPT: Record<string, string> = Object.fromEntries(Array.from('₀₁₂₃₄₅₆₇₈₉').map((c, i) => [c, String(i)]));
const supers = /[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/gu;
const subs = /[₀₁₂₃₄₅₆₇₈₉]+/gu;
const styles = new Set(['mathrm', 'mathbf', 'mathit', 'mathsf', 'mathtt', 'operatorname', 'text', 'textrm', 'textbf', 'mbox', 'boxed', 'ce']);
const fraction = new Set(['frac', 'dfrac', 'tfrac']);
const ignorable = new Set(['left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'displaystyle', 'textstyle', 'quad', 'qquad']);
const inputLimit = 8192;

function tidy(text: string) {
  return text.replace(/\s+/gu, ' ').replace(/\s+([,.!?;:।])/gu, '$1').trim();
}

function expandScripts(source: string) {
  return source.replace(supers, value => '^{' + Array.from(value, c => SUPERSCRIPT[c]).join('') + '}')
    .replace(subs, value => '_{' + Array.from(value, c => SUBSCRIPT[c]).join('') + '}');
}

function power(value: string) {
  if (value === '2') return 'squared';
  if (value === '3') return 'cubed';
  if (value === 'degrees' || value === 'prime') return value;
  if (/^\d+ (?:plus|minus)$/u.test(value) || /^(?:plus|minus)$/u.test(value)) return value + ' charge';
  return 'to the power of ' + value.replace(/^minus /u, 'negative ');
}

// This is deliberately an allowlist, not a TeX renderer or evaluator.
function mathText(input: string): string | undefined {
  if (!input || input.length > 3500) return;
  const source = expandScripts(input).trim();
  let at = 0;
  const whitespace = () => { while (/\s/u.test(source[at] ?? '')) at++; };
  const stop = () => { throw new Error('unsupported notation'); };

  function grouped(depth: number, open: string, close: string): string {
    if (source[at] !== open) stop();
    at++;
    const result = read(depth + 1, close);
    if (source[at] !== close) stop();
    at++;
    return result;
  }

  function argument(depth: number): string {
    whitespace();
    if (source[at] === '{') return grouped(depth, '{', '}');
    const ch = source[at];
    if (!ch) return stop();
    if (ch === '\\') return command(depth);
    if (!/[\p{L}\p{M}\d+\-−']/u.test(ch)) return stop();
    at++;
    return SYMBOLS[ch] ?? ch;
  }

  function command(depth: number): string {
    at++;
    const ch = source[at];
    if (ch && ',;:! '.includes(ch)) { at++; return ''; }
    if (ch === '%') { at++; return 'percent'; }
    const token = /^[A-Za-z]+/u.exec(source.slice(at))?.[0];
    if (!token) return stop();
    at += token.length;
    if (ignorable.has(token)) return '';
    if (styles.has(token)) return argument(depth);
    if (fraction.has(token)) {
      const numerator = argument(depth);
      const denominator = argument(depth);
      if (numerator === '1' && denominator === '2') return 'one half';
      if (numerator === '1' && denominator === '3') return 'one third';
      if (numerator === '1' && denominator === '4') return 'one quarter';
      return numerator + ' over ' + denominator;
    }
    if (token === 'sqrt') {
      whitespace();
      const index = source[at] === '[' ? grouped(depth, '[', ']') : '';
      const radicand = argument(depth);
      return (index === '3' ? 'cube root of ' : index && index !== '2' ? 'root of order ' + index + ' of ' : 'square root of ') + radicand;
    }
    if (COMMANDS[token]) return COMMANDS[token];
    return stop();
  }

  function read(depth: number, until?: string): string {
    if (depth > 12) return stop();
    const words: string[] = [];
    while (at < source.length) {
      whitespace();
      const ch = source[at];
      if (!ch || ch === until) break;
      if (ch === '^' || ch === '_') {
        at++;
        const base = words.at(-1) ?? '';
        const value = argument(depth);
        if (!base || !value) return stop();
        const chemicalPosition = /(?:^| )[A-Z][a-z]?$/u.test(base) && /^\d+$/u.test(value);
        if (ch === '^' && value === 'prime') words[words.length - 1] = base + ' prime';
        else words.push(ch === '^' ? power(value) : chemicalPosition ? value : 'sub ' + value);
      } else if (ch === '\\') {
        const token = command(depth);
        if (token) words.push(token);
      } else if (ch === '{') {
        words.push(grouped(depth, '{', '}'));
      } else if (ch === '(' || ch === '[') {
        // Parentheses encode grouping except in recognizably written function applications.
        const last = words.at(-1) ?? '';
        const fun = ch === '(' && /^(?:(?:[fgh]|sine|cosine|tangent|log|natural log)(?: prime)*)$/u.test(last);
        const content = grouped(depth, ch, ch === '(' ? ')' : ']');
        words.push(fun ? 'of ' + content : content);
      } else if (ch === '|' && until !== '|') {
        words.push('absolute value of ' + grouped(depth, '|', '|'));
      } else if (ch === '√') {
        at++;
        words.push('square root of ' + argument(depth));
      } else if (ch === "'" || ch === '′') {
        at++;
        const previous = words.pop();
        if (!previous) return stop();
        words.push(previous + ' prime');
      } else if (SYMBOLS[ch]) {
        at++;
        words.push(SYMBOLS[ch]);
      } else if (ch === ',' || ch === ';' || ch === ':' || ch === '.' || ch === '।') {
        at++;
        words.push(ch);
      } else {
        const word = /^(?:\d+(?:\.\d+)?|[A-Za-z]+|[\p{L}\p{M}]+)/u.exec(source.slice(at))?.[0];
        if (!word) return stop();
        at += word.length;
        // Split uppercase element notation without changing normal English words.
        if (/^(?:[A-Z][a-z]?){2,}$/u.test(word)) words.push(...(word.match(/[A-Z][a-z]?/gu) ?? [word]));
        else words.push(word);
      }
    }
    return tidy(words.join(' '));
  }

  try {
    return read(0) || undefined;
  } catch { return; }
}

function removeFences(input: string): string {
  const output: string[] = [];
  let fence: { marker: string; size: number } | undefined;
  for (const line of input.split(/\r?\n/u)) {
    if (fence) {
      const close = /^\s*([`~])\1{2,}\s*$/u.exec(line);
      if (close?.[1] === fence.marker && line.trim().length >= fence.size) fence = undefined;
      continue;
    }
    const opening = /^\s*([`~])\1{2,}/u.exec(line);
    if (opening?.[1]) {
      const length = opening[0].trim().length;
      if (!line.trim().slice(length).endsWith(opening[1].repeat(length))) fence = { marker: opening[1], size: length };
      continue;
    }
    output.push(line);
  }
  return output.join('\n');
}

function removeJson(input: string): string {
  const start = /\{\s*"[^"\r\n]+"\s*:|\[\s*(?:\{|\]|")/gu;
  let output = '';
  let current = 0;
  for (;;) {
    const match = start.exec(input);
    if (!match) return output + input.slice(current);
    output += input.slice(current, match.index) + ' ';
    const stack: string[] = [];
    let quote = false;
    let escaped = false;
    let at = match.index;
    for (; at < input.length; at++) {
      const ch = input[at];
      if (quote) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') quote = false;
      } else if (ch === '"') quote = true;
      else if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']');
      else if (ch === '}' || ch === ']') {
        if (stack.pop() !== ch || !stack.length) { at++; break; }
      }
    }
    start.lastIndex = at;
    current = at;
  }
}

function removeLinkDestinations(input: string): string {
  const start = /!?\[([^\]\r\n]*)\][ \t]*\(/gu;
  let result = '';
  let previous = 0;
  for (;;) {
    const match = start.exec(input);
    if (!match) return result + input.slice(previous);
    result += input.slice(previous, match.index) + (match[1] ?? '');
    let depth = 1;
    let at = start.lastIndex;
    for (; at < input.length && depth; at++) {
      const ch = input[at];
      if (ch === '\\') at++;
      else if (ch === '(') depth++;
      else if (ch === ')') depth--;
    }
    previous = Math.min(at, input.length);
    start.lastIndex = previous;
  }
}

function cleanMarkup(source: string): string {
  return removeLinkDestinations(removeJson(removeFences(source.slice(0, inputLimit))
    // Internal envelopes are not narration, even if an invalid reply rendered as a fallback.
    .split(/\bMINIMA_(?:KG|BOARD|VOICE|NARRATION)_[A-Z0-9_]+\b/iu, 1)[0] ?? ''))
    .replace(/<!--[\s\S]*?(?:-->|$)/gu, ' ')
    .replace(/<\s*(svg|script|style|math|iframe|code|pre|template|hidden|memory)(?:\s[^<>]*)?>[\s\S]*?(?:<\s*\/\s*\1\s*>|$)/giu, ' ')
    .replace(/<https?:\/\/[^|>\s]+\|([^>]+)>/giu, '$1')
    .replace(/<([a-z][a-z\d:-]*)\b[^<>]*\s(?:hidden|inert|data-private|aria-hidden\s*=\s*["']?true["']?)(?=[\s=>]|$)[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)/giu, ' ')
    .replace(/<\/?[a-z][a-z\d:-]*(?:\s[^<>]*)?\/?>/giu, ' ')

    .replace(/!?\[([^\]\n]+)\]\[[^\]\n]*\]/gu, '$1')
    .replace(/^ {0,3}\[[^\]\n]+\]:[^\n]*$/gmu, ' ')
    .replace(/(?:https?:\/\/|www\.)[^\s<>]+/giu, ' ')
    .replace(/`+[^\n]*?`+/gu, ' ')
    .replace(/`+[^ \r\n]*/gu, ' ')
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/gmu, '')
    .replace(/\*\*|__|~~/gu, '')
    .replace(/(^|\s)([*_])([^\n]+?)\2(?=\s|[.,!?;:]|$)/gu, '$1$3');
}

function convertMath(input: string): string {
  return input
    .replace(/\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|(?<!\\)\$([^$\r\n]+?)\$/gu,
      (_, a?: string, b?: string, c?: string, d?: string) => mathText(a ?? b ?? c ?? d ?? '') ?? ' ')
    .replace(/\$\$[\s\S]*$|\\\[[\s\S]*$|\\\([\s\S]*$/gu, ' ')
    // Outside delimited math preserve prose; convert small recognized inline notations.
    .replace(/(?:\b[A-Z][a-z]?(?:[₀₁₂₃₄₅₆₇₈₉]+|[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+)(?:[A-Z][a-z]?(?:[₀₁₂₃₄₅₆₇₈₉]+|[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+)?)*)|\b[\p{L}\d][⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/gu,
      term => mathText(term) ?? ' ')
    .replace(/\b[fgh][′']\(([^()\n]{1,64})\)/gu, term => mathText(term) ?? ' ')
    .replace(/\\[A-Za-z]+(?:\[[^\]\r\n]*\])?(?:\{[^{}\r\n]*\})*/gu, term => mathText(term) ?? ' ')
    .replace(/[a-zA-Z0-9]+(?:\^\{?[\p{L}\d+-]+\}?|_\{?[\p{L}\d]+\}?)+/gu, term => mathText(term) ?? ' ')
    .replace(/(?:^|\n)\s*[Mm]\d[\d .,+-]*(?:[MLHVCSQTAZmlhvcsqtaz][\d .,+-]+)+\s*(?=\n|$)/gu, ' ')
    .replace(/[\\{}_^]/gu, ' ')
    .replace(/[<>±×÷=→⇒≈≤≥≠∞]/gu, ch => ' ' + SYMBOLS[ch] + ' ');
}

/** Turn a visible text block into speakable plain text; never interpret code. */
export function spokenText(input: string): string {
  const clean = cleanMarkup(input)
    .replace(/&(nbsp|amp|lt|gt|quot|apos|#39);/giu, (_, name: string) => (
      { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" }[name.toLowerCase()] ?? ' '
    ));
  // If a decoded entity introduced markup, trim it before speaking.
  return tidy(convertMath(cleanMarkup(clean)).replace(/[\p{Cc}\u200B\u202A-\u202E\u2066-\u2069]/gu, ' '));
}

function splitSpeech(text: string, limit: number): string[] {
  const result: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const window = rest.slice(0, limit + 1);
    const phrases = [...window.matchAll(/[.!?;।](?=\s)/gu)];
    const end = phrases.at(-1);
    const boundary = end && end.index >= limit * .48 ? end.index + 1 : window.lastIndexOf(' ');
    const cut = boundary > 0 ? boundary : limit;
    result.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) result.push(rest);
  return result.filter(Boolean);
}

/** Authored teaching takes precedence; fallback only speaks validated visible board content. */
export function planBoardNarration(reply: string, onTeachingRejected?: (issues: TeachingRejection) => void) {
  const parsed = readBoardReply(reply, onTeachingRejected);
  const authored = 'card' in parsed ? parsed.card.teaching : undefined;
  const plan = authored?.map(cue => ({...cue, say: spokenText(cue.say)})).filter(cue => cue.say) ?? [];
  if (plan.length) {
    const dynamic = 'card' in parsed && plan.length===authored?.length ? parsed.card.dynamic : undefined;
    return {mode:'teaching' as const, cues:plan, ...(dynamic ? {dynamic} : {})};
  }
  if (authored?.length) onTeachingRejected?.([{path:'teaching.say',code:'no_speakable_text'}]);
  return {mode:'fallback' as const, cues:fallbackNarration(reply).map(step => ({
    say:step.text, reveal:step.key ? [step.key] : [], highlight:step.key ? [step.key] : [], scene:undefined,
  }))};
}

/** Only the board's visible regions can contribute; no raw transport fields are read. */
export function fallbackNarration(reply: string): NarrationStep[] {
  const parsed = readBoardReply(reply);
  if ('text' in parsed) return splitSpeech(spokenText(parsed.text), 1000).slice(0, 10).map(text => ({ text }));
  const board = parsed.card;
  const title = spokenText([board.title, board.accent].filter(Boolean).join(' '));
  const blocks = board.blocks.flatMap((block, index) => {
    const text = block.type === 'prose' ? spokenText(block.text) : [mathText(block.latex), spokenText(block.caption ?? '')].filter(Boolean).join('. ');
    return splitSpeech(text, 1000).map(part => ({ text: part, key: 'block-' + index }));
  });
  const notes = splitSpeech(board.notes?.map(note => spokenText(note.title) + '. ' + spokenText(note.text))
    .filter(note => /[\p{L}\p{N}]/u.test(note)).join('. ') ?? '', 1000).map(text => ({ text, key: 'notes' }));
  const visual = splitSpeech(spokenText([board.diagram?.alt, board.diagram?.caption, board.interactive?.alt, board.interactive?.caption]
    .filter(Boolean).join('. ')), 1000)[0] ?? '';
  const regions = [...(title ? [{ text: title, key: 'title' }] : []), ...blocks, ...notes, ...(visual ? [{ text: visual, key: 'visual' }] : [])];
  // In long boards retain at least one entry for each visible auxiliary region
  // rather than dropping all diagram narration after a screen full of prose.
  if (regions.length <= 10) return regions;
  const needed = Number(Boolean(title)) + Number(Boolean(notes.length)) + Number(Boolean(visual));
  return [
    ...(title ? [{ text: title, key: 'title' }] : []),
    ...blocks.slice(0, 10 - needed),
    ...notes.slice(0, 1),
    ...(visual ? [{ text: visual, key: 'visual' }] : []),
  ];
}
