import type { FormEvent } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import type { VoicePrefs, VoiceRequest, VoiceStats } from '../core/pilot-voice';
import './ask-dot-voice.css';

const SPEECH_RATE = 24_000;
const MAX_SEGMENT_BYTES = SPEECH_RATE * 2 * 180;
const PCM_BATCH = 4096;
const finalEventGraceMs = 110;
const previewConversation = '00000000-0000-4000-8000-000000000050';
const previewResponse = '00000000-0000-4000-8000-000000000051';
const previews: Record<VoicePrefs['language'], string> = {
  auto: 'Hi, I am your Minima study voice. Let us work through one idea at a time.',
  en: 'Hi, I am your Minima study voice. Let us work through one idea at a time.',
  hi: 'नमस्ते! मैं मिनिमा से हूँ। चलिए, एक बार में एक विचार समझते हैं।',
  hinglish: 'नमस्ते! Let us understand this idea step by step.',
};

type Step = { text: string; key?: string };
type Identity = { conversationId: string; responseId: string };
type Segment = {
  id: string; buffers: Float32Array[]; parts: Uint8Array[]; received: number;
  pending: number; doneAt?: number; error?: string; end?: number; begins?: number;
  announced: boolean; produced: boolean;
};
type Playback = {
  release: () => void;
  stop: () => void;
};

function makeSegment(): Segment {
  return { id: crypto.randomUUID(), buffers: [], parts: [], received: 0, pending: 0, announced: false, produced: false };
}

function collect(segment: Segment, chunk: Uint8Array) {
  if (chunk.byteLength === 0) return;
  segment.received += chunk.byteLength;
  if (segment.received > MAX_SEGMENT_BYTES) {
    segment.error = 'This segment is too long to play safely.';
    return;
  }
  segment.parts.push(chunk.slice());
  segment.pending += chunk.byteLength;
}

// Concatenation happens before reading signed LE samples. An odd boundary may
// split a sample across IPC events, so keep its first byte for the next batch.
function decode(segment: Segment) {
  const even = segment.pending - (segment.pending % 2);
  if (!even) return;
  const bytes = new Uint8Array(segment.pending);
  let at = 0;
  for (const part of segment.parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(even / 2);
  for (let i = 0; i < samples.length; i += 1) samples[i] = view.getInt16(i * 2, true) / 32768;
  segment.buffers.push(samples);
  segment.parts = even < at ? [bytes.slice(even)] : [];
  segment.pending = at - even;
}

function voiceError(message: unknown, otherwise: string) {
  if (typeof message !== 'string') return otherwise;
  const clean = message.replace(/[\r\n\t]+/g, ' ').trim();
  return clean ? clean.slice(0, 240) : otherwise;
}

export function usePilotSpeech(prefs: VoicePrefs) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const output = useRef<AudioContext | null>(null);
  const current = useRef<Playback | null>(null);

  function unlock() {
    try {
      const context = output.current ?? new AudioContext();
      output.current = context;
      if (context.state !== 'running') void context.resume().catch(() => {});
    } catch { /* Present a useful error if the user actually tries to play. */ }
  }

  useEffect(() => () => {
    current.current?.release();
    const context = output.current;
    output.current = null;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }, []);

  function stop() { current.current?.stop(); }

  function start(
    steps: Step[], identity: Identity, voice: VoicePrefs['voice'],
    onStep?: (key: string | undefined) => void,
  ): Promise<void> {
    stop();
    const segments = steps.filter(step => step.text.trim());
    setError('');
    if (segments.length === 0) return Promise.resolve();
    const bridge = window.minimaAskDot;
    if (!bridge?.VoiceSynthesize || !bridge.OnVoiceChunk || !bridge.VoiceCancel) {
      setError('Voice is not available in this Minima build.');
      return Promise.resolve();
    }
    unlock();
    const audio = output.current;
    if (!audio) {
      setError('Audio playback is not available on this device.');
      return Promise.resolve();
    }
    const rate = Number.isFinite(prefs.speed) ? Math.min(2, Math.max(0.5, prefs.speed)) : 1;
    setBusy(true);
    return new Promise(resolve => {
      let stopped = false;
      let index = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let unsubscribe: (() => void) | undefined;
      const outputs = new Set<AudioBufferSourceNode>();
      const pending = new Map<number, Segment>();
      const starting = performance.now();
      const run: Playback = {
        release: () => finish(undefined, false),
        stop: () => finish(undefined, true),
      };

      function announce(key?: string) {
        try { onStep?.(key); } catch { /* A UI callback cannot interrupt playback. */ }
      }

      function finish(message: string | undefined, notify: boolean) {
        if (stopped) return;
        stopped = true;
        clearTimeout(timer);
        unsubscribe?.();
        for (const source of outputs) {
          source.onended = null;
          try { source.stop(); } catch { /* A completed source needs no stop. */ }
          source.disconnect();
        }
        outputs.clear();
        for (const segment of pending.values()) {
          if (segment.doneAt === undefined) void bridge.VoiceCancel(segment.id).catch(() => {});
        }
        pending.clear();
        if (current.current === run) current.current = null;
        if (notify) {
          setBusy(false);
          if (message) setError(message);
          announce();
        }
        resolve();
      }

      function request(next: number) {
        const step = segments[next];
        if (stopped || !step || pending.has(next)) return;
        const segment = makeSegment();
        pending.set(next, segment);
        const req: VoiceRequest = {
          ...identity, id: segment.id, text: step.text, voice, language: prefs.language,
        };
        void bridge.VoiceSynthesize(req).then(result => {
          if (stopped) return;
          segment.doneAt = performance.now();
          if (!result.ok) segment.error = voiceError(result.error, 'Could not generate this voice segment.');
        }).catch(() => {
          if (stopped) return;
          segment.doneAt = performance.now();
          segment.error = 'Could not generate this voice segment.';
        });
      }

      function enqueue(segment: Segment) {
        if (!audio) return;
        const now = audio.currentTime;
        while (segment.buffers.length > 0 && (segment.end === undefined || segment.end - now < 0.25)) {
          const samples = segment.buffers.shift();
          if (!samples?.length) continue;
          const buffer = audio.createBuffer(1, samples.length, SPEECH_RATE);
          buffer.getChannelData(0).set(samples);
          const source = audio.createBufferSource();
          source.buffer = buffer;
          source.playbackRate.value = rate;
          source.connect(audio.destination);
          const time = segment.end === undefined || segment.end < now
            ? now + 0.018 : segment.end;
          outputs.add(source);
          source.onended = () => { outputs.delete(source); source.disconnect(); };
          source.start(time);
          segment.begins ??= time;
          segment.end = time + buffer.duration / rate;
          segment.produced = true;
        }
      }

      function tick() {
        if (stopped || !audio) return;
        try {
          if (audio.state !== 'running') {
            if (performance.now() - starting > 2200) {
              finish('Audio could not start. Use Read aloud to play the reply.', true);
              return;
            }
          } else {
            const segment = pending.get(index);
            if (!segment) { finish(undefined, true); return; }
            if (segment.error) { finish(segment.error, true); return; }
            const final = segment.doneAt !== undefined && performance.now() - segment.doneAt >= finalEventGraceMs;
            if (segment.pending >= PCM_BATCH || final) decode(segment);
            enqueue(segment);
            if (!segment.announced && segment.begins !== undefined && audio.currentTime >= segment.begins) {
              segment.announced = true;
              announce(segments[index]?.key);
              request(index + 1);
            }
            if (final && segment.buffers.length === 0 && (segment.end === undefined || audio.currentTime >= segment.end)) {
              if (!segment.produced) { finish('The voice provider did not return playable audio.', true); return; }
              pending.delete(index);
              index += 1;
              if (index >= segments.length) { finish(undefined, true); return; }
              request(index);
            }
          }
          if (!stopped) timer = setTimeout(tick, 20);
        } catch { finish('Could not play this audio segment.', true); }
      }

      current.current = run;
      try {
        unsubscribe = bridge.OnVoiceChunk(({ id, pcm }) => {
          if (stopped) return;
          for (const segment of pending.values()) if (segment.id === id) {
            collect(segment, pcm);
            break;
          }
        });
        request(0);
        tick();
      } catch { finish('Could not start voice playback.', true); }
    });
  }

  function play(steps: Step[], identity: Identity, onStep?: (key: string | undefined) => void) {
    return start(steps, identity, prefs.voice, onStep);
  }

  function preview(voice: VoicePrefs['voice']) {
    return start([{ text: previews[prefs.language] }], { conversationId: previewConversation, responseId: previewResponse }, voice);
  }

  return { play, stop, busy, error, unlock, preview };
}

export function VoiceSettings({ prefs, onChange, speech, configured = true }: {
  prefs: VoicePrefs;
  onChange: (prefs: VoicePrefs) => void;
  speech: ReturnType<typeof usePilotSpeech>;
  configured?:boolean;
}) {
  const heading = useId();
  const [stats, setStats] = useState<VoiceStats>();
  const [statsError, setStatsError] = useState('');
  const [loading, setLoading] = useState(false);
  function change(event: FormEvent<HTMLSelectElement>, key: 'voice' | 'language' | 'speed') {
    const value = event.currentTarget.value;
    if (key === 'speed') onChange({ ...prefs, speed: Number(value) });
    else if (key === 'voice' && (value === 'aarav' || value === 'mira')) onChange({ ...prefs, voice: value });
    else if (key === 'language' && (value === 'auto' || value === 'en' || value === 'hi' || value === 'hinglish')) {
      onChange({ ...prefs, language: value });
    }
  }

  async function loadStats() {
    if (loading) return;
    setLoading(true);
    setStatsError('');
    try { setStats(await window.minimaAskDot.VoiceStats()); }
    catch { setStatsError('Voice activity could not be loaded.'); }
    finally { setLoading(false); }
  }

  return <section className="mp-voice-settings" aria-labelledby={heading}>
    <h3 id={heading}>Voice</h3>
    <div className="mp-voice-fields">
      <label>Voice<select name="voice" value={prefs.voice} onChange={event => change(event, 'voice')}>
        <option value="aarav">Aarav</option><option value="mira">Mira</option>
      </select></label>
      <label>Spoken language<select name="language" value={prefs.language} onChange={event => change(event, 'language')}>
        <option value="auto">Automatic</option><option value="en">English</option>
        <option value="hi">Hindi</option><option value="hinglish">Hinglish</option>
      </select></label>
      <label>Playback speed<select name="speed" value={prefs.speed} onChange={event => change(event, 'speed')}>
        {[...new Set([0.75, 0.9, 1, 1.15, 1.25, 1.5, 1.75, prefs.speed])].sort((a, b) => a - b)
          .map(value => <option key={value} value={value}>{value}×</option>)}
      </select></label>
    </div>
    <div className="mp-voice-actions">
      <button type="button" disabled={!configured} onClick={() => void speech.preview('aarav')}>Preview Aarav</button>
      <button type="button" disabled={!configured} onClick={() => void speech.preview('mira')}>Preview Mira</button>
      {speech.busy && <button type="button" onClick={speech.stop}>Stop voice</button>}
    </div>
    {speech.error && <p className="mp-voice-error" role="alert">{speech.error}</p>}
    <details className="mp-voice-advanced" onToggle={event => { if (event.currentTarget.open && !stats) void loadStats(); }}>
      <summary>Voice activity (advanced)</summary>
      {loading && <p role="status">Loading voice activity…</p>}
      {statsError && <p className="mp-voice-error" role="alert">{statsError}</p>}
      {stats && <dl>
        <dt>Fresh characters</dt><dd>{stats.freshChars.toLocaleString()}</dd>
        <dt>Router-cache characters</dt><dd>{stats.routerChars.toLocaleString()}</dd>
        <dt>Local replays</dt><dd>{stats.localReplays.toLocaleString()}</dd>
        <dt>Estimated spend</dt><dd>{'$' + stats.estimatedUsd.toFixed(4)}</dd>
        <dt>Estimated local savings</dt><dd>{'$' + stats.estimatedLocalSavingsUsd.toFixed(4)}</dd>
        <dt>Audio duration</dt><dd>{stats.durationSeconds.toFixed(1)} s</dd>
        <dt>First-audio latency</dt><dd>{Math.round(stats.firstAudioMs)} ms</dd>
        <dt>Failures</dt><dd>{stats.failures.toLocaleString()}</dd>
      </dl>}
      <button type="button" disabled={loading} onClick={() => void loadStats()}>Refresh voice activity</button>
    </details>
  </section>;
}
