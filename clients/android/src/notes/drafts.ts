/**
 * Note text that has not reached the computer, in the encrypted database. It is never sent from
 * here: only the owner, with the note open, sends it.
 */
import type { NoteDraft } from '@omnethry/contracts/note-sync';
import { store } from '../device/store';

export interface StoredDraft extends NoteDraft {
  /** The computer it was written for, and the history of it that `version` counts in. */
  installationId: string;
  epoch: string;
  /** For a note that does not exist yet. */
  tags: string[];
  /** Of a restricted note: kept like any other, and shown only while restricted records are. */
  restricted?: boolean;
}

interface Row {
  note_id: string;
  installation_id: string;
  epoch: string;
  version: number;
  title: string;
  body: string;
  tags: string;
  restricted: number;
}

const read = (row: Row): StoredDraft => ({
  noteId: row.note_id,
  installationId: row.installation_id,
  epoch: row.epoch,
  version: row.version,
  title: row.title,
  body: row.body,
  tags: JSON.parse(row.tags) as string[],
  restricted: row.restricted === 1,
});

const listeners = new Set<() => void>();
// Writes follow each keystroke, so they go one at a time and the last one wins.
let writes: Promise<unknown> = Promise.resolve();

function write(sql: string, ...params: (string | number)[]): Promise<void> {
  const next = writes.then(async () => {
    await store.use(async (db) => {
      await db.runAsync(sql, ...params);
    }, undefined);
    for (const listener of listeners) listener();
  });
  writes = next.catch(() => undefined);
  return next;
}

/** After everything already on its way has been written. */
const settled = <T>(work: () => Promise<T>): Promise<T> => writes.then(work);

export const drafts = {
  list: (): Promise<StoredDraft[]> =>
    settled(() =>
      store.use(
        async (db) => (await db.getAllAsync<Row>('SELECT * FROM draft ORDER BY updated_at DESC, note_id')).map(read),
        [] as StoredDraft[],
      ),
    ),

  find: (noteId: string): Promise<StoredDraft | null> =>
    settled(() =>
      store.use(async (db) => {
        const row = await db.getFirstAsync<Row>('SELECT * FROM draft WHERE note_id = ?', noteId);
        return row ? read(row) : null;
      }, null),
    ),

  count: (): Promise<number> =>
    settled(() =>
      store.use(async (db) => (await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM draft'))?.n ?? 0, 0),
    ),

  put: (draft: StoredDraft): Promise<void> =>
    write(
      `INSERT OR REPLACE INTO draft (note_id, installation_id, epoch, version, title, body, tags, restricted, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      draft.noteId,
      draft.installationId,
      draft.epoch,
      draft.version,
      draft.title,
      draft.body,
      JSON.stringify(draft.tags),
      draft.restricted ? 1 : 0,
      Date.now(),
    ),

  remove: (noteId: string): Promise<void> => write('DELETE FROM draft WHERE note_id = ?', noteId),

  restrict: (noteId: string, restricted: boolean): Promise<void> =>
    write(
      'UPDATE draft SET restricted = ? WHERE note_id = ? AND restricted <> ?',
      restricted ? 1 : 0,
      noteId,
      restricted ? 1 : 0,
    ),

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
