import { useEffect, useRef, useState } from 'react';
import { voicePlaybackSpeed } from '../core/pilot-voice';
import type { VoicePrefs, VoiceRequest } from '../core/pilot-voice';
import './ask-dot-voice.css';

const SPEECH_RATE = 24_000;
const MAX_SEGMENT_BYTES = SPEECH_RATE * 2 * 180;
const PCM_BATCH = 4096;
const finalEventGraceMs = 110;
const previewConversation = '00000000-0000-4000-8000-000000000050';
const previewResponse = '00000000-0000-4000-8000-000000000051';
const previews: Record<VoicePrefs['language'], string> = {
  en: 'Hi, I am your Minima study voice. Let us work through one idea at a time.',
  hi: 'नमस्ते! मैं मिनिमा से हूँ। चलिए, एक बार में एक विचार समझते हैं।',
  hinglish: 'नमस्ते! Let us understand this idea step by step.',
};

type Step = { text: string; key?: string };
type Identity = { conversationId: string; responseId: string };
type ClockOptions={exact?:boolean;language?:VoicePrefs['language']};
type VoiceClockFrame = {key:string|undefined;seconds:number;duration?:number;complete:boolean};
type Segment = {
  scheduled: {start:number;end:number;seconds:number}[]; finishedSeconds:number;
  id: string; buffers: Float32Array[]; parts: Uint8Array[]; received: number;
  pending: number; doneAt?: number; error?: string; end?: number; begins?: number;
  announced: boolean; produced: boolean;
};
type Playback = {
  release: () => void;
  stop: () => void;
};

function makeSegment(): Segment {
  return { id: crypto.randomUUID(), buffers: [], parts: [], received: 0, pending: 0, scheduled:[], finishedSeconds:0, announced: false, produced: false };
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
  const [paused,setPaused]=useState(false);
  const suspended=useRef(false);
  function togglePause(){
    const context=output.current;
    if(!current.current||!context)return;
    suspended.current=!suspended.current;
    setPaused(suspended.current);
    void (suspended.current?context.suspend():context.resume()).catch(()=>stop());
  }
  const [error, setError] = useState('');
  const output = useRef<AudioContext | null>(null);
  const current = useRef<Playback | null>(null);

  function unlock() {
    try {
      const context = output.current ?? new AudioContext();
      output.current = context;
      if (context.state !== 'running'||suspended.current) void context.resume().catch(() => {});
      suspended.current=false;
      setPaused(false);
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
    onStep?: (key: string | undefined) => void, onClock?: (frame:VoiceClockFrame)=>void,clockOptions?:ClockOptions,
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
    const rate = Number.isFinite(prefs.speed) ? Math.min(voicePlaybackSpeed.max, Math.max(voicePlaybackSpeed.min, prefs.speed)) : 1;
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
          if(suspended.current)unlock();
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
          ...identity, id: segment.id, text: step.text, voice, language: clockOptions?.language??prefs.language,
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
          if(onClock)segment.scheduled.push({start:time,end:segment.end,seconds:buffer.duration});
          segment.produced = true;
        }
      }

      function tick() {
        if (stopped || !audio) return;
        try {
          if(suspended.current){
            timer=setTimeout(tick,50);
            return;
          }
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
            if(!clockOptions?.exact||final)enqueue(segment);
            if (!segment.announced && segment.begins !== undefined && audio.currentTime >= segment.begins) {
              segment.announced = true;
              announce(segments[index]?.key);
              request(index + 1);
            }
            const complete=final&&segment.buffers.length===0&&(segment.end===undefined||audio.currentTime>=segment.end);
            if(onClock&&segment.announced){
              while(segment.scheduled.length&&segment.scheduled[0]!.end<=audio.currentTime)
                segment.finishedSeconds+=segment.scheduled.shift()!.seconds;
              const chunk=segment.scheduled[0];
              const partial=chunk?Math.max(0,Math.min(chunk.seconds,(audio.currentTime-chunk.start)*rate)):0;
              try{onClock({key:segments[index]?.key,seconds:segment.finishedSeconds+partial,
                duration:final?Math.floor(segment.received/2)/SPEECH_RATE:undefined,complete});}catch{/* UI cannot interrupt audio. */}
            }
            if (complete) {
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

  function play(steps: Step[], identity: Identity, onStep?: (key: string | undefined) => void, onClock?: (frame:VoiceClockFrame)=>void,clockOptions?:ClockOptions) {
    return start(steps, identity, prefs.voice, onStep, onClock,clockOptions);
  }

  function preview(voice: VoicePrefs['voice']) {
    return start([{ text: previews[prefs.language] }], { conversationId: previewConversation, responseId: previewResponse }, voice);
  }

  return { play, stop, busy, error, unlock, preview, paused, togglePause };
}
