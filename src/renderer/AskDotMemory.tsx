import { Activity, BadgeCheck, BookOpen, Brain, ChevronDown, CircleAlert, Frown, GraduationCap, Pencil, RotateCcw, Search, Settings2, Trash2, X } from 'lucide-react';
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

const categoryIcons = {
  'strong-points': BadgeCheck,
  'weak-points': CircleAlert,
  'recall-gaps': RotateCcw,
  'conceptual-misunderstandings': Brain,
  'mistake-patterns': Frown,
  'learning-progress': Activity,
  'learning-preferences': Settings2,
  goals: GraduationCap,
};

function memoryDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return 'Today';
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Yesterday';
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function ChapterPicker({ chapters, total, tree, selected, query, setQuery, close, choose }: {
  chapters: MemoryFolder[];
  total: number;
  tree: ReturnType<typeof folderTree>;
  selected: string;
  query: string;
  setQuery: (query: string) => void;
  close: () => void;
  choose: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const searchbox = useRef<HTMLInputElement>(null);
  const heading = useId();
  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    searchbox.current?.focus();
    return () => { if (node?.open) node.close(); };
  }, []);
  return <dialog ref={dialog} className="mp-memory-confirm mp-memory-picker-dialog" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="mp-memory-picker-heading">
      <h3 id={heading}>Find a chapter</h3>
      <button type="button" className="mp-memory-button" aria-label="Close chapter picker" onClick={close}><X size={17} aria-hidden="true"/></button>
    </div>
    <label className="mp-memory-search">
      <Search size={17} aria-hidden="true"/>
      <input ref={searchbox} aria-label="Search by chapter or subject" type="search" value={query} maxLength={100}
        placeholder="Search by chapter or subject" onChange={event => setQuery(event.target.value)}/>
    </label>
    <div className="mp-memory-picker-list">
      {!query.trim() && <button type="button" aria-pressed={!selected} onClick={() => choose('')}>
        <BookOpen size={17} aria-hidden="true"/><span>All chapters</span><small>{total} chapters</small>
      </button>}
      {chapters.map(folder => <button key={folder.id} type="button" aria-pressed={selected === folder.id} onClick={() => choose(folder.id)}>
        <BookOpen size={17} aria-hidden="true"/><span>{folder.name}</span>
        <small>{folder.parentId && tree.byId.get(folder.parentId)?.name}</small>
      </button>)}
      {!chapters.length && <p className="mp-memory-quiet" role="status">No matching chapters.</p>}
    </div>
  </dialog>;
}

export function MemorySettings() {
  const [folders, setFolders] = useState<MemoryFolder[]>();
  const [folderError, setFolderError] = useState(false);
  const [memoryScope, setMemoryScope] = useState<'chapter' | 'global'>('chapter');
  const [chapterOpen, setChapterOpen] = useState(false);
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
  const editorId = useId();
  const conceptSearch = useRef<HTMLInputElement>(null);
  const phrase = search.trim();
  const resultKey = JSON.stringify([memoryScope, selectedScope, selectedType, phrase, revision]);
  const tree = folderTree(folders ?? []);
  const scope = tree.byId.get(selectedScope);
  const typeKey = (id: string) => id.slice(id.lastIndexOf('.') + 1) as NonNullable<MemorySearch['category']>;
  const categories = new Map<NonNullable<MemorySearch['category']>, MemoryFolder>();
  for (const item of tree.flat) {
    if (item.kind === 'category' && (memoryScope === 'global' ? item.parentId === 'global' : item.parentId !== 'global' && (!scope || item.parentId === scope.id))) categories.set(typeKey(item.id), item);
  }
  const chapterTerms = chapterQuery.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const allChapters = tree.flat.filter(item => item.kind === 'chapter');
  const matchingChapters = allChapters.filter(chapter => {
    const label = tree.label(chapter.id).toLocaleLowerCase();
    return chapterTerms.every(term => label.includes(term));
  });
  const currentType = selectedType ? categories.get(selectedType) : undefined;
  const expectedParent = memoryScope === 'global' ? 'global' : scope?.id;
  const clearable = expectedParent && currentType?.parentId === expectedParent ? currentType : undefined;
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
    const filter: MemorySearch = { scope: memoryScope, folderId: selectedScope || undefined, category: selectedType, limit: 40 };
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
  }, [memoryScope, selectedScope, selectedType, phrase, resultKey]);

  function updateFilter(apply: () => void) {
    if (busy) return;
    setEditing(undefined);
    setError('');
    setNotice('');
    apply();
  }

  function findTag(tag:string) {
    updateFilter(() => { setSelectedScope(''); setSelectedType(undefined); setSearch(tag); });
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

  return <section className="mp-memory" aria-label="Learning memory controls">
    <div className="mp-memory-toolbar">
      <div className="mp-memory-scope" role="group" aria-label="Memory scope">
        <button type="button" aria-pressed={memoryScope === 'global'} disabled={busy}
          onClick={() => updateFilter(() => { setMemoryScope('global'); setSelectedScope(''); setSelectedType(undefined); })}>Global</button>
        <button type="button" aria-pressed={memoryScope === 'chapter'} disabled={busy}
          onClick={() => updateFilter(() => { setMemoryScope('chapter'); setSelectedScope(''); setSelectedType(undefined); })}>Chapters</button>
      </div>
    </div>
    <div className="mp-memory-filters" data-scope={memoryScope}>
      {memoryScope === 'chapter' && <button type="button" className="mp-memory-pick" title={scope?.name ?? 'All chapters'} aria-haspopup="dialog" disabled={!folders || busy} onClick={() => { setChapterQuery(''); setChapterOpen(true); }}>
        <BookOpen size={17} aria-hidden="true"/><span>{scope?.name || 'All chapters'}</span><ChevronDown size={15} aria-hidden="true"/>
      </button>}
      <div className="mp-memory-search" role="search" aria-label="Search learning memory">
        <Search size={16} aria-hidden="true"/>
        <input ref={conceptSearch} autoComplete="off" aria-label="Search concepts" type="search" value={search} maxLength={120} disabled={busy}
          onChange={e => updateFilter(() => setSearch(e.target.value))} placeholder="Search concepts"/>
        {search&&<button type="button" className="mp-memory-search-clear" aria-label="Clear concept search" disabled={busy}
          onClick={()=>{updateFilter(()=>setSearch(''));conceptSearch.current?.focus();}}><X size={14} aria-hidden="true"/></button>}
      </div>
      <label className="mp-memory-type">
        <select aria-label="Memory type" title={currentType?.name??'All types'} value={selectedType ?? ''} disabled={!folders || busy} onChange={e => {
          const next = e.target.value as MemorySearch['category'] | '';
          updateFilter(() => setSelectedType(next || undefined));
        }}>
          <option value="">All types</option>
          {[...categories].map(([key, category]) => <option key={key} value={key}>{category.name}</option>)}
        </select>
        <ChevronDown size={15} aria-hidden="true"/>
      </label>
    </div>
    {folderError && <p className="mp-memory-error" role="alert">Memory folders could not be loaded.</p>}
    {!folderError && !folders && <p className="mp-memory-quiet" role="status">Loading memory folders.</p>}
    {notice && <p className="mp-memory-feedback" role="status">{notice}</p>}
    {error && !confirmation && <p className="mp-memory-error" role="alert">{error}</p>}
    <section className="mp-memory-results" aria-label="Saved memories" aria-busy={!response}>
      <div className="mp-memory-intro">
        <p className="mp-memory-quiet">
          {response?.value && <>{response.value.matches.length === 1 ? '1 memory' : response.value.matches.length + ' memories'} · </>}
          {memoryScope === 'global' ? 'Across your studies' : scope?.parentId ? tree.byId.get(scope.parentId)?.name || scope.name : 'All chapters'}
        </p>
        <details className="mp-memory-clear">
          <summary aria-label="Clear memories">Clear memories…</summary>
          <div className="mp-memory-clear-menu">
            {clearable && <button type="button" className="mp-memory-button" disabled={busy} onClick={event => {
              event.currentTarget.closest('details')?.removeAttribute('open');
              confirm({ kind: 'category', folder: clearable });
            }}>Clear this category</button>}
            <button type="button" className="mp-memory-button mp-memory-danger" disabled={busy} onClick={event => {
              event.currentTarget.closest('details')?.removeAttribute('open');
              confirm({ kind: 'all' });
            }}>Clear all memory</button>
          </div>
        </details>
      </div>
      {!response && <p className="mp-memory-quiet" role="status">Loading saved memories.</p>}
      {response?.error && <p className="mp-memory-error" role="alert">
        Could not load saved memories.{' '}
        <button type="button" className="mp-memory-button" onClick={() => setRevision(n => n + 1)}>Retry</button>
      </p>}
      {!!response?.value?.relatedConcepts.length && <div className="mp-memory-related">
        <span>Related concepts</span>
        {response.value.relatedConcepts.map(concept => <button key={concept} type="button" className="mp-memory-tag"
          disabled={busy} onClick={() => findTag(concept)}>{concept}</button>)}
      </div>}
      {response?.value && response.value.matches.length === 0 && <div className="mp-memory-empty">
        <Brain size={26} aria-hidden="true"/>
        <h3>{phrase || selectedType ? 'No matching memories' : 'No memories yet'}</h3>
        <p className="mp-memory-quiet">{phrase || selectedType ? 'Try a different phrase or clear the filters.' : 'What Minima remembers about your learning will appear here.'}</p>
        {(phrase || selectedType) && <button type="button" className="mp-memory-button" disabled={busy}
          onClick={() => updateFilter(() => { setSearch(''); setSelectedType(undefined); })}>Clear filters</button>}
      </div>}
      {!!response?.value?.matches.length && <ul className="mp-memory-list">
        {response.value.matches.map(entry => {
          const folder = tree.byId.get(entry.folderId);
          const key = typeKey(entry.folderId);
          const Icon = categoryIcons[key] ?? Brain;
          const chapterName = memoryScope === 'chapter' && !scope && folder?.parentId ? tree.byId.get(folder.parentId)?.name : undefined;
          const headline = entry.tags[0] || entry.text.trim().split(/\n+/)[0] || 'Saved memory';
          const title = headline.length > 90 ? headline.slice(0, 87).trimEnd() + '…' : headline;
          return <li key={entry.id} className="mp-memory-entry">
            <div className="mp-memory-card-top">
              <p className="mp-memory-path" data-category={key}><Icon size={15} aria-hidden="true"/>{folder?.name || 'Saved memory'}</p>
              <time className="mp-memory-date" dateTime={entry.updatedAt}>{memoryDate(entry.updatedAt)}</time>
              {editing?.id !== entry.id && <div className="mp-memory-card-actions">
                <button type="button" aria-label="Edit memory" title="Edit memory" disabled={busy} onClick={() => {
                  setEditing(entry); setDraft(entry.text); setError(''); setNotice('');
                }}><Pencil size={16} aria-hidden="true"/></button>
                <button type="button" aria-label="Delete memory" title="Delete memory" disabled={busy}
                  onClick={() => confirm({ kind: 'delete', entry })}><Trash2 size={16} aria-hidden="true"/></button>
              </div>}
            </div>
            {editing?.id === entry.id ? <form className="mp-memory-editor" onSubmit={event => void save(event)}>
              <label htmlFor={editorId}>Memory text</label>
              <textarea id={editorId} value={draft} onChange={event => setDraft(event.target.value)} disabled={busy} maxLength={600} rows={4} />
              <div className="mp-memory-actions">
                <button type="submit" className="mp-memory-button mp-memory-primary" disabled={!draft.trim() || busy}>{busy ? 'Saving…' : 'Save memory'}</button>
                <button type="button" className="mp-memory-button" disabled={busy} onClick={() => { setEditing(undefined); setError(''); }}>Cancel edit</button>
              </div>
            </form> : <>
              <h3>{title}</h3>
              {title !== entry.text.trim() && <p className="mp-memory-text">{entry.text}</p>}
            </>}
            {(chapterName || !!entry.tags.length) && <ul className="mp-memory-tags" aria-label="Tags">
              {chapterName && <li><span className="mp-memory-tag mp-memory-chapter-tag">{chapterName}</span></li>}
              {entry.tags.map(tag => <li key={tag}><button type="button" className="mp-memory-tag" disabled={busy}
                title={'Find "' + tag + (memoryScope === 'chapter' ? '" across chapters' : '" in Global memory')} onClick={() => findTag(tag)}>{tag}</button></li>)}
            </ul>}
            {!!entry.observations.length && <details className="mp-memory-observations">
              <summary>Observations ({entry.observations.length})</summary>
              <ul>{[...new Set(entry.observations)].map(item => <li key={item}>{item}</li>)}</ul>
            </details>}
          </li>;
        })}
      </ul>}
      {response?.value?.matches.length === 40 && <p className="mp-memory-quiet">Showing up to 40 memories. Narrow the chapter, memory type, or search to see more.</p>}
    </section>
    <p className="mp-memory-privacy">{memoryScope === 'chapter' ? 'Goals live in Global memory. ' : ''}Clearing memory only affects this device. It does not remove Slack messages.</p>
    {chapterOpen && <ChapterPicker chapters={matchingChapters} total={allChapters.length} tree={tree} selected={selectedScope}
      query={chapterQuery} setQuery={setChapterQuery} close={() => setChapterOpen(false)}
      choose={id => {
        updateFilter(() => { setSelectedScope(id); setSelectedType(undefined); });
        setChapterOpen(false);
      }}/>}
    {confirmation && <Confirm change={confirmation} busy={busy} error={error} onCancel={() => {
      setConfirmation(undefined); setError('');
    }} onConfirm={() => void remove()} />}
  </section>;
}

export default MemorySettings;
