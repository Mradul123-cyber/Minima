import type { FormEvent } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import type { MemoryEntry, MemoryFolder, MemoryResult, MemorySearch } from '../core/knowledge-memory';
import './ask-dot-memory.css';

type Change =
  | { kind: 'delete'; entry: MemoryEntry }
  | { kind: 'category'; folder: MemoryFolder }
  | { kind: 'all' };
type ResultState = { key: string; value?: MemoryResult; error?: boolean };

function folderTree(folders: MemoryFolder[]) {
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const sorted = [...folders].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  const visited = new Set<string>();
  const flat: MemoryFolder[] = [];
  function append(folder: MemoryFolder) {
    if (visited.has(folder.id)) return;
    visited.add(folder.id);
    flat.push(folder);
    sorted.filter(child => child.parentId === folder.id).forEach(append);
  }
  sorted.filter(folder => !folder.parentId || !byId.has(folder.parentId)).forEach(append);
  sorted.forEach(append);
  function label(id: string) {
    const names: string[] = [];
    const seen = new Set<string>();
    for (let folder = byId.get(id); folder && !seen.has(folder.id); folder = folder.parentId ? byId.get(folder.parentId) : undefined) {
      names.unshift(folder.name);
      seen.add(folder.id);
    }
    return names.join(' › ');
  }
  return { flat, label, byId };
}

function Confirm({ change, busy, error, onCancel, onConfirm }: {
  change: Change;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);
  const title = change.kind === 'all' ? 'Clear all memory?'
    : change.kind === 'category' ? 'Clear this category?' : 'Delete this memory?';
  const detail = change.kind === 'all'
    ? 'All saved learning memories will be removed. This cannot be undone.'
    : change.kind === 'category'
      ? 'All saved memories in “' + change.folder.name + '” will be removed. This cannot be undone.'
      : 'This learning memory will be removed. This cannot be undone.';
  const action = change.kind === 'all' ? 'Confirm clear all memory'
    : change.kind === 'category' ? 'Confirm clear category' : 'Confirm delete memory';
  return <dialog
    ref={dialog}
    className="mp-memory-confirm"
    role="alertdialog"
    aria-labelledby={headingId}
    aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}
  >
    <h3 id={headingId}>{title}</h3>
    <p id={descriptionId}>{detail}</p>
    {error && <p className="mp-memory-error" role="alert">{error}</p>}
    <div className="mp-memory-actions">
      <button type="button" className="mp-memory-button" onClick={onCancel} disabled={busy}>Cancel</button>
      <button type="button" className="mp-memory-button mp-memory-danger" aria-label={action} onClick={onConfirm} disabled={busy}>{busy ? 'Removing…' : action}</button>
    </div>
  </dialog>;
}

export function MemorySettings() {
  const [folders, setFolders] = useState<MemoryFolder[]>();
  const [folderError, setFolderError] = useState(false);
  const [selectedScope, setSelectedScope] = useState('');
  const [selectedType, setSelectedType] = useState<MemorySearch['category']>();
  const [chapterQuery, setChapterQuery] = useState('');
  const [search, setSearch] = useState('');
  const [revision, setRevision] = useState(0);
  const [results, setResults] = useState<ResultState>();
  const [editing, setEditing] = useState<MemoryEntry>();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<Change>();
  const headingId = useId();
  const chapterId = useId();
  const chapterSearchId = useId();
  const memoryTypeId = useId();
  const chapterCountId = useId();
  const queryId = useId();
  const editorId = useId();
  const phrase = search.trim();
  const resultKey = JSON.stringify([selectedScope, selectedType, phrase, revision]);
  const tree = folderTree(folders ?? []);
  const scope = tree.byId.get(selectedScope);
  const typeKey = (id: string) => id.slice(id.lastIndexOf('.') + 1) as NonNullable<MemorySearch['category']>;
  const categories = new Map<NonNullable<MemorySearch['category']>, MemoryFolder>();
  for (const item of tree.flat) {
    if (item.kind === 'category' && (!scope || item.parentId === scope.id)) categories.set(typeKey(item.id), item);
  }
  const chapterTerms = chapterQuery.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const allChapters = tree.flat.filter(item => item.kind === 'chapter');
  const matchingChapters = allChapters.filter(chapter => {
    const label = tree.label(chapter.id).toLocaleLowerCase();
    return chapterTerms.every(term => label.includes(term));
  });
  const visibleChapters = matchingChapters.some(chapter => chapter.id === selectedScope) || scope?.kind !== 'chapter'
    ? matchingChapters : [scope, ...matchingChapters];
  const subjects = tree.flat.filter(item => item.kind === 'subject');
  const currentType = selectedType ? categories.get(selectedType) : undefined;
  const clearable = scope && currentType?.parentId === scope.id ? currentType : undefined;
  const resultTitle = [scope?.name, currentType?.name].filter(Boolean).join(' · ') || 'All memory';
  const response = results?.key === resultKey ? results : undefined;

  useEffect(() => {
    let active = true;
    void window.minimaAskDot.MemoryFolders().then(data => {
      if (!active) return;
      setFolders(data);
      setFolderError(false);
      setSelectedScope(id => id && !data.some(item => item.id === id) ? '' : id);
    }).catch(() => { if (active) setFolderError(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const filter: MemorySearch = { folderId: selectedScope || undefined, category: selectedType, limit: 40 };
    const run = async () => {
      try {
        const literal = window.minimaAskDot.MemorySearch({ ...filter, query: phrase || undefined });
        const concept = phrase && phrase.length <= 64
          ? window.minimaAskDot.MemorySearch({ ...filter, concept: phrase, related: true })
          : undefined;
        const [plain, graph] = await Promise.all([literal, concept]);
        if (!active) return;
        const unique = new Map<string, MemoryEntry>();
        for (const entry of [...(graph?.matches ?? []), ...plain.matches]) {
          if (!unique.has(entry.id)) unique.set(entry.id, entry);
        }
        setResults({
          key: resultKey,
          value: { matches: [...unique.values()].slice(0, 40), relatedConcepts: [...new Set(graph?.relatedConcepts ?? plain.relatedConcepts)] },
        });
      } catch { if (active) setResults({ key: resultKey, error: true }); }
    };
    const timer = setTimeout(run, phrase ? 180 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [selectedScope, selectedType, phrase, resultKey]);

  function updateFilter(apply: () => void) {
    if (busy) return;
    setEditing(undefined);
    setError('');
    setNotice('');
    apply();
  }

  function findTag(tag:string) {
    updateFilter(()=>{setSelectedScope('');setSelectedType(undefined);setSearch(tag);});
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!editing || !text || operation.current) return;
    operation.current = true;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await window.minimaAskDot.MemoryEdit({ id: editing.id, text });
      setEditing(undefined);
      setNotice('Memory updated.');
      setRevision(n => n + 1);
    } catch { setError('Could not save this memory. Your changes are still in the editor.'); }
    finally { operation.current = false; setBusy(false); }
  }

  function confirm(change: Change) {
    setError('');
    setNotice('');
    setConfirmation(change);
  }

  async function remove() {
    if (!confirmation || operation.current) return;
    operation.current = true;
    setBusy(true);
    setError('');
    try {
      if (confirmation.kind === 'delete') {
        await window.minimaAskDot.MemoryDelete({ id: confirmation.entry.id });
      } else if (confirmation.kind === 'category') {
        await window.minimaAskDot.MemoryClear({ folderId: confirmation.folder.id });
      } else {
        await window.minimaAskDot.MemoryClear({});
      }
      setConfirmation(undefined);
      setEditing(undefined);
      setNotice(confirmation.kind === 'delete' ? 'Memory deleted.' : confirmation.kind === 'category' ? 'Category cleared.' : 'All memories cleared.');
      setRevision(n => n + 1);
    } catch { setError('Could not remove the selected memory. Please try again.'); }
    finally { operation.current = false; setBusy(false); }
  }

  return <section className="mp-memory" aria-labelledby={headingId}>
    <header className="mp-memory-heading">
      <span className="mp-memory-kicker">LEARNING PROFILE</span>
      <h2 id={headingId}>Memory settings</h2>
      <p>Review and manage what Minima remembers about your learning.</p>
    </header>
    <div className="mp-memory-filters">
      <label htmlFor={chapterSearchId}>Find a chapter</label>
      <input id={chapterSearchId} type="search" value={chapterQuery} maxLength={100} disabled={!folders || busy}
        aria-describedby={chapterCountId} placeholder="Search by chapter or subject" onChange={e => setChapterQuery(e.target.value)}/>
      <label htmlFor={chapterId}>Chapter</label>
      <div>
        <select id={chapterId} value={selectedScope} disabled={!folders || busy} onChange={e => {
          const next = e.target.value;
          updateFilter(() => { setSelectedScope(next); setSelectedType(undefined); });
        }}>
          <option value="">All memory</option>
          {tree.byId.has('global') && <option value="global">Global Memory</option>}
          {subjects.map(subject => {
            const chapters = visibleChapters.filter(chapter => chapter.parentId === subject.id);
            return chapters.length ? <optgroup key={subject.id} label={subject.name}>
              {chapters.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}
            </optgroup> : null;
          })}
        </select>
        <span id={chapterCountId} className="mp-memory-chapter-count" aria-live="polite">
          {chapterTerms.length > 0 ? (matchingChapters.length ? matchingChapters.length + (matchingChapters.length === 1 ? ' matching chapter' : ' matching chapters') : 'No matching chapters') : ''}
        </span>
      </div>
      <label htmlFor={memoryTypeId}>Memory type</label>
      <select id={memoryTypeId} value={selectedType ?? ''} disabled={!folders || busy} onChange={e => {
        const next = e.target.value as MemorySearch['category'] | '';
        updateFilter(() => setSelectedType(next || undefined));
      }}>
        <option value="">All types</option>
        {[...categories].map(([key, category]) => <option key={key} value={key}>{category.name}</option>)}
      </select>
      <label htmlFor={queryId}>Search concepts</label>
      <input
        id={queryId}
        type="search"
        value={search}
        maxLength={120}
        disabled={busy}
        onChange={e => updateFilter(() => setSearch(e.target.value))}
        placeholder="e.g. torque or optical isomerism"
      />
    </div>
    {folderError && <p className="mp-memory-error" role="alert">Memory folders could not be loaded.</p>}
    {!folderError && !folders && <p className="mp-memory-quiet" role="status">Loading memory folders…</p>}
    {notice && <p className="mp-memory-feedback" role="status">{notice}</p>}
    {error && !confirmation && <p className="mp-memory-error" role="alert">{error}</p>}
    <section className="mp-memory-results" aria-label="Saved memories" aria-busy={!response}>
      <h3>{resultTitle}</h3>
      {!response && <p className="mp-memory-quiet" role="status">Loading saved memories…</p>}
      {response?.error && <p className="mp-memory-error" role="alert">
        Could not load saved memories.{' '}
        <button type="button" className="mp-memory-button" onClick={() => setRevision(n => n + 1)}>Retry</button>
      </p>}
      {response?.value && response.value.matches.length === 0 && <p className="mp-memory-quiet">
        {phrase ? 'No memories match this search.' : 'No memories saved here yet.'}
      </p>}
      {!!response?.value?.relatedConcepts.length && <div className="mp-memory-related">
        <span>Related concepts</span>
        {response.value.relatedConcepts.map(concept => <button
          key={concept}
          type="button"
          className="mp-memory-tag"
          disabled={busy}
          onClick={() => findTag(concept)}
        >{concept}</button>)}
      </div>}
      {!!response?.value?.matches.length && <ul className="mp-memory-list">
        {response.value.matches.map(entry => <li key={entry.id} className="mp-memory-entry">
          <p className="mp-memory-path">{tree.label(entry.folderId) || 'Saved memory'}</p>
          {editing?.id === entry.id ? <form className="mp-memory-editor" onSubmit={event => void save(event)}>
            <label htmlFor={editorId}>Memory text</label>
            <textarea id={editorId} value={draft} onChange={event => setDraft(event.target.value)} disabled={busy} maxLength={600} rows={4} />
            <div className="mp-memory-actions">
              <button type="submit" className="mp-memory-button mp-memory-primary" disabled={!draft.trim() || busy}>{busy ? 'Saving…' : 'Save memory'}</button>
              <button type="button" className="mp-memory-button" disabled={busy} onClick={() => { setEditing(undefined); setError(''); }}>Cancel edit</button>
            </div>
          </form> : <p className="mp-memory-text">{entry.text}</p>}
          {!!entry.tags.length && <ul className="mp-memory-tags" aria-label="Tags">
            {entry.tags.map(tag => <li key={tag}><button type="button" className="mp-memory-tag" disabled={busy} title={'Find “'+tag+'” across chapters'} onClick={()=>findTag(tag)}>{tag}</button></li>)}
          </ul>}
          {!!entry.observations.length && <details className="mp-memory-observations">
            <summary>Observations ({entry.observations.length})</summary>
            <ul>{[...new Set(entry.observations)].map(item => <li key={item}>{item}</li>)}</ul>
          </details>}
          {editing?.id !== entry.id && <div className="mp-memory-actions">
            <button type="button" className="mp-memory-button" disabled={busy} onClick={() => {
              setEditing(entry); setDraft(entry.text); setError(''); setNotice('');
            }}>Edit memory</button>
            <button type="button" className="mp-memory-button" disabled={busy} onClick={() => confirm({ kind: 'delete', entry })}>Delete memory</button>
          </div>}
        </li>)}
      </ul>}
      {response?.value?.matches.length === 40 && <p className="mp-memory-quiet">Showing up to 40 memories. Narrow the chapter, memory type, or search to see more.</p>}
    </section>
    <footer className="mp-memory-actions mp-memory-footer">
      {clearable && <button type="button" className="mp-memory-button" disabled={busy} onClick={() => confirm({ kind: 'category', folder: clearable })}>Clear this category</button>}
      <button type="button" className="mp-memory-button mp-memory-danger" disabled={busy} onClick={() => confirm({ kind: 'all' })}>Clear all memory</button>
    </footer>
    <p className="mp-memory-privacy">Clearing memory only affects this device. It does not remove Slack messages.</p>
    {confirmation && <Confirm change={confirmation} busy={busy} error={error} onCancel={() => {
      setConfirmation(undefined); setError('');
    }} onConfirm={() => void remove()} />}
  </section>;
}

export default MemorySettings;
