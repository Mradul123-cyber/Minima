import { AudioLines, BookOpen, Expand, Orbit, Palette, PanelsTopLeft, PencilLine, Pin, Sparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode, Ref } from 'react';
import type { StudioPrefs } from '../core/studio-settings';
import { MinimaMark } from './AskDotReply';
import { Underline } from './StudioGeneralInk';
import './studio-appearance.css';

function PaletteSketch() {
  return <svg className="sa-palette" aria-hidden="true" viewBox="0 0 260 110" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <g transform="rotate(-7 130 55)"><path d="M151 81C152 96 135 97 117 94C51 81 61 10 133 10C189 10 211 71 169 70C157 70 147 68 151 81Z" strokeWidth="2.3"/><g strokeWidth="2"><ellipse cx="96" cy="54" rx="8" ry="7"/><ellipse cx="114" cy="32" rx="8" ry="7" stroke="var(--accent)"/><ellipse cx="142" cy="28" rx="8" ry="7"/><ellipse cx="166" cy="45" rx="8" ry="7" stroke="var(--accent)"/></g></g>
    <path d="M99 83Q75 107 48 89C61 90 64 71 83 76ZM83 75Q178 33 205 29Q186 49 99 83Z" fill="var(--studio-paper)" stroke="var(--accent)" strokeWidth="2.4"/><path d="m97 70 13 7m-7-10 19 2" stroke="var(--accent)"/>
    <path fill="var(--accent)" stroke="none" d="M22 13q1 6 6 7-5 1-6 7-1-6-6-7 5-1 6-7Zm216 68q1 5 5 6-4 1-5 6-1-5-5-6 4-1 5-6Z"/>
  </svg>;
}

function Orbital({ x, y, paired = false }: { x: number; y: number; paired?: boolean }) {
  return <g><path d={`M${x - 25} ${y}h50`} strokeWidth="3.3"/><path d={`M${x - (paired ? 7 : 0)} ${y - 7}v-32m-6 8 6-8 6 8`} strokeWidth="3"/>
    {paired && <path d={`M${x + 7} ${y - 39}v32m-6-8 6 8 6-8`} strokeWidth="3"/>}</g>;
}

function SplittingDiagram({ paired }: { paired: boolean }) {
  return <svg className="sa-diagram" role="img" aria-label={paired ? 'Six electrons: two paired in one lower e orbital and four unpaired' : 'Five electrons: one per orbital, all unpaired'} viewBox="0 0 365 201" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
    <path d="M26 181V24m-6 8 6-8 6 8" opacity=".65" strokeWidth="2.2"/><path d="M320 68v83" opacity=".6" strokeWidth="2.2" strokeDasharray="5 5"/>
    <g stroke="none" fill="currentColor" className="sa-eq" fontSize="19"><text x="38" y="26">Energy</text><text x="329" y="116">Δ<tspan baselineShift="sub" fontSize="70%">t</tspan></text></g>
    <g className="sa-upper">{[133, 203, 273].map(x => <Orbital key={x} x={x} y={68}/>)}<text x="68" y="72" fontSize="26" className="sa-eq" stroke="none" fill="currentColor">t<tspan baselineShift="sub" fontSize="70%">2</tspan></text></g>
    <g className="sa-lower"><Orbital x={168} y={151} paired={paired}/><Orbital x={238} y={151}/><text x="76" y="155" fontSize="26" className="sa-eq" stroke="none" fill="currentColor">e</text></g>
  </svg>;
}

function Orb({ look = 'orbit' }: { look?: 'orbit' | 'nova' | 'pearl' }) {
  return <span aria-hidden="true" className="sa-orb" data-look={look}><i/><i/></span>;
}

function LessonPreview({ prefs }: { prefs: StudioPrefs }) {
  const [paired, setPaired] = useState(false);
  return <section className="sa-lesson" aria-label="Example lesson preview" data-board-theme={prefs.boardTheme} data-size={prefs.lessonSize} data-motion={prefs.motion ? 'on' : 'off'}>
    <div className="sa-lesson-top"><span className="sa-brand"><MinimaMark/>Minima</span><button type="button" className="sa-example-toggle" onClick={() => setPaired(value => !value)}>{paired ? 'Switch to d⁵' : 'Switch to d⁶'}</button></div>
    <div className="sa-lesson-body">
      <div><b>Tetrahedral splitting</b><h2 aria-live="polite">{paired ? 'Six electrons.' : 'Five electrons.'}<br/><em>{paired ? 'Four unpaired.' : 'Five unpaired.'}</em></h2><p>{paired ? <>The sixth electron pairs in one of the two lower <i>e</i> orbitals. The other four stay singly occupied.</> : 'In a high-spin d⁵ complex, each of the five orbitals gets one electron before any pairing occurs.'}</p></div>
      <figure className="sa-plot"><SplittingDiagram paired={paired}/>{prefs.sketches && <figcaption>{paired ? 'One pair in the lower set' : 'One electron per orbital'}</figcaption>}</figure>
    </div>
    <div className="sa-sample-footer" aria-hidden="true"><Orb/><span className="sa-sample-dock"><PencilLine/>Ask Minima…<AudioLines/></span></div>
  </section>;
}

function Row({ title, detail, icon: Icon, children }: { title: string; detail?: string; icon: LucideIcon; children: ReactNode }) {
  return <div className="sa-row"><Icon aria-hidden="true"/><div><strong>{title}</strong>{detail && <small>{detail}</small>}</div>{children}</div>;
}
function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange?: (value: boolean) => void }) {
  return <label className="sa-switch"><input aria-label={label} type="checkbox" role="switch" checked={checked} disabled={!onChange} onChange={e => onChange?.(e.target.checked)}/><span aria-hidden="true"/></label>;
}
function Segment<T extends string>({ label, choices, value, onChange }: { label: string; choices: readonly (readonly [T, string])[]; value: T; onChange?: (value: T) => void }) {
  return <div className="sa-segment" role="group" aria-label={label}>{choices.map(([key, name]) => <button type="button" key={key} disabled={!onChange} aria-pressed={value === key} onClick={() => onChange?.(key)}>{name}</button>)}</div>;
}

export default function StudioAppearance({ prefs, change, heading, feedback }: { prefs: StudioPrefs; change: (patch: Partial<StudioPrefs>) => void; heading: Ref<HTMLHeadingElement>; feedback: ReactNode }) {
  return <article className="studio-appearance">
    <header className="sa-hero"><h1 ref={heading} tabIndex={-1}>Board &amp; <em>companion<Underline/></em></h1><PaletteSketch/></header>
    {feedback}
    <LessonPreview prefs={prefs}/>
    <section className="sa-section" aria-labelledby="sa-board-title">
      <h2 id="sa-board-title">Study board</h2>
      <Row title="Theme" detail="Applies to the board and Settings." icon={PanelsTopLeft}><Segment label="Theme" value={prefs.boardTheme} choices={[[ 'chalk', 'Blackboard' ], [ 'paper', 'Whiteboard' ]]} onChange={boardTheme => change({ boardTheme })}/></Row>
      <Row title="Lesson text size" detail="Adjust the size of explanations and examples." icon={BookOpen}><select aria-label="Lesson text size" value={prefs.lessonSize} onChange={e => change({ lessonSize: e.target.value as StudioPrefs['lessonSize'] })}><option value="standard">Standard</option><option value="large">Large</option><option value="extra-large">Extra large</option></select></Row>
      <Row title="Chalk sketches" detail="Show handwritten annotations in the preview and sketches on the board welcome screen." icon={Sparkles}><Toggle label="Chalk sketches" checked={prefs.sketches} onChange={sketches => change({ sketches })}/></Row>
    </section>
    <section className="sa-section sa-companion" aria-labelledby="sa-companion-title">
      <h2 id="sa-companion-title">Companion &amp; dock</h2>
      <Row title="Show companion" detail="Available when the floating companion returns." icon={Orbit}><Toggle label="Show companion" checked={false}/></Row>
      <Row title="Companion style" detail="Preview styles from the original design." icon={Palette}><div className="sa-buddies" role="group" aria-label="Companion style">{([['orbit', 'Orbit'], ['nova', 'Nova'], ['pearl', 'Pearl']] as const).map(([look, label]) => <button type="button" disabled key={look}><Orb look={look}/><span>{label}</span></button>)}</div></Row>
      <Row title="Companion size" icon={Expand}><Segment label="Companion size" value="medium" choices={[[ 'small', 'Small' ], [ 'medium', 'Medium' ], [ 'large', 'Large' ]]}/></Row>
      <Row title="Dock position" icon={Pin}><Segment label="Dock position" value="bottom" choices={[[ 'left', 'Left' ], [ 'bottom', 'Bottom' ], [ 'right', 'Right' ]]}/></Row>
      <Row title="Animations" detail="Use gentle motion in the preview and on the board." icon={Sparkles}><Toggle label="Animations" checked={prefs.motion} onChange={motion => change({ motion })}/></Row>
    </section>
  </article>;
}
