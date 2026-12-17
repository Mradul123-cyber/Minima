import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, lstatSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { setImmediate as yieldTask } from 'node:timers/promises';
import WebSocket, { type RawData } from 'ws';
import type { VoiceRequest, VoiceStats } from '../core/pilot-voice.js';

const URL = 'wss://api.media.ttscacherouter.dev/v1/stream';
const MODEL = 'maya-2-native';
const FORMAT = 'pcm';
const SAMPLE_RATE = 24_000;
const BYTES_PER_SECOND = SAMPLE_RATE * 2;
const MAX_AUDIO = BYTES_PER_SECOND * 600;
const CHUNK_BYTES = 32_768;
const FRESH_USD_PER_CHAR = 0.003 / 1000;
const ROUTER_USD_PER_CHAR = 0.002 / 1000;
const VALID_ID = /^[A-Za-z0-9_:.@~-]{1,256}$/;
const CACHE_FILE = /^[0-9a-f]{64}\.json$/;

type AudioSource = 'fresh' | 'router' | 'local';
type Result = { source: AudioSource; duration: number };
type Reference = { conversationId: string; responseId: string };
type Entry = { audio: string; references: Reference[] };
type Listener = {
  ref: Reference; started: number; first: boolean;
  push: (chunk: Uint8Array) => void;
  done: (result: Result) => void;
  fail: (error: Error) => void;
};
type Job = { owner: string; controller: AbortController; listeners: Set<Listener>; chunks: Uint8Array[] };
type SpeechPayload = { model: string; voice: string; language?: 'en' | 'hi'; response_format: 'pcm'; input: string };
type Usage = { fresh: number; router: number };
type SpeechSocket = Pick<WebSocket, 'on' | 'send' | 'terminate' | 'readyState'>;
export type VoiceSocketFactory = (url: string, options: { headers: Record<string, string>; maxPayload: number }) => SpeechSocket;

const emptyStats = (): VoiceStats => ({
  freshChars: 0, routerChars: 0, localReplays: 0, estimatedUsd: 0,
  freshUsd: 0, routerUsd: 0, estimatedLocalSavingsUsd: 0, durationSeconds: 0,
  firstAudioMs: 0, failures: 0,
});
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const abortError = () => new DOMException('Read aloud stopped.', 'AbortError');

function readEntry(path: string): Entry | undefined {
  try {
    if (statSync(path).size > Math.ceil(MAX_AUDIO / 3) * 4 + 600_000) return undefined;
    const value = JSON.parse(readFileSync(path, 'utf8')) as Entry;
    if (typeof value?.audio === 'string' && Array.isArray(value.references)
      && value.references.every((ref) => typeof ref?.conversationId === 'string' && typeof ref?.responseId === 'string')) return value;
  } catch { /* a missing or corrupt entry can be regenerated */ }
  return undefined;
}

function writeAtomic(path: string, value: Entry | VoiceStats) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(value), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
  } finally {
    try { rmSync(temp, { force: true }); } catch { /* preserve the original error */ }
  }
}

function addRef(references: Reference[], ref: Reference) {
  if (!references.some((old) => old.conversationId === ref.conversationId && old.responseId === ref.responseId)) references.push(ref);
}

function voiceError(code?: string | number) {
  if (code === 'insufficient_credits' || code === 402) return new Error('Read aloud credits are exhausted. Locally saved audio can still be replayed.');
  if (code === 'unauthorized' || code === 401 || code === 403) return new Error('The read aloud API key was rejected. Check the voice configuration.');
  if (code === 'provider_rate_limited' || code === 429) return new Error('Read aloud is at capacity. Try again in a moment.');
  if (code === 'provider_timeout' || code === 504) return new Error('The read aloud service timed out. Try again when ready.');
  return new Error('The read aloud service could not finish this request.');
}

function receiveSpeech(
  factory: VoiceSocketFactory, key: string, payload: SpeechPayload, signal: AbortSignal,
  emit: (chunk: Uint8Array) => void, recordCanceled: (usage: Usage) => void,
): Promise<Usage> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const socket = factory(URL, { headers: { authorization: `Bearer ${key}` }, maxPayload: 1_048_576 });
    const segment = randomUUID();
    const sentences: { cachedChars: number; cached: boolean }[] = [];
    let settled = false;
    let canceled = false;
    let sentenceAudio = false;
    let cancelTimeout: ReturnType<typeof setTimeout> | undefined;
    const finish = (error?: Error, usage?: Usage) => {
      if (settled) return;
      settled = true;
      if (cancelTimeout) clearTimeout(cancelTimeout);
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      socket.terminate();
      if (error || !usage) reject(error ?? voiceError());
      else resolve(usage);
    };
    const cancel = () => {
      if (settled) return;
      canceled = true;
      if (socket.readyState !== WebSocket.OPEN) { finish(abortError()); return; }
      try { socket.send(JSON.stringify({ type: 'cancel', segment_id: segment })); }
      catch { finish(abortError()); return; }
      cancelTimeout = setTimeout(() => finish(abortError()), 1000);
    };
    const timeout = setTimeout(() => finish(new Error('Read aloud timed out before completion.')), 120_000);
    signal.addEventListener('abort', cancel, { once: true });
    socket.on('open', () => {
      try {
        socket.send(JSON.stringify({
          type: 'start', segment_id: segment, provider: 'maya', model: payload.model,
          voice: payload.voice, language: payload.language, sample_rate: SAMPLE_RATE, format: payload.response_format,
        }));
        // Send narration in bounded WebSocket messages even when JSON escaping expands it.
        let text = '';
        for (const character of payload.input) {
          text += character;
          if (text.length >= 4000) {
            socket.send(JSON.stringify({ type: 'text', segment_id: segment, text }));
            text = '';
          }
        }
        if (text) socket.send(JSON.stringify({ type: 'text', segment_id: segment, text }));
        socket.send(JSON.stringify({ type: 'flush', segment_id: segment }));
      } catch { finish(voiceError()); }
    });
    const interrupted = () => canceled
      ? abortError()
      : new Error('The read aloud audio was interrupted before completion.');
    socket.on('unexpected-response', (_req: unknown, response: IncomingMessage) => {
      // Do not consume/log or expose any error body or credentials.
      response.destroy();
      finish(voiceError(response.statusCode));
    });
    socket.on('error', () => finish(interrupted()));
    socket.on('close', () => finish(interrupted()));
    socket.on('message', (data: RawData, binary: boolean) => {
      if (settled) return;
      try {
        const bytes = Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data);
        if (binary) {
          if (canceled || !bytes.length) return;
          if (sentences.length === 0) throw new Error('Read aloud received audio without a sentence.');
          sentenceAudio = true;
          emit(bytes);
          return;
        }
        const event = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
        if (event.type === 'sentence') {
          if ((!canceled && sentences.length > 0 && !sentenceAudio)
            || event.index !== sentences.length || typeof event.text !== 'string'
            || (event.source !== 'cache' && event.source !== 'provider')) {
            throw new Error('Read aloud received invalid sentence metadata.');
          }
          sentences.push({ cached: event.source === 'cache', cachedChars: event.source === 'cache' ? [...event.text].length : 0 });
          sentenceAudio = false;
        } else if (event.type === 'done' || event.type === 'cancelled') {
          const count = event.sentences;
          const billed = event.billed_characters;
          if (event.segment_id !== segment || typeof count !== 'number' || !Number.isSafeInteger(count)
            || count < 0 || count > sentences.length || typeof billed !== 'number'
            || !Number.isSafeInteger(billed) || billed < 0) {
            throw new Error('Read aloud received invalid completion metadata.');
          }
          const completed = sentences.slice(0, count);
          if (event.cached_sentences !== completed.filter((sentence) => sentence.cached).length) {
            throw new Error('Read aloud received inconsistent cache metadata.');
          }
          const usage = { fresh: billed, router: completed.reduce((sum, sentence) => sum + sentence.cachedChars, 0) };
          if (canceled || event.type === 'cancelled') {
            recordCanceled(usage);
            finish(abortError());
          } else if (!sentenceAudio || count !== sentences.length) {
            throw new Error('The read aloud audio was incomplete.');
          } else {
            finish(undefined, usage);
          }
        } else if (event.type === 'error' && (event.segment_id === segment || event.segment_id === null)) {
          finish(voiceError(typeof event.code === 'string' ? event.code : undefined));
        }
      } catch (error) {
        finish(error instanceof Error ? error : voiceError());
      }
    });
  });
}

export function createPilotVoice(
  profile: string, getKey: () => string | undefined,
  factory: VoiceSocketFactory = (url, options) => new WebSocket(url, options),
) {
  const inflight = new Map<string, Job>();
  const measurements = new Map<string, VoiceStats>();
  const replays = new Set<{ owner: string; conversationId: string; canceled: boolean }>();
  const storage = (owner: string) => join(profile, 'pilot-voice-v1', digest(owner));
  const statsPath = (owner: string) => join(storage(owner), 'usage.json');

  function getStats(owner: string): VoiceStats {
    const existing = measurements.get(owner);
    if (existing) return existing;
    const value = emptyStats();
    try {
      const file = statsPath(owner);
      if (statSync(file).size <= 8192) {
        const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<VoiceStats>;
        for (const key of Object.keys(value) as (keyof VoiceStats)[]) {
          const number = parsed?.[key];
          if (typeof number === 'number' && Number.isFinite(number) && number >= 0) value[key] = number;
        }
      }
    } catch { /* a new profile starts with zero usage */ }
    measurements.set(owner, value);
    return value;
  }

  function saveStats(owner: string, update: (value: VoiceStats) => void) {
    const value = getStats(owner);
    update(value);
    try {
      mkdirSync(storage(owner), { recursive: true, mode: 0o700 });
      writeAtomic(statsPath(owner), value);
    } catch { /* usage stays available in memory on disk failure */ }
  }

  function emit(owner: string, listener: Listener, chunk: Uint8Array) {
    if (!listener.first) {
      listener.first = true;
      getStats(owner).firstAudioMs = Math.max(0, Math.round(performance.now() - listener.started));
    }
    try { listener.push(chunk.slice()); } catch { listener.fail(new Error('Read aloud playback could not receive audio.')); }
  }

  function recordUsage(owner: string, usage: Usage, duration = 0) {
    saveStats(owner, (stats) => {
      stats.freshChars += usage.fresh;
      stats.routerChars += usage.router;
      stats.freshUsd += usage.fresh * FRESH_USD_PER_CHAR;
      stats.routerUsd += usage.router * ROUTER_USD_PER_CHAR;
      stats.estimatedUsd = stats.freshUsd + stats.routerUsd;
      stats.durationSeconds += duration;
    });
  }

  async function network(owner: string, key: string, path: string, payload: SpeechPayload, job: Job) {
    let bytes = 0;
    let carry: number | undefined;
    const signal = job.controller.signal;
    try {
      const usage = await receiveSpeech(factory, key, payload, signal, (value) => {
        bytes += value.byteLength;
        if (bytes > MAX_AUDIO) throw new Error('Read aloud audio was too long.');
        for (let start = 0; start < value.byteLength; start += CHUNK_BYTES) {
          const body = value.subarray(start, start + CHUNK_BYTES);
          const available = body.byteLength + (carry === undefined ? 0 : 1);
          const chunk = new Uint8Array(available - available % 2);
          let offset = 0;
          if (carry !== undefined) chunk[offset++] = carry;
          chunk.set(body.subarray(0, chunk.length - offset), offset);
          carry = available % 2 ? body.at(-1) : undefined;
          if (chunk.length === 0) continue;
          job.chunks.push(chunk);
          for (const listener of job.listeners) emit(owner, listener, chunk);
          if (signal.aborted) break;
        }
      }, (usage) => recordUsage(owner, usage));
      if (bytes === 0 || carry !== undefined) throw new Error('The read aloud audio was incomplete or invalid.');
      const duration = bytes / BYTES_PER_SECOND;
      recordUsage(owner, usage, duration);
      signal.throwIfAborted();
      const references: Reference[] = [];
      for (const { ref } of job.listeners) addRef(references, ref);
      if (references.length > 0) {
        try {
          mkdirSync(storage(owner), { recursive: true, mode: 0o700 });
          writeAtomic(path, { references, audio: Buffer.concat(job.chunks, bytes).toString('base64') });
        } catch { /* valid audio can still play without an available cache */ }
      }
      const source = usage.fresh === 0 && usage.router > 0 ? 'router' : 'fresh';
      for (const listener of job.listeners) listener.done({ source, duration });
    } catch (error) {
      if (!signal.aborted) saveStats(owner, (stats) => { stats.failures++; });
      const failure = error instanceof Error ? error : voiceError();
      for (const listener of job.listeners) listener.fail(failure);
    } finally {
      if (inflight.get(path) === job) inflight.delete(path);
    }
  }

  async function synthesize(owner: string, req: VoiceRequest, onChunk: (chunk: Uint8Array) => void, signal: AbortSignal): Promise<Result> {
    signal.throwIfAborted();
    if (typeof owner !== 'string' || !owner.trim() || owner.length > 256 || !req
      || ![req.id, req.conversationId, req.responseId].every((id) => typeof id === 'string' && VALID_ID.test(id))
      || (req.voice !== 'aarav' && req.voice !== 'mira')
      || !['auto', 'en', 'hi', 'hinglish'].includes(req.language)
      || typeof req.text !== 'string') {
      throw new Error('Invalid read aloud request.');
    }
    const input = req.text.trim();
    if (input.length > 40_000) throw new Error('This answer is too long to read aloud.');
    const chars = [...input].length;
    const language = req.language === 'en' || req.language === 'hi' ? req.language : undefined;
    const voice = req.voice === 'aarav' ? 'Bunty' : 'Monika';
    const payload: SpeechPayload = { model: MODEL, voice, language, response_format: FORMAT, input };
    const json = JSON.stringify(payload);
    if (!chars || chars > 20_000 || Buffer.byteLength(json) > 60_000) {
      throw new Error(chars ? 'This answer is too long to read aloud.' : 'There is no text to read aloud.');
    }
    const ref = { conversationId: req.conversationId, responseId: req.responseId };
    const started = performance.now();
    const path = join(storage(owner), `${digest(json)}.json`);
    const entry = readEntry(path);
    if (entry) {
      const pcm = Buffer.from(entry.audio, 'base64');
      if (pcm.length > 0 && pcm.length <= MAX_AUDIO && pcm.length % 2 === 0) {
        const replay = { owner, conversationId: req.conversationId, canceled: false };
        replays.add(replay);
        try {
          for (let offset = 0; offset < pcm.length; offset += CHUNK_BYTES) {
            signal.throwIfAborted();
            if (replay.canceled) throw abortError();
            if (offset === 0) getStats(owner).firstAudioMs = Math.max(0, Math.round(performance.now() - started));
            onChunk(Uint8Array.from(pcm.subarray(offset, offset + CHUNK_BYTES)));
            if ((offset / CHUNK_BYTES) % 8 === 7) await yieldTask();
          }
          signal.throwIfAborted();
          if (replay.canceled) throw abortError();
          const current = readEntry(path);
          if (current) {
            addRef(current.references, ref);
            try { writeAtomic(path, current); } catch { /* audio was still delivered */ }
          } else {
            // Another conversation may have cleared the old reference during replay.
            try { writeAtomic(path, { audio: entry.audio, references: [ref] }); } catch { /* cache optional */ }
          }
          const duration = pcm.length / BYTES_PER_SECOND;
          saveStats(owner, (stats) => {
            stats.localReplays++;
            stats.durationSeconds += duration;
            stats.estimatedLocalSavingsUsd += chars * ROUTER_USD_PER_CHAR;
          });
          return { source: 'local', duration };
        } finally {
          replays.delete(replay);
        }
      }
    }

    let job = inflight.get(path);
    const existingJob = job && !job.controller.signal.aborted;
    let key: string | undefined;
    if (!existingJob) {
      key = getKey()?.trim();
      if (!key) throw new Error('Read aloud needs a TTS Cache Router key in Minima’s voice configuration.');
      if (inflight.size >= 4 && !inflight.has(path)) throw new Error('Too many read aloud requests are already running.');
      job = { owner, controller: new AbortController(), listeners: new Set(), chunks: [] };
      inflight.set(path, job);
    }
    if (!job) throw new Error('Could not start read aloud.');
    const active = job;
    const result = new Promise<Result>((resolve, reject) => {
      const detach = () => {
        signal.removeEventListener('abort', stop);
        active.listeners.delete(listener);
      };
      const stop = () => listener.fail(abortError());
      const listener: Listener = {
        ref, started, first: false, push: onChunk,
        done(value) { detach(); resolve(value); },
        fail(error) {
          detach();
          if (active.listeners.size === 0) active.controller.abort();
          reject(error);
        },
      };
      signal.addEventListener('abort', stop, { once: true });
      active.listeners.add(listener);
      if (signal.aborted) stop();
      for (const chunk of active.chunks) {
        if (!active.listeners.has(listener)) break;
        emit(owner, listener, chunk);
      }
    });
    if (key) void network(owner, key, path, payload, active);
    return result;
  }

  function clearConversation(owner: string, conversationId: string) {
    for (const replay of replays) {
      if (replay.owner === owner && replay.conversationId === conversationId) replay.canceled = true;
    }
    for (const job of inflight.values()) {
      if (job.owner === owner) {
        for (const listener of job.listeners) {
          if (listener.ref.conversationId === conversationId) listener.fail(abortError());
        }
      }
    }
    const directory = storage(owner);
    let files: string[];
    try { files = readdirSync(directory); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const file of files) {
      if (!CACHE_FILE.test(file)) continue;
      const path = join(directory, file);
      const entry = readEntry(path);
      if (!entry) { rmSync(path, { force: true }); continue; }
      const references = entry.references.filter((ref) => ref.conversationId !== conversationId);
      if (references.length === entry.references.length) continue;
      if (references.length === 0) rmSync(path, { force: true });
      else writeAtomic(path, { ...entry, references });
    }
  }

  function cacheFiles(owner:string) {
    const directory=storage(owner);
    try {return readdirSync(directory,{withFileTypes:true}).filter(file=>file.isFile()&&CACHE_FILE.test(file.name)).map(file=>join(directory,file.name));}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return [];throw error;}
  }
  function cacheInfo(owner:string) {
    let audioBytes=0,audioFiles=0;
    for(const path of cacheFiles(owner)) {
      try {const item=lstatSync(path);if(item.isFile()){audioBytes+=item.size;audioFiles++;}}
      catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    }
    return {audioBytes,audioFiles};
  }
  function clearCache(owner:string) {
    if([...inflight.values()].some(job=>job.owner===owner)||[...replays].some(replay=>replay.owner===owner))throw Error('Stop playback first.');
    for(const path of cacheFiles(owner))rmSync(path,{force:true});
  }
  return {
    synthesize,
    clearConversation,
    cacheInfo,
    clearCache,
    stats: (owner: string): VoiceStats => ({ ...getStats(owner) }),
  };
}
