import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { VoiceRequest } from '../src/core/pilot-voice.js';
import { createPilotVoice, type VoiceSocketFactory } from '../src/desktop/pilot-voice.js';

class MockSocket extends EventEmitter {
  readyState = 0;
  frames: Record<string, unknown>[] = [];
  send(data: string) {
    this.frames.push(JSON.parse(data) as Record<string, unknown>);
  }
  terminate() { this.readyState = 3; }
  open() { this.readyState = 1; this.emit('open'); }
  meta(data: Record<string, unknown>) {
    this.emit('message', Buffer.from(JSON.stringify(data)), false);
  }
  pcm(...values: number[]) { this.emit('message', Buffer.from(values), true); }
  done(sentences: number, cached: number, billed: number, type = 'done') {
    this.meta({ type, segment_id: this.frames[0]?.segment_id, sentences,
      cached_sentences: cached, billed_characters: billed });
  }
}

const request: VoiceRequest = {
  id: 'request', conversationId: 'conversation-1', responseId: 'response-1',
  voice: 'aarav', language: 'auto', text: 'First. Second.',
};

function fixture(t: TestContext) {
  const profile = mkdtempSync(join(tmpdir(), 'minima-voice-'));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const sockets: MockSocket[] = [];
  const factory: VoiceSocketFactory = (url, options) => {
    assert.equal(url, 'wss://api.media.ttscacherouter.dev/v1/stream');
    assert.equal(options.headers.authorization, 'Bearer test-only');
    const socket = new MockSocket();
    sockets.push(socket);
    return socket as unknown as ReturnType<VoiceSocketFactory>;
  };
  const service = createPilotVoice(profile, () => 'test-only', factory);
  const last = () => {
    const socket = sockets.at(-1);
    assert.ok(socket);
    return socket;
  };
  return { profile, sockets, service, last, factory };
}

test('streams aligned PCM, records mixed sources and replays without a key after restart', async (t) => {
  const { profile, sockets, service, last } = fixture(t);
  const chunks: Uint8Array[] = [];
  const run = service.synthesize('owner', request, (chunk) => chunks.push(chunk), new AbortController().signal);
  const socket = last();
  socket.open();
  assert.deepEqual(socket.frames[0], { type: 'start', segment_id: socket.frames[0]?.segment_id,
    provider: 'maya', model: 'maya-2-native', voice: 'Bunty', sample_rate: 24000, format: 'pcm' });
  assert.equal(socket.frames[1]?.text, request.text);
  assert.equal(socket.frames[2]?.type, 'flush');
  socket.meta({ type: 'sentence', index: 0, text: 'First.', source: 'provider' });
  socket.pcm(1);
  socket.pcm(2, 3, 4);
  assert.deepEqual(Buffer.concat(chunks), Buffer.from([1, 2, 3, 4]));
  socket.meta({ type: 'sentence', index: 1, text: 'Second.', source: 'cache' });
  socket.pcm(5, 6);
  socket.done(2, 1, 6);
  assert.deepEqual(await run, { source: 'fresh', duration: 6 / 48000 });
  assert.equal(service.stats('owner').freshChars, 6);
  assert.equal(service.stats('owner').routerChars, 7);
  assert.equal(service.stats('owner').freshUsd, 6 * 0.003 / 1000);
  assert.ok(Math.abs(service.stats('owner').routerUsd - 7 * 0.002 / 1000) < 1e-10);
  const reopened = createPilotVoice(profile, () => undefined, () => assert.fail('unexpected networking'));
  const local: Uint8Array[] = [];
  assert.equal((await reopened.synthesize('owner', request, (chunk) => local.push(chunk), new AbortController().signal)).source, 'local');
  assert.deepEqual(Buffer.concat(local), Buffer.concat(chunks));
  assert.equal(reopened.stats('owner').localReplays, 1);
  assert.equal(reopened.stats('owner').freshChars, 6);
  assert.equal(sockets.length, 1);
  await assert.rejects(reopened.synthesize('other', request, () => undefined, new AbortController().signal), /key/);
});

test('deduplicates a running request and preserves audio until its last conversation is cleared', async (t) => {
  const { sockets, service, last } = fixture(t);
  const a = new AbortController();
  const b = new AbortController();
  const req = { ...request, voice: 'mira', language: 'hi' } as const;
  const one = service.synthesize('owner', req, () => undefined, a.signal);
  const socket = last();
  socket.open();
  assert.equal(socket.frames[0]?.voice, 'Monika');
  assert.equal(socket.frames[0]?.language, 'hi');
  socket.meta({ type: 'sentence', index: 0, source: 'cache', text: 'First. Second.' });
  socket.pcm(1, 2);
  const other = { ...req, conversationId: 'conversation-2', responseId: 'response-2' };
  const twoChunks: Uint8Array[] = [];
  const two = service.synthesize('owner', other, (chunk) => twoChunks.push(chunk), b.signal);
  assert.deepEqual(Buffer.concat(twoChunks), Buffer.from([1, 2]));
  socket.done(1, 1, 0);
  assert.deepEqual(await one, await two);
  assert.equal((await one).source, 'router');
  assert.equal(sockets.length, 1);
  service.clearConversation('owner', req.conversationId);
  assert.equal((await service.synthesize('owner', other, () => undefined, b.signal)).source, 'local');
  service.clearConversation('owner', other.conversationId);
  const next = service.synthesize('owner', req, () => undefined, a.signal);
  assert.equal(sockets.length, 2);
  last().emit('close');
  await assert.rejects(next, /interrupted/);
});

test('does not cache incomplete streams; errors and exhausted credits do not retry', async (t) => {
  const { sockets, service, last } = fixture(t);
  const signal = new AbortController().signal;
  const incomplete = service.synthesize('owner', request, () => undefined, signal);
  last().open();
  last().meta({ type: 'sentence', index: 0, source: 'provider', text: 'First.' });
  last().pcm(1, 2);
  last().emit('close');
  await assert.rejects(incomplete, /interrupted/);
  assert.equal(sockets.length, 1);
  const exhausted = service.synthesize('owner', request, () => undefined, signal);
  last().emit('unexpected-response', undefined, { statusCode: 402, destroy() {} });
  await assert.rejects(exhausted, /credits are exhausted/);
  assert.equal(sockets.length, 2);
  assert.equal(service.stats('owner').failures, 2);
  assert.equal(service.stats('owner').freshChars, 0);
});

test('sends cancellation, records completed billed sentences and never caches canceled audio', async (t) => {
  const { sockets, service, last } = fixture(t);
  const abort = new AbortController();
  const pending = service.synthesize('owner', request, () => undefined, abort.signal);
  const socket = last();
  socket.open();
  socket.meta({ type: 'sentence', index: 0, source: 'provider', text: 'First.' });
  socket.pcm(1, 2);
  abort.abort();
  assert.equal(socket.frames.at(-1)?.type, 'cancel');
  await assert.rejects(pending, { name: 'AbortError' });
  socket.done(1, 0, 6, 'cancelled');
  assert.equal(service.stats('owner').freshChars, 6);
  assert.equal(service.stats('owner').failures, 0);
  const retry = service.synthesize('owner', request, () => undefined, new AbortController().signal);
  assert.equal(sockets.length, 2);
  last().emit('close');
  await assert.rejects(retry, /interrupted/);
});

test('Studio measures and clears only the selected owner’s cached audio',async t=>{
  const {service,last}=fixture(t);
  for(const owner of ['first','second']){
    const run=service.synthesize(owner,request,()=>{},new AbortController().signal);
    const socket=last();
    assert.throws(()=>service.clearCache(owner),/Stop playback/);
    socket.open();
    socket.meta({type:'sentence',index:0,source:'provider',text:request.text});
    socket.pcm(1,2,3,4);
    socket.done(1,0,request.text.length);
    await run;
  }
  assert.equal(service.cacheInfo('first').audioFiles,1);
  assert.ok(service.cacheInfo('first').audioBytes>4);
  service.clearCache('first');
  assert.deepEqual(service.cacheInfo('first'),{audioBytes:0,audioFiles:0});
  assert.equal(service.cacheInfo('second').audioFiles,1);
  assert.equal(service.stats('first').freshChars,request.text.length);
});