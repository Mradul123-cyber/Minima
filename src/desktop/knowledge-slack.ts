import type { VoiceDirective } from '../core/pilot-voice';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { decodeSlackText, PILOT_PROMPT_MAX, PILOT_RESPONSE, readBoardReply } from '../core/ask-dot-board';
import type { SlackTarget } from '../core/ask-dot';
import { memoryOpsSchema, memorySearchSchema } from '../core/knowledge-memory';
import type { MemoryEntry, MemoryOp, MemoryResult, MemorySearch } from '../core/knowledge-memory';
import { SlackError } from './slack-api';
import type { SlackApi } from './slack-api';

const REQUEST = 'MINIMA_KG_REQUEST_V1';
const SEARCH = 'MINIMA_KG_SEARCH_V1';
const CONTEXT = 'MINIMA_KG_CONTEXT_V1';
const FINAL = 'MINIMA_KG_FINAL_V1';
const MAX_SEARCHES = 2;
const MAX_WIRE = 3600;
const MAX_CONTROL = 12_000;
const POLL_DELAY = 3500;
const timestamp = /^\d{9,12}\.\d{6}$/;
const safeQueryId = /^[a-zA-Z0-9_.-]{1,48}$/;
const hasControlMarker = (text: string) => /\bMINIMA_KG_[A-Z0-9_]+/u.test(text);
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const escapeSlack = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const numericTs = (raw: string) => BigInt(raw.replace('.', ''));
const only = (value: Record<string, unknown>, attrs: string[]) => Object.keys(value).every(k => attrs.includes(k));

export type ActivitySummaryPeriod = 'today' | 'week';
export interface ActivitySummary {
  period: ActivitySummaryPeriod;
  observedMinutes: number;
  productiveMinutes: number;
  distractingMinutes: number;
  neutralMinutes: number;
  uncertainMinutes: number;
  confirmedFocusMinutes: number;
  switches: number;
}

/** Copy only coarse metrics. Never serialize a caller's activity object directly. */
function coarseActivity(period: ActivitySummaryPeriod, raw: unknown): ActivitySummary | undefined {
  if (!record(raw)) return;
  const max = period === 'today' ? 1440 : 10_080;
  const { observedMinutes, productiveMinutes, distractingMinutes, neutralMinutes, uncertainMinutes, confirmedFocusMinutes, switches } = raw;
  const minutes = (value: unknown): value is number => typeof value === 'number'
    && Number.isFinite(value) && value >= 0 && value <= max;
  if (!minutes(observedMinutes) || !minutes(productiveMinutes) || !minutes(distractingMinutes)
    || !minutes(neutralMinutes) || !minutes(uncertainMinutes) || !minutes(confirmedFocusMinutes)
    || typeof switches !== 'number' || !Number.isSafeInteger(switches) || switches < 0 || switches > 1_000_000) return;
  return { period, observedMinutes: Math.round(observedMinutes), productiveMinutes: Math.round(productiveMinutes),
    distractingMinutes: Math.round(distractingMinutes), neutralMinutes: Math.round(neutralMinutes),
    uncertainMinutes: Math.round(uncertainMinutes), confirmedFocusMinutes: Math.round(confirmedFocusMinutes), switches };
}

export interface SlackMemoryAdapter {
  /** Only supply for the expressly authorized turn. The callback must recheck current permission. */
  activitySummary?(period: ActivitySummaryPeriod): unknown;
  verifyPrivate(signal: AbortSignal): Promise<void>;
  profile(): MemoryEntry[];
  search(filter: MemorySearch): MemoryResult;
  apply(replayKey: string, ops: MemoryOp[]): void;
}

function compact(entries: MemoryEntry[], limit: number, max: number, includeEvidence = false) {
  const chosen: { id: string; folderId: string; text: string; tags: string[]; observations?: string[] }[] = [];
  for (const e of entries.slice(0, limit)) {
    const observations = includeEvidence ? e.observations.slice(-2).map(note => note.slice(0, 105)) : [];
    const next = {
      id: e.id, folderId: e.folderId, text: e.text.slice(0, 230), tags: e.tags.slice(0, 5).map(t => t.slice(0, 60)),
      ...(observations.length ? {observations} : {}),
    };
    if (JSON.stringify([...chosen, next]).length <= max) chosen.push(next);
  }
  return chosen;
}

function envelope(marker: string, payload: Record<string, unknown>) {
  return marker + '\n' + JSON.stringify(payload);
}

async function post(api: SlackApi, channel: string, token: string, payload: string, signal: AbortSignal, root?: string) {
  signal.throwIfAborted();
  const text = escapeSlack(payload);
  let data: Awaited<ReturnType<SlackApi>>;
  try {
    data = await api('chat.postMessage', {
      channel, text, mrkdwn: 'false', link_names: 'false', unfurl_links: 'false', unfurl_media: 'false',
      ...(root ? { thread_ts: root } : {}),
    }, token, signal);
  } catch (error) {
    // Slack might have accepted a write whose acknowledgement never arrived. Do not replay writes.
    if (error instanceof SlackError && error.code === 'network') throw new SlackError('delivery_unknown');
    throw error;
  }
  if (data.channel !== channel || typeof data.ts !== 'string' || !timestamp.test(data.ts)
    || (root && numericTs(data.ts) <= numericTs(root))) throw new SlackError('delivery_unknown');
  return data.ts;
}

function replyText(raw: string) {
  let body = decodeSlackText(raw).trim();
  const fence = String.fromCharCode(96).repeat(3);
  if (body.startsWith(fence) && body.endsWith(fence) && body.length >= 6)
    body = body.slice(3, -3).trim().replace(/^(?:json|text)\s+/i, '');
  return body;
}

function parse(body: string, marker: string) {
  if (body.length > MAX_CONTROL || !body.startsWith(marker) || !/^\s/u.test(body.slice(marker.length))) return;
  try {
    const value: unknown = JSON.parse(body.slice(marker.length).trim());
    if (record(value)) return value;
  } catch { /* Drop invalid control envelopes. */ }
}

function cleanReply(item: unknown, target: SlackTarget, channel: string, root: string): item is Record<string, unknown> & {ts: string; text: string} {
  if (!record(item)) return false;
  const { ts, text, thread_ts, user, team, team_id, channel: messageChannel, subtype, hidden, edited, files } = item;
  return user === target.dotId && thread_ts === root && (!messageChannel || messageChannel === channel)
    && (!team || team === target.teamId) && (!team_id || team_id === target.teamId)
    && (!subtype || subtype === 'bot_message') && !hidden && !edited
    && (files === undefined || (Array.isArray(files) && !files.length))
    && (item.attachments === undefined || (Array.isArray(item.attachments) && !item.attachments.length))
    && typeof ts === 'string' && timestamp.test(ts) && numericTs(ts) > numericTs(root)
    && typeof text === 'string' && text.length <= 40_000 && Boolean(text.trim());
}

function renderFinal(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const plain = value.trim();
    if (plain && plain.length <= 3800 && !hasControlMarker(replyText(plain))) return escapeSlack(plain);
    return;
  }
  if (!record(value)) return;
  const wire = escapeSlack(PILOT_RESPONSE + JSON.stringify(value));
  return 'card' in readBoardReply(wire) ? wire : undefined;
}

export async function askSlackMemory(
  api: SlackApi, target: SlackTarget, token: string, prompt: string, previous: string | undefined, firstTurn: boolean,
  mem: SlackMemoryAdapter, signal: AbortSignal,
  wait: (ms: number, stop: AbortSignal) => Promise<void> = (ms, stop) => sleep(ms, undefined, { signal: stop }),
  teaching?: VoiceDirective,
): Promise<string> {
  const channel = target.pilotChannelId;
  if (!channel || !/^[CG][A-Z0-9]{8,20}$/.test(channel) || target.dotId === target.ownerId)
    throw new SlackError('private_channel_required');
  const question = typeof prompt === 'string' ? prompt.trim() : '';
  if (!question || question.length > PILOT_PROMPT_MAX) throw new SlackError('bad_prompt');
  signal.throwIfAborted();
  const rid = randomUUID();
  const request: Record<string, unknown> = { rid, question };
  if (firstTurn) {
    const profile = compact(mem.profile().filter(entry => entry.folderId.startsWith('global.')), 5, 750);
    if (profile.length) request.profile = profile;
  }
  if (typeof previous === 'string' && previous.trim()) request.context = previous.trim().slice(0, 330);
  if (teaching) request.teaching = teaching;
  if (mem.activitySummary) request.activitySummary = true;
  if (envelope(REQUEST, request).length > MAX_WIRE) delete request.context;
  if (envelope(REQUEST, request).length > MAX_WIRE) delete request.profile;
  const wire = envelope(REQUEST, request);
  if (wire.length > MAX_WIRE) throw new SlackError('bad_prompt');
  await mem.verifyPrivate(signal);
  const root = await post(api, channel, token, wire, signal);
  const replied = new Set<string>();
  let activityTried = false;
  let oldest = root;
  let cursor = '';
  let delay = POLL_DELAY;

  for (let i = 0; i < 56; i++) {
    await wait(delay, signal);
    signal.throwIfAborted();
    delay = POLL_DELAY;
    let page: Awaited<ReturnType<SlackApi>>;
    try {
      page = await api('conversations.replies', {
        channel, ts: root, oldest, inclusive: 'false', limit: '15', ...(cursor ? { cursor } : {}),
      }, token, signal);
    } catch (error) {
      if (error instanceof SlackError && error.code === 'rate_limited') delay = Math.max(POLL_DELAY, error.waitMs);
      else if (!(error instanceof SlackError) || error.code !== 'network') throw error;
      continue;
    }
    const messages: unknown[] = Array.isArray(page.messages) ? page.messages : [];
    for (const item of messages) {
      signal.throwIfAborted();
      if (!cleanReply(item, target, channel, root)) continue;
      const raw = item.text;
      const body = replyText(raw);
      if (!body.startsWith('MINIMA_KG_')) {
        if (!hasControlMarker(body)) return raw;
        continue;
      }
      if (body.startsWith(SEARCH)) {
        const value = parse(body, SEARCH);
        if (!value || value.rid !== rid || !only(value, ['rid', 'qid', 'filter'])
          || typeof value.qid !== 'string' || !safeQueryId.test(value.qid)
          || replied.has(value.qid) || replied.size >= MAX_SEARCHES) continue;
        const activityFilter = value.filter;
        if (record(activityFilter) && 'activity' in activityFilter) {
          if (!only(activityFilter, ['activity']) || activityTried
            || (activityFilter.activity !== 'today' && activityFilter.activity !== 'week')) continue;
          activityTried = true;
          replied.add(value.qid);
          if (replied.size > 1) await wait(1100, signal);
          await mem.verifyPrivate(signal);
          signal.throwIfAborted();
          let activity: ActivitySummary | undefined;
          try { activity = coarseActivity(activityFilter.activity, mem.activitySummary?.(activityFilter.activity)); }
          catch { /* A local source failure must not reveal any data. */ }
          const context = envelope(CONTEXT, {
            rid, qid: value.qid, matches: [], relatedConcepts: [],
            ...(activity ? {activity} : {activityUnavailable: true}),
          });
          await post(api, channel, token, context, signal, root);
          continue;
        }
        const parsed = memorySearchSchema.safeParse(value.filter);
        if (!parsed.success) continue;
        const f = parsed.data;
        if (!(f.concept?.trim() || f.query?.trim() || f.folderId || f.chapterId || (f.folderQuery?.trim().length ?? 0) >= 2)) continue;
        replied.add(value.qid);
        const result = mem.search({ ...f, limit: Math.min(f.limit ?? 4, 4) });
        const matches = compact(result.matches, 4, 680, f.includeEvidence === true);
        const relatedConcepts = result.relatedConcepts.slice(0, 4).map(term => term.slice(0, 42));
        const rows: Record<string, unknown> = { rid, qid: value.qid, matches, relatedConcepts };
        const folders: Array<{id: string; name: string; parentId: string | null}> = [];
        for (const folder of (result.folders ?? []).slice(0, 5)) {
          const next = {id:folder.id, name:folder.name.slice(0,90), parentId:folder.parentId};
          if (JSON.stringify({ ...rows, folders:[...folders, next] }).length <= 1050) folders.push(next);
        }
        if (folders.length) rows.folders = folders;
        const context = envelope(CONTEXT, rows);
        // Slack's channel write limit applies to replies in the same thread too.
        if (replied.size > 1) await wait(1100, signal);
        await mem.verifyPrivate(signal);
        await post(api, channel, token, context, signal, root);
        continue;
      }
      if (!body.startsWith(FINAL)) continue;
      const value = parse(body, FINAL);
      if (!value || value.rid !== rid || !only(value, ['rid', 'board', 'ops'])) continue;
      const final = renderFinal(value.board);
      if (!final) continue;
      const ops = memoryOpsSchema.safeParse(value.ops);
      if (ops.success && ops.data.length) {
        await mem.verifyPrivate(signal);
        signal.throwIfAborted();
        try { mem.apply(channel + ':' + root + ':' + rid, ops.data); }
        catch { /* An atomic local mutation failure must not hide the valid teaching board. */ }
      }
      return final;
    }
    const meta = page.response_metadata;
    cursor = record(meta) && typeof meta.next_cursor === 'string' ? meta.next_cursor.slice(0, 1000) : '';
    // Cursor and oldest belong to the same snapshot. Move oldest only when the snapshot is exhausted.
    if (!cursor) for (const item of messages) {
      if (record(item) && typeof item.ts === 'string' && timestamp.test(item.ts)
        && item.thread_ts === root && numericTs(item.ts) > numericTs(oldest)) oldest = item.ts;
    }
  }
  throw new SlackError('reply_timeout');
}
