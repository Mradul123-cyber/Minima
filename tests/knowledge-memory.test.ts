import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { seedKnowledgeFolders } from '../src/desktop/knowledge-folders';
import { createKnowledgeMemory } from '../src/desktop/knowledge-memory';

const owner = 'student-a';
const folderId = 'phy.kinematics.recall-gaps';

function open(file = ':memory:') {
  const db = new DatabaseSync(file);
  seedKnowledgeFolders(db);
  return { db, memory: createKnowledgeMemory(db) };
}

test('backup restore is owner scoped and rolls back invalid replacements',()=>{
  const {db,memory}=open();
  try {
    memory.apply(owner,'seed',[{op:'create',folderId,text:'Saved example',tags:['velocity']}]);
    memory.apply('other','seed',[{op:'create',folderId,text:'Unrelated owner'}]);
    const saved=memory.exportSnapshot(owner);
    const entry=saved.entries[0];
    assert.ok(entry);
    assert.throws(()=>memory.restoreSnapshot(owner,{...saved,entries:[entry,entry]}));
    assert.deepEqual(memory.exportSnapshot(owner),saved);
    assert.throws(()=>memory.restoreSnapshot(owner,{...saved,entries:[{...entry,folderId:'invalid'}]}));
    assert.deepEqual(memory.exportSnapshot(owner),saved);
    memory.clear(owner);
    memory.restoreSnapshot(owner,saved);
    assert.deepEqual(memory.exportSnapshot(owner),saved);
    assert.equal(memory.search('other',{}).matches[0]?.text,'Unrelated owner');
  } finally {db.close();}
});

test('lists global folders and actual chapter folders without exposing chapter goals', () => {
  const { db, memory } = open();
  try {
    const folders = memory.listFolders();
    assert.ok(folders.some(f => f.id === 'global' && f.kind === 'global' && f.parentId === null));
    assert.ok(folders.some(f => f.id === 'global.goals' && f.parentId === 'global'));
    assert.ok(folders.some(f => f.id === 'global.recall-gaps' && f.parentId === 'global'));
    assert.ok(folders.some(f => f.id === folderId && f.parentId === 'phy.kinematics'));
    assert.ok(!folders.some(f => f.id === 'global.conceptual-misunderstandings' || f.id === 'phy.kinematics.goals'));
    assert.ok(db.prepare("SELECT id FROM minima_kg_folders WHERE id='phy.kinematics.goals'").get());
    for (const bad of ['global.conceptual-misunderstandings', 'phy.kinematics.goals', 'phy.kinematics', 'invalid']) {
      assert.throws(() => memory.apply(owner, bad, [{ op: 'create', folderId: bad, text: 'invalid' }]), /non-writable/);
    }
  } finally { db.close(); }
});

test('filters by owner, scopes, ancestors, chapter, category, query, and exact active entry', () => {
  const { db, memory } = open();
  try {
    memory.apply(owner, 'a', [{ op: 'create', folderId, text: 'Confuses displacement and distance',
      tags: ['distance'], observation: 'Feb example' }]);
    memory.apply(owner, 'b', [
      { op: 'create', folderId, text: 'Confuses  displacement and DISTANCE', tags: ['displacement'],
        observation: 'Another example' },
      { op: 'create', folderId: 'global.goals', text: 'Review Physics every morning' },
      { op: 'create', folderId: 'global.learning-preferences', text: 'Use concise examples' },
    ]);
    memory.apply('student-b', 'a', [{ op: 'create', folderId, text: 'Different student' }]);
    const result = memory.search(owner, { scope: 'chapter', folderId: 'phy', subjectId: 'phy', chapterId: 'phy.kinematics',
      category: 'recall-gaps', query: 'feb displacement' });
    assert.equal(result.matches.length, 1);
    assert.deepEqual(result.matches[0]?.tags, ['distance', 'displacement']);
    assert.deepEqual(result.matches[0]?.observations, ['Feb example', 'Another example']);
    assert.equal(memory.search(owner, { scope: 'global' }).matches.length, 2);
    assert.deepEqual(memory.search(owner, { chapterId: 'phy.rotation' }).matches, []);
    assert.deepEqual(memory.search('student-b', {}).matches.map(e => e.text), ['Different student']);
    const profile = memory.profile(owner);
    assert.deepEqual(profile.map(m => m.folderId), ['global.learning-preferences', 'global.goals']);
    assert.ok(profile.every(m => m.observations.length === 0));
  } finally { db.close(); }
});

test('applies changes atomically and never recreates cleared data from old replay keys after reopen', () => {
  const dir = mkdtempSync(join(tmpdir(), 'minima-memory-test-'));
  const file = join(dir, 'desktop.sqlite');
  const first = open(file);
  let firstClosed = false;
  try {
    const ops = [{ op: 'create' as const, folderId, text: 'Check the sign of velocity' }];
    assert.throws(() => first.memory.apply(owner, 'same-key', [
      ...ops, { op: 'create', folderId: 'phy.kinematics.goals', text: 'Not a valid writable folder' },
    ]));
    assert.deepEqual(first.memory.search(owner, {}).matches, []);
    first.memory.apply(owner, 'same-key', ops);
    assert.equal(first.memory.search(owner, {}).matches.length, 1);
    first.memory.apply(owner, 'same-key', [{ op: 'create', folderId: 'global.goals', text: 'Ignored duplicate' }]);
    assert.equal(first.memory.search(owner, {}).matches.length, 1);
    first.memory.clear(owner, 'phy');
    assert.deepEqual(first.memory.search(owner, {}).matches, []);
    first.db.close();
    firstClosed = true;

    const second = open(file);
    try {
      second.memory.apply(owner, 'same-key', ops);
      assert.equal(second.memory.search(owner, {}).matches.length, 0);
      second.memory.apply(owner, 'genuinely-new', ops);
      assert.equal(second.memory.search(owner, {}).matches.length, 1);
      assert.ok(second.memory.listFolders().some(f => f.id === folderId));
    } finally { second.db.close(); }
  } finally {
    if (!firstClosed) first.db.close();
    rmSync(dir, { force: true, recursive: true });
  }
});

test('isolates edits and deletes, and resolves without losing observations', () => {
  const { db, memory } = open();
  try {
    memory.apply(owner, 'create', [{ op: 'create', folderId, text: 'Remember distance', observation: 'Original' }]);
    const item = memory.search(owner, {}).matches[0];
    assert.ok(item);
    memory.edit('student-b', item.id, 'No access');
    memory.delete('student-b', item.id);
    memory.apply('student-b', 'resolve', [{ op: 'resolve', id: item.id }]);
    assert.equal(memory.search(owner, {}).matches[0]?.text, 'Remember distance');

    memory.edit(owner, item.id, 'Recall displacement');
    memory.apply(owner, 'move', [{ op: 'update', id: item.id, folderId: 'phy.kinematics.learning-progress',
      tags: ['displacement'], observation: 'Edited' }]);
    assert.equal(memory.search(owner, { category: 'learning-progress' }).matches[0]?.text, 'Recall displacement');
    memory.apply(owner, 'resolved', [{ op: 'resolve', id: item.id, observation: 'Resolved in practice' }]);
    assert.deepEqual(memory.search(owner, {}).matches, []);
    const stored = db.prepare('SELECT status,observations FROM minima_kg_entries WHERE owner=? AND id=?').get(owner,item.id);
    assert.equal(stored?.status, 'resolved');
    assert.deepEqual(JSON.parse(String(stored?.observations)), ['Original', 'Edited', 'Resolved in practice']);
    memory.apply(owner, 'remove', [{ op: 'remove', id: item.id }]);
    assert.equal(db.prepare('SELECT status FROM minima_kg_entries WHERE owner=? AND id=?').get(owner, item.id), undefined);
  } finally { db.close(); }
});

test('relates concepts only through explicit owner-scoped aliases and one-hop connections', () => {
  const { db, memory } = open();
  try {
    memory.apply(owner, 'data', [
      { op: 'create', folderId, text: 'Direct memory', tags: ['Relative velocity'] },
      { op: 'create', folderId, text: 'Related memory', tags: ['Reference frame'] },
      { op: 'create', folderId, text: 'Two hops away', tags: ['Newtonian mechanics'] },
      { op: 'alias', concept: 'Relative velocity', alias: 'RV' },
      { op: 'connect', from: 'Relative velocity', to: 'Reference frame', relation: 'uses' },
      { op: 'connect', from: 'Reference frame', to: 'Newtonian mechanics', relation: 'within' },
    ]);
    assert.deepEqual(memory.search(owner, { concept: 'RV' }).matches.map(m => m.text), ['Direct memory']);
    const related = memory.search(owner, { concept: 'RV', related: true });
    assert.deepEqual(related.matches.map(m => m.text), ['Direct memory', 'Related memory']);
    assert.deepEqual(related.relatedConcepts, ['Reference frame']);
    assert.deepEqual(memory.search('student-b', { concept: 'RV', related: true }), { matches: [], relatedConcepts: [] });
    memory.clear(owner);
    assert.deepEqual(memory.search(owner, { concept: 'RV', related: true }), { matches: [], relatedConcepts: [] });
  } finally { db.close(); }
});

test('daily knowledge updates stay in the exact owner and half-open day; no later or deleted content is emitted', () => {
  const start=Date.parse('2026-12-17T18:30:00.000Z'), end=start+86_400_000;
  let at=start-1;
  const {db}=open();
  const memory=createKnowledgeMemory(db,()=>new Date(at));
  const put=(key:string,text:string,who=owner)=>memory.apply(who,key,[{op:'create',folderId,text,observation:'RAW OBSERVATION'}]);
  const find=(text:string)=>memory.search(owner,{query:text}).matches[0]!.id;
  try {
    put('previous','Previous day material');
    const previous=find('Previous day material');
    at=start;
    put('start','At start');
    put('would-update','Text edited tomorrow');
    const toEdit=find('Text edited tomorrow');
    put('would-delete','Text deleted tomorrow');
    const laterDelete=find('Text deleted tomorrow');
    put('deleted','Delete today secret');
    const deleted=find('Delete today secret');
    put('resolved','Resolve this old confusion');
    const resolved=find('Resolve this old confusion');
    put('other','Wrong owner material','other');
    at=start+20;
    memory.apply(owner,'evidence-only',[{op:'update',id:previous,observation:'Additional evidence only'}]);
    memory.delete(owner,deleted);
    memory.apply(owner,'resolve',[{op:'resolve',id:resolved,observation:'Resolved raw observation'}]);
    at=end-1;
    put('last','At last millisecond');
    at=end;
    put('tomorrow','Beyond the boundary');
    memory.edit(owner,toEdit,'Tomorrow only value');
    memory.delete(owner,laterDelete);
    const result=memory.dailyReportUpdates(owner,start,end);
    assert.deepEqual(result.flatMap(row=>row.summary ? [row.summary] : []).sort(),
      ['At last millisecond','At start','Resolve this old confusion']);
    assert.equal(result.filter(row=>row.change==='deleted').length,1);
    assert.equal(result.filter(row=>row.change==='resolved').length,1);
    assert.ok(result.every(row=>row.chapter==='Kinematics and Relative Motion'&&typeof row.category==='string'));
    const wire=JSON.stringify(result);
    assert.doesNotMatch(wire,/OBSERVATION|Additional evidence|Deleted tomorrow|Delete today|Tomorrow only|Wrong owner|Beyond the boundary|Previous day/i);
    assert.ok(!wire.includes(resolved));
    assert.deepEqual(memory.dailyReportUpdates(owner,start,end+86_400_000),[]);
    assert.deepEqual(memory.dailyReportUpdates(owner,end,end),[]);
  } finally {db.close();}
});

test('daily journal bounds detail, supports metadata-only legacy rows, and honors clear and restore', () => {
  const start=Date.parse('2026-12-17T18:30:00.000Z'), end=start+86_400_000;
  let at=start;
  const {db}=open();
  const memory=createKnowledgeMemory(db,()=>new Date(at));
  try {
    db.prepare("INSERT INTO minima_kg_entries VALUES(?,?,?,?,?,?,?,?,'active')").run(
      owner,'00000000-0000-4000-8000-000000000001',folderId,'Old private context','old private context','[]','[]',new Date(start).toISOString());
    const legacy=memory.dailyReportUpdates(owner,start,end);
    assert.equal(legacy[0]?.change,'updated');
    assert.equal(legacy[0]?.summary,undefined);
    for(let i=0;i<14;i++){
      at++;
      memory.apply(owner,'event'+i,[{op:'create',folderId,text:'New lesson '+i+' '+ 'x'.repeat(180)}]);
    }
    const result=memory.dailyReportUpdates(owner,start,end);
    assert.equal(result.length,12);
    assert.ok(result.every(row=>row.summary?.length===150));
    const backup=memory.exportSnapshot(owner);
    memory.clear(owner,folderId);
    assert.deepEqual(memory.dailyReportUpdates(owner,start,end),[]);
    memory.restoreSnapshot(owner,backup);
    assert.deepEqual(memory.dailyReportUpdates(owner,start,end),[]);
    const restored=backup.entries[0]!;
    memory.edit(owner,restored.id,'New on-device revision');
    assert.deepEqual(memory.dailyReportUpdates(owner,start,end).map(row=>row.summary),['New on-device revision']);
    memory.clear(owner);
    assert.deepEqual(memory.dailyReportUpdates(owner,start,end),[]);
  } finally {db.close();}
});
