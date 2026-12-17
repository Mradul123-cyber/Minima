import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { MemoryEntry, MemoryFolder, MemoryOp, MemoryResult, MemorySearch } from '../core/knowledge-memory';
import catalog from '../core/minima-jee-folders-v1.json';
import type { MemorySnapshot } from '../core/studio-backup';

const globalFolders: MemoryFolder[] = [
  { id: 'global', parentId: null, kind: 'global', name: 'Global', position: 4 },
  ...catalog.categories.flatMap((item, i): MemoryFolder[] => item.key === 'conceptual-misunderstandings'
    ? [] : [{ id: 'global.' + item.key, parentId: 'global', kind: 'category', name: item.name, position: i + 1 }]),
];
const profileOrder = ['learning-preferences', 'goals', 'learning-progress'];
const normalize = (s: string) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const categoryKey = (id: string) => id.slice(id.lastIndexOf('.') + 1);
const timestamp = () => new Date().toISOString();
function unique(values: string[]): string[] {
  const seen = new Set<string>();
  return values.flatMap(value => {
    const key = normalize(value);
    if (!key || seen.has(key)) return [];
    seen.add(key);
    return [value.trim()];
  });
}

function required(value: string, description: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Missing ' + description);
  return value.trim();
}

type MemoryRow = { id: string; folder_id: string; text: string; tags: string; observations: string; updated_at: string; status: 'active' | 'resolved' };
type AliasRow = { concept: string; alias: string };
type EdgeRow = { from_label: string; to_label: string };

function strings(value: string): string[] {
  try {
    const result: unknown = JSON.parse(value);
    return Array.isArray(result) ? result.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
}

function entry(row: MemoryRow): MemoryEntry {
  return { id: row.id, folderId: row.folder_id, text: row.text, tags: strings(row.tags),
    observations: strings(row.observations), updatedAt: row.updated_at };
}

export function createKnowledgeMemory(db: DatabaseSync) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS minima_kg_entries (owner TEXT NOT NULL, id TEXT NOT NULL, folder_id TEXT NOT NULL, " +
      "text TEXT NOT NULL, normalized_text TEXT NOT NULL, tags TEXT NOT NULL, observations TEXT NOT NULL, " +
      "updated_at TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('active','resolved')), PRIMARY KEY(owner,id));" +
    "CREATE UNIQUE INDEX IF NOT EXISTS minima_kg_entries_active_unique " +
      "ON minima_kg_entries (owner,folder_id,normalized_text) WHERE status='active';" +
    "CREATE INDEX IF NOT EXISTS minima_kg_entries_owner_folder_status " +
      "ON minima_kg_entries (owner,folder_id,status,updated_at);" +
    "CREATE TABLE IF NOT EXISTS minima_kg_aliases (owner TEXT NOT NULL, concept_key TEXT NOT NULL, alias_key TEXT NOT NULL," +
      "concept TEXT NOT NULL, alias TEXT NOT NULL, PRIMARY KEY(owner,concept_key,alias_key));" +
    "CREATE TABLE IF NOT EXISTS minima_kg_edges (owner TEXT NOT NULL, from_key TEXT NOT NULL, to_key TEXT NOT NULL," +
      "relation_key TEXT NOT NULL, from_label TEXT NOT NULL, to_label TEXT NOT NULL, relation TEXT NOT NULL," +
      "PRIMARY KEY(owner,from_key,to_key,relation_key));" +
    "CREATE TABLE IF NOT EXISTS minima_kg_replay (owner TEXT NOT NULL, replay_key TEXT NOT NULL, PRIMARY KEY(owner,replay_key));",
  );

  const catalogRows = db.prepare("SELECT id,parent_id AS parentId,kind,name,position FROM minima_kg_folders " +
    "WHERE NOT (kind='category' AND id LIKE '%.goals') ORDER BY position,id");
  const byId = db.prepare('SELECT * FROM minima_kg_entries WHERE owner=? AND id=?');
  const existing = db.prepare(
    "SELECT * FROM minima_kg_entries WHERE owner=? AND folder_id=? AND normalized_text=? AND status='active'",
  );
  const create = db.prepare("INSERT INTO minima_kg_entries VALUES (?,?,?,?,?,?,?,?,'active')");
  const change = db.prepare("UPDATE minima_kg_entries SET folder_id=?,text=?,normalized_text=?,tags=?,observations=?,updated_at=?,status=? WHERE owner=? AND id=?");
  const remove = db.prepare('DELETE FROM minima_kg_entries WHERE owner=? AND id=?');
  const dedupe = db.prepare('INSERT INTO minima_kg_replay VALUES (?,?) ON CONFLICT DO NOTHING');
  const alias = db.prepare('INSERT INTO minima_kg_aliases VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING');
  const connect = db.prepare('INSERT INTO minima_kg_edges VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING');
  const ownerAliases = db.prepare('SELECT concept,alias FROM minima_kg_aliases WHERE owner=? ORDER BY concept_key,alias_key');
  const ownerEdges = db.prepare('SELECT from_label,to_label FROM minima_kg_edges WHERE owner=? ORDER BY from_key,to_key,relation_key');
  const ownedRows = db.prepare("SELECT * FROM minima_kg_entries WHERE owner=? AND status='active' ORDER BY updated_at DESC, rowid DESC");

  function listFolders(): MemoryFolder[] {
    const seeded = catalogRows.all() as unknown as MemoryFolder[];
    const all = [...seeded, ...globalFolders];
    const children = new Map<string | null, MemoryFolder[]>();
    for (const folder of all) {
      const list = children.get(folder.parentId) ?? [];
      list.push(folder);
      children.set(folder.parentId, list);
    }
    const output: MemoryFolder[] = [];
    const descend = (id: string | null) => {
      const items = children.get(id) ?? [];
      items.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
      for (const folder of items) {
        output.push({ ...folder });
        descend(folder.id);
      }
    };
    descend(null);
    return output;
  }

  function scoped(sql: () => void) {
    db.exec('SAVEPOINT minima_kg_write');
    try {
      sql();
      db.exec('RELEASE minima_kg_write');
    } catch (error) {
      db.exec('ROLLBACK TO minima_kg_write; RELEASE minima_kg_write;');
      throw error;
    }
  }

  function update(owner: string, row: MemoryRow, values: {
    text?: string; folderId?: string; tags?: string[]; observation?: string; status?: MemoryRow['status'];
  }) {
    const text = values.text === undefined ? row.text : required(values.text, 'memory text');
    const tags = values.tags === undefined ? strings(row.tags) : unique(values.tags);
    const observations = values.observation === undefined
      ? strings(row.observations) : unique([...strings(row.observations), required(values.observation, 'observation')]);
    change.run(values.folderId ?? row.folder_id, text, normalize(text), JSON.stringify(tags), JSON.stringify(observations),
      timestamp(), values.status ?? row.status, owner, row.id);
  }

  function apply(ownerInput: string, replayKeyInput: string, ops: MemoryOp[]) {
    const owner = required(ownerInput, 'owner');
    const replayKey = required(replayKeyInput, 'replay key');
    scoped(() => {
      if (!dedupe.run(owner, replayKey).changes) return;
      const folders = new Map(listFolders().map(item => [item.id, item]));
      const writable = (id: string) => {
        if (folders.get(id)?.kind !== 'category') throw new Error('Unknown or non-writable memory folder: ' + id);
        return id;
      };
      for (const operation of ops) {
        if (operation.op === 'create') {
          const folderId = writable(operation.folderId);
          const text = required(operation.text, 'memory text');
          const key = normalize(text);
          const row = existing.get(owner, folderId, key) as MemoryRow | undefined;
          if (row) {
            update(owner, row, {
              tags: [...strings(row.tags), ...(operation.tags ?? [])],
              observation: operation.observation,
            });
          } else {
            const observations = operation.observation === undefined ? [] : [required(operation.observation, 'observation')];
            create.run(owner, randomUUID(), folderId, text, key, JSON.stringify(unique(operation.tags ?? [])),
              JSON.stringify(observations), timestamp());
          }
        } else if (operation.op === 'alias') {
          const concept = required(operation.concept, 'concept');
          const aliasLabel = required(operation.alias, 'alias');
          if (normalize(concept) !== normalize(aliasLabel)) alias.run(owner, normalize(concept), normalize(aliasLabel), concept, aliasLabel);
        } else if (operation.op === 'connect') {
          const from = required(operation.from, 'source concept');
          const to = required(operation.to, 'target concept');
          const relation = required(operation.relation, 'relation');
          if (normalize(from) !== normalize(to)) connect.run(owner, normalize(from), normalize(to), normalize(relation), from, to, relation);
        } else if (operation.op === 'remove') {
          remove.run(owner, operation.id);
        } else {
          const row = byId.get(owner, operation.id) as MemoryRow | undefined;
          if (!row) continue;
          if (operation.op === 'resolve') update(owner, row, { status: 'resolved', observation: operation.observation });
          else if (operation.op === 'update') update(owner, row, {
            text: operation.text,
            folderId: operation.folderId === undefined ? undefined : writable(operation.folderId),
            tags: operation.tags,
            observation: operation.observation,
          });
        }
      }
    });
  }

  function search(ownerInput: string, filter: MemorySearch): MemoryResult {
    const owner = required(ownerInput, 'owner');
    const folders = new Map(listFolders().map(folder => [folder.id, folder]));
    function under(folderId: string, ancestor: string): boolean {
      let folder: MemoryFolder | undefined = folders.get(folderId);
      while (folder) {
        if (folder.id === ancestor) return true;
        folder = folder.parentId === null ? undefined : folders.get(folder.parentId);
      }
      return false;
    }

    const aliases = ownerAliases.all(owner) as AliasRow[];
    const edges = filter.related ? ownerEdges.all(owner) as EdgeRow[] : [];
    const wanted = filter.concept?.trim();
    const wantKey = wanted ? normalize(wanted) : '';
    // Aliases identify the same concept; connections are a separate one-hop expansion.
    const equivalent = new Set<string>();
    if (wantKey) {
      equivalent.add(wantKey);
      let previousSize = 0;
      while (previousSize !== equivalent.size) {
        previousSize = equivalent.size;
        for (const item of aliases) {
          const a = normalize(item.concept);
          const b = normalize(item.alias);
          if (equivalent.has(a) || equivalent.has(b)) { equivalent.add(a); equivalent.add(b); }
        }
      }
    }
    const relatedLabels = new Map<string, string>();
    function addRelated(label: string, comparable: Set<string>) {
      const key = normalize(label);
      if (!comparable.has(key) && relatedLabels.size < 12) relatedLabels.set(key, label);
    }
    if (filter.related && wantKey) {
      for (const edge of edges) {
        if (equivalent.has(normalize(edge.from_label))) addRelated(edge.to_label, equivalent);
        if (equivalent.has(normalize(edge.to_label))) addRelated(edge.from_label, equivalent);
      }
    }
    // Include aliases of connected concepts in matching without extending to further connections.
    const connectedTerms = new Set(relatedLabels.keys());
    for (const item of aliases) {
      const a = normalize(item.concept);
      const b = normalize(item.alias);
      if (relatedLabels.has(a) || relatedLabels.has(b)) { connectedTerms.add(a); connectedTerms.add(b); }
    }
    const terms = filter.query?.trim() ? normalize(filter.query).split(' ') : [];
    const rows = ownedRows.all(owner) as MemoryRow[];
    const matches: Array<{ item: MemoryEntry; rank: number }> = [];
    for (const row of rows) {
      const folder = folders.get(row.folder_id);
      if (folder?.kind !== 'category') continue;
      const global = folder.parentId === 'global';
      if ((filter.scope === 'global' && !global) || (filter.scope === 'chapter' && global) ||
        (filter.folderId && !under(folder.id, filter.folderId)) ||
        (filter.chapterId && folder.parentId !== filter.chapterId) ||
        (filter.subjectId && !under(folder.id, filter.subjectId)) ||
        (filter.category && categoryKey(folder.id) !== filter.category)) continue;
      const item = entry(row);
      const normalizedText = normalize(item.text);
      const tags = item.tags.map(normalize);
      const matchConcept = (key: string) => tags.includes(key) ||
        (' ' + normalizedText.replace(/[^\p{L}\p{N}^+_-]+/gu, ' ') + ' ').includes(' ' + key + ' ');
      const direct = !wantKey || Array.from(equivalent).some(matchConcept);
      if (!direct && !Array.from(connectedTerms).some(matchConcept)) continue;
      const full = [normalizedText, ...tags, ...item.observations.map(normalize)].join(' ');
      if (!terms.every(word => full.includes(word))) continue;
      matches.push({ item, rank: direct ? 0 : 1 });
    }
    matches.sort((a, b) => a.rank - b.rank);
    const max = Number.isFinite(filter.limit) ? Math.max(0, Math.min(100, Math.floor(filter.limit ?? 10))) : 10;
    return { matches: matches.slice(0, max).map(match => match.item), relatedConcepts: [...relatedLabels.values()] };
  }

  return {
    listFolders,
    search,
    restoreSnapshot(ownerInput:string,snapshot:MemorySnapshot) {
      const owner=required(ownerInput,'owner');
      const categories=new Set(listFolders().filter(row=>row.kind==='category').map(row=>row.id));
      if(snapshot.entries.some(row=>!categories.has(row.folderId)))throw new Error('Unknown memory category in backup.');
      scoped(()=>{
        db.prepare('DELETE FROM minima_kg_entries WHERE owner=?').run(owner);
        db.prepare('DELETE FROM minima_kg_aliases WHERE owner=?').run(owner);
        db.prepare('DELETE FROM minima_kg_edges WHERE owner=?').run(owner);
        const insert=db.prepare('INSERT INTO minima_kg_entries VALUES (?,?,?,?,?,?,?,?,?)');
        for(const row of snapshot.entries)insert.run(owner,row.id,row.folderId,row.text,normalize(row.text),
          JSON.stringify(row.tags),JSON.stringify(row.observations),row.updatedAt,row.status);
        for(const row of snapshot.aliases)alias.run(owner,normalize(row.concept),normalize(row.alias),row.concept,row.alias);
        for(const row of snapshot.relationships)connect.run(owner,normalize(row.from),normalize(row.to),normalize(row.relation),row.from,row.to,row.relation);
      });
    },
    exportSnapshot(ownerInput:string) {
      const owner=required(ownerInput,'owner');
      const entries=(db.prepare('SELECT id,folder_id,text,tags,observations,updated_at,status FROM minima_kg_entries WHERE owner=? ORDER BY updated_at DESC,id').all(owner) as MemoryRow[])
        .map(row=>({...entry(row),status:row.status}));
      const aliases=ownerAliases.all(owner) as AliasRow[];
      const relationships=db.prepare('SELECT from_label AS "from",to_label AS "to",relation FROM minima_kg_edges WHERE owner=? ORDER BY from_key,to_key,relation_key').all(owner) as {from:string;to:string;relation:string}[];
      return {folders:listFolders(),entries,aliases,relationships};
    },
    profile(ownerInput: string): MemoryEntry[] {
      const owner = required(ownerInput, 'owner');
      const rows = (ownedRows.all(owner) as MemoryRow[]).map(entry);
      return profileOrder.flatMap(key => rows.filter(item => item.folderId === 'global.' + key).slice(0, 2))
        .slice(0, 5).map(item => ({ ...item, text: item.text.slice(0, 180), tags: item.tags.slice(0, 4), observations: [] }));
    },
    apply,
    edit(ownerInput: string, id: string, text: string) {
      const owner = required(ownerInput, 'owner');
      const row = byId.get(owner, id) as MemoryRow | undefined;
      if (row) update(owner, row, { text });
    },
    delete(ownerInput: string, id: string) {
      remove.run(required(ownerInput, 'owner'), id);
    },
    clear(ownerInput: string, folderId?: string) {
      const owner = required(ownerInput, 'owner');
      scoped(() => {
        if (folderId === undefined) {
          db.prepare('DELETE FROM minima_kg_entries WHERE owner=?').run(owner);
          db.prepare('DELETE FROM minima_kg_aliases WHERE owner=?').run(owner);
          db.prepare('DELETE FROM minima_kg_edges WHERE owner=?').run(owner);
          return;
        }
        const folders = listFolders();
        const descendants = new Set([folderId]);
        if (!folders.some(folder => folder.id === folderId)) return;
        for (const folder of folders) {
          if (folder.parentId !== null && descendants.has(folder.parentId)) descendants.add(folder.id);
        }
        const deleteByFolder = db.prepare('DELETE FROM minima_kg_entries WHERE owner=? AND folder_id=?');
        for (const id of descendants) deleteByFolder.run(owner, id);
      });
    },
  };
}

export type KnowledgeMemoryStore = ReturnType<typeof createKnowledgeMemory>;
