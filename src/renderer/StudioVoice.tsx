import { AudioLines, Check, ChevronRight, Gauge, Keyboard, Languages, Play, Square } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import type { CSSProperties, ReactNode, Ref } from 'react';
import { voicePlaybackSpeed } from '../core/pilot-voice';
import type { VoicePrefs, VoiceStats } from '../core/pilot-voice';
import type { usePilotSpeech } from './AskDotVoice';
import { Underline } from './StudioGeneralInk';
import './studio-voice.css';

export type VoiceControls = { prefs: VoicePrefs; onChange: (prefs: VoicePrefs) => void; speech: ReturnType<typeof usePilotSpeech>; configured: boolean };
const voices = [{ id: 'aarav', name: 'Aarav', phase: 0.2 }, { id: 'mira', name: 'Mira', phase: 1.6 }] as const;
const heights = [5,12,18,7,11,24,15,9,5,2];
const traces = Object.fromEntries(voices.map(({ id, phase }) => [id, Array.from({ length: 21 }, (_, j) =>
  Array.from({ length: 167 }, (_, i) => {
    const x = 2 + i * 2;
    const a = (x - 168) / 167;
    const y = 40 + Math.sin(a * 14 + phase + j * .19) * Math.cos(a * 3 + phase) * Math.exp(-a * a * 2) * (30 - j * .33)
      + 4.2 * Math.sin(a * 7 - phase + j * .11);
    return `${i ? 'L' : 'M'}${x} ${y.toFixed(2)}`;
  }).join(''),
)]));

function Headphones() {
  return <svg className="sv-headphones" aria-hidden="true" viewBox="0 0 260 110" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M89 63V51C87 0 169-3 169 50V64M94 45C96 3 165 7 164 44M89 53q-13-3-8 22t18 12l-5-32Z M168 52q15 2 10 23t-18 12l4-33Z" strokeWidth="2.4"/>
    <path d="M93 50q7 3 11 15t3 21M165 50q-8-3-11 15t-5 21" stroke="var(--accent)" strokeWidth="3"/>
    {[-1, 1].map(side => <g key={side} strokeWidth="2.4">{heights.map((h, i) => <path key={i} d={`M${129 + side * (60 + i * 6)} ${55 - h}v${2 * h}`}/>)}</g>)}
    <path fill="var(--accent)" stroke="none" d="M22 13q1 6 6 7-5 1-6 7-1-6-6-7 5-1 6-7Zm216 68q1 5 5 6-4 1-5 6-1-5-5-6 4-1 5-6ZM66 89q1 3 3 4-2 1-3 4-1-3-3-4 2-1 3-4Z"/>
  </svg>;
}

function VoiceTrace({ voice }: { voice: VoicePrefs['voice'] }) {
  return <svg className="sv-wave" aria-hidden="true" viewBox="0 0 336 80" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
    {(traces[voice] ?? []).map((d, j) => <path key={d} d={d} strokeWidth={j === 0 ? 1.7 : 1} opacity={.32 + Math.abs(10 - j) * .048}/>)}
  </svg>;
}

function Row({ icon: Icon, title, detail, children }: { icon: LucideIcon; title: string; detail: string; children: ReactNode }) {
  return <div className="sv-row"><Icon aria-hidden="true"/><div><strong>{title}</strong><small>{detail}</small></div>{children}</div>;
}

export default function StudioVoice({ voice, heading, feedback, live, onLiveChange, motion }: {
  voice: VoiceControls; heading: Ref<HTMLHeadingElement>; feedback: ReactNode; live: boolean;
  onLiveChange: (live: boolean) => void; motion: boolean;
}) {
  const { prefs, onChange, speech, configured } = voice;
  const [preview, setPreview] = useState<VoicePrefs['voice']>();
  const previewVersion = useRef(0);
  const [dictationHelp,setDictationHelp]=useState(false);
  const [stats, setStats] = useState<VoiceStats>();
  const [statsError, setStatsError] = useState('');
  const [loading, setLoading] = useState(false);
  async function loadStats() {
    if (loading) return;
    setLoading(true);
    setStatsError('');
    try { setStats(await window.minimaAskDot.VoiceStats()); }
    catch { setStatsError('Voice activity could not be loaded.'); }
    finally { setLoading(false); }
  }
  async function listen(next: VoicePrefs['voice']) {
    const version = ++previewVersion.current;
    if (speech.busy && preview === next) {
      speech.stop();
      setPreview(undefined);
      return;
    }
    setPreview(next);
    try { await speech.preview(next); }
    finally { if (version === previewVersion.current) setPreview(undefined); }
  }
  return <article className="studio-voice" data-motion={motion ? 'on' : 'off'}>
    <header className="sv-hero"><h1 ref={heading} tabIndex={-1}>Voice &amp; <em>teaching<Underline/></em></h1><Headphones/></header>
    {feedback}
    <section className="sv-section" aria-labelledby="sv-teaching-title">
      <h2 id="sv-teaching-title">Teaching voice</h2>
      <div className="sv-voices" role="group" aria-labelledby="sv-teaching-title">{voices.map(({ id, name }) => {
        const selected = prefs.voice === id;
        const playing = speech.busy && preview === id;
        return <div key={id} className="sv-card" data-voice={id} data-selected={selected} data-playing={playing}>
          <button className="sv-pick" type="button" aria-pressed={selected} onClick={() => onChange({ ...prefs, voice: id })}><span>{name}</span><span className="sv-check" aria-hidden="true"><Check/></span></button>
          <VoiceTrace voice={id}/>
          <button type="button" className="sv-listen" aria-label={playing ? 'Stop ' + name : 'Preview ' + name} disabled={!configured} onClick={() => void listen(id)}>
            {playing ? <Square aria-hidden="true"/> : <Play aria-hidden="true"/>}{playing ? 'Stop preview' : 'Preview voice'}
          </button>
        </div>;
      })}</div>
      <p className="sv-footnote">{configured ? 'Previews use the same narration voices as the teaching board.' : 'Set up narration to preview these voices.'}</p>
      {speech.busy && !preview && <button type="button" className="sv-listen" onClick={speech.stop}>Stop voice</button>}
      {speech.error && <p className="mp-voice-error" role="alert">{speech.error}</p>}
    </section>
    <section className="sv-section sv-speech" aria-labelledby="sv-speech-title">
      <h2 id="sv-speech-title">Speech</h2>
      <Row icon={Languages} title="Spoken language" detail="Choose the language for narration and Read aloud."><select aria-label="Spoken language" value={prefs.language} onChange={e => onChange({ ...prefs, language: e.target.value as VoicePrefs['language'] })}>
        <option value="hinglish">Hinglish</option><option value="en">English</option><option value="hi">Hindi</option>
      </select></Row>
      <Row icon={Gauge} title="Playback speed" detail="Adjust narration and replay speed."><div className="sv-speed">
        <input aria-label="Playback speed" type="range" min={voicePlaybackSpeed.min} max={voicePlaybackSpeed.max} step={voicePlaybackSpeed.step} value={prefs.speed} aria-valuetext={prefs.speed + '×'} style={{ '--progress': ((prefs.speed - voicePlaybackSpeed.min) / (voicePlaybackSpeed.max - voicePlaybackSpeed.min) * 100) + '%' } as CSSProperties} onChange={e => onChange({ ...prefs, speed: e.target.valueAsNumber })}/><output aria-hidden="true">{prefs.speed}×</output>
      </div></Row>
      <Row icon={AudioLines} title="Teaching mode" detail={live ? 'Reveal the lesson in sync with narration when voice is available.' : 'Show the full answer when it is ready. It stays silent unless you choose Read aloud.'}>
        <div className="sv-mode" role="group" aria-label="Teaching mode"><button type="button" aria-pressed={!live} onClick={() => onLiveChange(false)}>Static teaching</button><button type="button" aria-pressed={live} onClick={() => onLiveChange(true)}>Live teaching</button></div>
      </Row>
    </section>
    <section className="sv-section" aria-labelledby="sv-input-title">
      <h2 id="sv-input-title">Voice input</h2>
      <button type="button" className="sv-row sv-input-link" aria-label="Device voice typing" onClick={()=>setDictationHelp(value=>!value)} aria-expanded={dictationHelp}><Keyboard aria-hidden="true"/><span><strong>Device voice typing</strong><small>Dictate into the prompt, then edit before sending.</small></span><ChevronRight aria-hidden="true"/></button>
      {dictationHelp&&<p role="status">Managed by Windows. Use the microphone in the board prompt or press Windows+H while typing.</p>}
    </section>
    <details className="mp-voice-advanced sv-advanced" onToggle={e => { if (e.currentTarget.open && !stats) void loadStats(); }}>
      <summary>Voice activity (advanced)</summary>
      {loading && <p role="status">Loading voice activity.</p>}
      {statsError && <p className="mp-voice-error" role="alert">{statsError}</p>}
      {stats && <dl><dt>Fresh characters</dt><dd>{stats.freshChars.toLocaleString()}</dd><dt>Router-cache characters</dt><dd>{stats.routerChars.toLocaleString()}</dd><dt>Local replays</dt><dd>{stats.localReplays.toLocaleString()}</dd><dt>Estimated spend</dt><dd>{'$' + stats.estimatedUsd.toFixed(4)}</dd><dt>Estimated local savings</dt><dd>{'$' + stats.estimatedLocalSavingsUsd.toFixed(4)}</dd><dt>Audio duration</dt><dd>{stats.durationSeconds.toFixed(1)} s</dd><dt>First-audio latency</dt><dd>{Math.round(stats.firstAudioMs)} ms</dd><dt>Failures</dt><dd>{stats.failures.toLocaleString()}</dd></dl>}
      <button type="button" className="sv-listen" disabled={loading} onClick={() => void loadStats()}>Refresh voice activity</button>
    </details>
  </article>;
}
