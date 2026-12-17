import type { DatabaseSync } from 'node:sqlite';
import catalog from '../core/minima-jee-folders-v1.json';

type FolderKind = 'subject' | 'chapter' | 'category';

/**
 * Install only the fixed folder hierarchy. The catalog contains no student data.
 * Missing rows are repaired on start; an existing ID is never relabelled or moved.
 */
export function seedKnowledgeFolders(db: DatabaseSync) {
  db.exec('SAVEPOINT minima_jee_folders_v1');
  try {
    db.exec(
      "CREATE TABLE IF NOT EXISTS minima_kg_folders (" +
        "id TEXT NOT NULL PRIMARY KEY, " +
        "parent_id TEXT REFERENCES minima_kg_folders(id), " +
        "kind TEXT NOT NULL CHECK (kind IN ('subject', 'chapter', 'category')), " +
        "name TEXT NOT NULL, " +
        "position INTEGER NOT NULL CHECK (position > 0), " +
        "CHECK ((kind='subject') = (parent_id IS NULL)), " +
        "UNIQUE(parent_id, name)); " +
      "CREATE INDEX IF NOT EXISTS minima_kg_folders_parent_order ON minima_kg_folders(parent_id, position);"
    );
    const insert = db.prepare(
      'INSERT INTO minima_kg_folders (id, parent_id, kind, name, position) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING'
    );
    const add = (id: string, parent: string | null, kind: FolderKind, name: string, position: number) =>
      insert.run(id, parent, kind, name, position);
    for (const [subjectIndex, subject] of catalog.subjects.entries()) {
      add(subject.id, null, 'subject', subject.name, subjectIndex + 1);
      for (const [chapterIndex, chapter] of subject.chapters.entries()) {
        add(chapter.id, subject.id, 'chapter', chapter.name, chapterIndex + 1);
        for (const [categoryIndex, category] of catalog.categories.entries()) {
          add(chapter.id + '.' + category.key, chapter.id, 'category', category.name, categoryIndex + 1);
        }
      }
    }
    db.exec('RELEASE minima_jee_folders_v1');
  } catch (error) {
    db.exec('ROLLBACK TO minima_jee_folders_v1; RELEASE minima_jee_folders_v1');
    throw error;
  }
}