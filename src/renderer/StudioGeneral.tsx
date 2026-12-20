import { Check, ChevronRight, CornerDownLeft, KeyRound, Pencil, Power } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ComponentProps, ComponentType, ReactNode, Ref } from 'react';
import type { StudioPrefs } from '../core/studio-settings';
import book from './assets/studio-settings/book.webp';
import { DeskInk, ExamInk, Underline } from './StudioGeneralInk';
import './studio-general.css';

const exams = ['JEE Main', 'JEE Advanced', 'Both exams'] as const;
const colors = ['Pine', 'Indigo', 'Copper', 'Graphite'] as const;
const grades = ['Class 10', 'Class 11', 'Class 12', 'Drop year', 'Other'] as const;
const years = ['2026', '2027', '2028', '2029', '2030', '2031'] as const;
const initials = (name: string) => name.trim().split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0] ?? '').join('').toUpperCase() || 'M';

function ConversationIcon({ 'aria-hidden': hidden }: { 'aria-hidden'?: boolean | 'true' | 'false' }) {
  return <svg data-studio-conversation-icon aria-hidden={hidden} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 11a8 8 0 0 1-8 8H8l-5 2 1.35-5.3A8.5 8.5 0 0 1 12 3h1a8 8 0 0 1 8 8ZM8 9h8M8 13h5"/>
  </svg>;
}

function Preference({ icon: Icon, title, detail, children }: { icon: ComponentType<{ 'aria-hidden'?: boolean | 'true' | 'false' }>; title: string; detail: string; children: ReactNode }) {
  return <div className="sg-pref"><Icon aria-hidden="true"/><div className="sg-pref-text"><strong>{title}</strong><small>{detail}</small></div>{children}</div>;
}

export default function StudioGeneral({ prefs, change, heading, feedback }: {
  prefs: StudioPrefs; change: (update: Partial<StudioPrefs>) => void; heading: Ref<HTMLHeadingElement>; feedback: ReactNode;
}) {
  const [modal, setModal] = useState<'profile' | 'keys' | null>(null);
  const [profile, setProfile] = useState(() => ({ name: prefs.name, grade: prefs.grade, examYear: prefs.examYear, avatarColor: prefs.avatarColor }));
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (modal && node && !node.open) node.showModal();
    return () => { if (node?.open) node.close(); };
  }, [modal]);
  function edit() {
    setProfile({ name: prefs.name, grade: prefs.grade, examYear: prefs.examYear, avatarColor: prefs.avatarColor });
    setModal('profile');
  }
  function toggle(label: string, checked: boolean, onChange?: (next: boolean) => void) {
    return <label className="sg-switch"><input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={!onChange} onChange={e => onChange?.(e.target.checked)}/><span aria-hidden="true"/></label>;
  }
  function avatar(name: string, color: StudioPrefs['avatarColor']) {
    return <span className="sg-avatar" data-color={color} aria-hidden="true">{initials(name)}</span>;
  }
  const dialogProps: ComponentProps<'dialog'> = {
    className: 'sg-dialog',
    'aria-labelledby': 'sg-dialog-title',
    onCancel: e => { e.preventDefault(); e.stopPropagation(); setModal(null); },
  };
  return <article className="studio-general">
    <header className="sg-hero">
      <div className="sg-heading">
        <h1 tabIndex={-1} ref={heading}>Your study <em>space.<Underline/></em></h1>
        <div className="sg-profile">
          {avatar(prefs.name, prefs.avatarColor)}
          <div className="sg-who"><strong>{prefs.name || 'Your profile'}</strong><span>{prefs.grade || 'Local workspace'}{prefs.examYear && <><i aria-hidden="true"/>JEE {prefs.examYear}</>}</span></div>
          <button type="button" className="sg-pen" aria-label="Edit profile" title="Edit profile" onClick={edit}><Pencil aria-hidden="true"/></button>
        </div>
      </div>
      <div className="sg-desk" aria-hidden="true"><DeskInk/><img src={book} alt=""/></div>
    </header>
    {feedback}
    <section className="sg-section" aria-labelledby="sg-exams-title">
      <h2 id="sg-exams-title">Target exam</h2>
      <div className="sg-exams" role="group" aria-labelledby="sg-exams-title">
        {exams.map((exam, index) => <button type="button" key={exam} className="sg-exam" aria-pressed={prefs.exam === exam} onClick={() => change({ exam: prefs.exam === exam ? '' : exam })}>
          <ExamInk index={index}/><span>{exam}</span><span className="sg-check" aria-hidden="true"><Check/></span>
        </button>)}
      </div>
    </section>
    <section className="sg-section sg-everyday" aria-labelledby="sg-preferences-title">
      <h2 id="sg-preferences-title">Everyday preferences</h2>
      <Preference icon={ConversationIcon} title="New conversations" detail="Start a new chat when you choose to.">
        <div className="sg-segment" aria-label="New conversations"><button type="button" disabled title="Automatic topic switching isn't available on this board">Automatic</button><span>Manual</span></div>
      </Preference>
      <Preference icon={CornerDownLeft} title="Enter to send" detail={prefs.enterSends ? 'Use Shift + Enter for a new line.' : 'Use Ctrl + Enter to send a message.'}>
        {toggle('Enter to send', prefs.enterSends, enterSends => change({ enterSends }))}
      </Preference>
      <Preference icon={Power} title="Launch at startup" detail="Available in the desktop companion, not in this board.">{toggle('Launch at startup', false)}</Preference>
      <Preference icon={KeyRound} title="Keyboard shortcuts" detail="View the shortcuts available on this board.">
        <button className="sg-keys" type="button" aria-label="Keyboard shortcuts" onClick={() => setModal('keys')}><kbd>Ctrl</kbd><kbd>K</kbd><ChevronRight aria-hidden="true"/></button>
      </Preference>
      <Preference icon={ConversationIcon} title="Resume last conversation" detail="Open your last saved lesson when the board starts.">
        {toggle('Resume last conversation', prefs.resume, resume => change({ resume }))}
      </Preference>
    </section>
    {modal && <dialog ref={dialog} {...dialogProps}>
      <h2 id="sg-dialog-title">{modal === 'profile' ? 'Edit profile' : 'Keyboard shortcuts'}</h2>
      {modal === 'profile' ? <form onSubmit={e => { e.preventDefault(); change({ ...profile, name: profile.name.trim() }); setModal(null); }}>
        <div className="sg-profile-mini">{avatar(profile.name, profile.avatarColor)}<fieldset><legend>Initials color</legend><div className="sg-swatches">{colors.map(color =>
          <label key={color} title={color}><input type="radio" name="initial-color" aria-label={color} checked={profile.avatarColor === color} onChange={() => setProfile(p => ({ ...p, avatarColor: color }))}/><span className="sg-avatar" data-color={color} aria-hidden="true"/></label>)}</div></fieldset></div>
        <label>Name<input value={profile.name} maxLength={60} onChange={e => setProfile(p => ({ ...p, name: e.target.value }))}/></label>
        <div className="sg-fields">
          <label>Current class<select value={profile.grade} onChange={e => setProfile(p => ({ ...p, grade: e.target.value as StudioPrefs['grade'] }))}><option value="">Not set</option>{grades.map(grade => <option key={grade}>{grade}</option>)}</select></label>
          <label>JEE year<select value={profile.examYear} onChange={e => setProfile(p => ({ ...p, examYear: e.target.value as StudioPrefs['examYear'] }))}><option value="">Not set</option>{years.map(year => <option key={year}>{year}</option>)}</select></label>
        </div>
        <div className="sg-dialog-actions"><button type="button" className="mp-chip" onClick={() => setModal(null)}>Cancel</button><button type="submit" className="mp-chip sg-primary">Save profile</button></div>
      </form> : <>
        <dl><div><dt>Find settings</dt><dd><kbd>Ctrl</kbd> <kbd>K</kbd></dd></div><div><dt>Send message</dt><dd>{prefs.enterSends ? <kbd>Enter</kbd> : <><kbd>Ctrl</kbd> <kbd>Enter</kbd></>}</dd></div><div><dt>New line</dt><dd><kbd>Shift</kbd> <kbd>Enter</kbd></dd></div><div><dt>Reload board</dt><dd><kbd>Ctrl</kbd> <kbd>R</kbd></dd></div><div><dt>Reload without cache</dt><dd><kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>R</kbd></dd></div><div><dt>Toggle full screen</dt><dd><kbd>F11</kbd></dd></div><div><dt>Close Settings</dt><dd><kbd>Esc</kbd></dd></div></dl>
        <div className="sg-dialog-actions"><button type="button" className="mp-chip" onClick={() => setModal(null)}>Done</button></div>
      </>}
    </dialog>}
  </article>;
}
