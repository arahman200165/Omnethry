/**
 * The notes being edited. One stays here for as long as it holds text the computer does not have, so
 * that it survives leaving the screen, and each change is written to the drafts as it is made.
 */
import { titleFrom } from '@omnethry/contracts/markdown';
import { NoteSync, type NoteTransport, type SavedNote } from '@omnethry/contracts/note-sync';
import { ending } from '../device/ending';
import type { HostLink } from '../device/link';
import { native } from '../device/native';
import { t } from '../i18n';
import { fetchRecord, savedNote } from '../records/api';
import { drafts, type StoredDraft } from './drafts';

export interface Session {
  readonly noteId: string;
  readonly sync: NoteSync;
  readonly installationId: string;
  readonly epoch: string;
  readonly tags: string[];
  /** Made from a draft alone, without having seen what the computer holds. */
  blind: boolean;
  /** Of a restricted note, as far as this phone knows. */
  restricted: boolean;
  /** Counts every change, so that a screen knows to redraw. */
  changes: number;
}

const sessions = new Map<string, Session>();
// How many screens show each note. A note can be on more than one, reached through its own links.
const shown = new Map<string, number>();
// Whether restricted records are shown. Their notes are not opened here otherwise.
let revealed = false;
// Told when a session is thrown away, so that a screen showing it asks for another.
const listeners = new Set<() => void>();

export const untitled = (body: string) => titleFrom(body, t('note.untitled'));

function drop(noteId: string): void {
  sessions.get(noteId)?.sync.dispose();
  sessions.delete(noteId);
}

function create(
  link: HostLink,
  noteId: string,
  { saved, draft, tags = [] }: { saved: SavedNote | null; draft?: StoredDraft | null; tags?: string[] },
): Session {
  const { installationId, epoch } = link.pairing;
  const blind = !saved && !!draft && draft.version > 0;
  // Versions from before a restore say nothing now, so the owner compares the two.
  const restored = saved && draft && draft.epoch !== epoch;
  const kept = restored ? { ...draft, version: Math.max(0, Math.min(draft.version, saved.version - 1)) } : draft;

  const transport: NoteTransport = {
    send: (command) =>
      link.command(command.type, command.payload, {
        subjectId: command.noteId,
        commandId: command.commandId,
        occurredAt: command.occurredAt,
        epoch,
      }),
    read: async (id) => savedNote(await fetchRecord(link, id)),
  };
  const sync = new NoteSync({
    noteId,
    editorId: native.randomUuid(),
    transport,
    saved,
    draft: kept ?? undefined,
    newId: () => native.randomUuid(),
    titleFor: untitled,
    tags: draft?.tags ?? tags,
  });
  const session: Session = {
    noteId,
    sync,
    installationId,
    epoch,
    tags: draft?.tags ?? tags,
    blind,
    restricted: !!draft?.restricted,
    changes: 0,
  };

  sync.subscribe(() => {
    session.changes++;
    if (sync.state === 'saved') session.blind = false;
    const unsaved = sync.draft;
    const write = unsaved
      ? drafts.put({
          ...unsaved,
          installationId,
          // Still unchecked against a restore until the computer's text has been seen.
          epoch: session.blind ? draft!.epoch : epoch,
          tags: session.tags,
          restricted: session.restricted,
        })
      : drafts.remove(noteId);
    // A phone that cannot write still holds the text here.
    write.catch(() => undefined);
  });
  if (draft && !sync.draft) void drafts.remove(noteId).catch(() => undefined);

  sessions.set(noteId, session);
  return session;
}

/** The note's session, if it is being edited against the computer and history now paired with. */
function find(link: HostLink, noteId: string): Session | null {
  const session = sessions.get(noteId);
  if (!session) return null;
  if (session.installationId === link.pairing.installationId && session.epoch === link.pairing.epoch) return session;
  drop(noteId);
  return null;
}

export type Opened = { session: Session } | { orphan: StoredDraft } | null;

/**
 * The session for a note: the one already open, or one made from what the computer holds and any
 * draft. `unreachable` allows one from the draft alone. A draft that cannot be edited, because it
 * was written for another computer or its note is gone from view, comes back as an orphan.
 */
async function open(
  link: HostLink,
  noteId: string,
  { saved, unreachable }: { saved: SavedNote | null | undefined; unreachable: boolean },
): Promise<Opened> {
  let session = find(link, noteId);
  if (!session) {
    const draft = await drafts.find(noteId);
    // Another caller may have made it meanwhile.
    session = find(link, noteId);
    if (!session) {
      const foreign = draft && draft.installationId !== link.pairing.installationId;
      if (draft?.restricted && !revealed) return null;
      if (foreign) return { orphan: draft };
      // Nothing was read and it could be: wait for it.
      if (saved === undefined && !unreachable) return null;
      // The computer answered, and has no note where the draft was written against one.
      if (saved === null && !unreachable && draft && draft.version > 0) {
        if (revealed) return { orphan: draft };
        // The computer may be withholding it: kept, and not shown until restricted records are.
        await drafts.restrict(noteId, true);
        return null;
      }
      if (!saved && !draft) return null;
      return { session: create(link, noteId, { saved: saved ?? null, draft }) };
    }
  }

  if (session.blind && saved && session.sync.state !== 'saving') {
    // Now that the computer's text is known, start again from it with what was typed.
    const draft = await drafts.find(noteId);
    // Read after the wait, so that nothing typed during it is lost.
    const typed = session.sync.draft;
    drop(noteId);
    return { session: create(link, noteId, { saved, draft: typed && draft ? { ...draft, ...typed } : draft }) };
  }

  if (saved) session.sync.remote(saved);
  return { session };
}

export const noteSessions = {
  open,
  find,
  /** The notes held open, saved or not. */
  ids: () => [...sessions.keys()],
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  /** A screen is showing the note until the returned function is called. */
  show(noteId: string): () => void {
    shown.set(noteId, (shown.get(noteId) ?? 0) + 1);
    return () => {
      const left = (shown.get(noteId) ?? 1) - 1;
      if (left > 0) {
        shown.set(noteId, left);
        return;
      }
      shown.delete(noteId);
      void noteSessions.release(noteId);
    };
  },
  /** A note that does not exist yet. It is created by the first save. */
  begin: (link: HostLink, noteId: string, tags: string[]) => create(link, noteId, { saved: null, tags }),
  /** No screen shows it: send what is waiting, and forget the session once nothing would be lost. */
  async release(noteId: string): Promise<void> {
    const session = sessions.get(noteId);
    if (!session) return;
    await session.sync.flush().catch(() => undefined);
    if (sessions.get(noteId) === session && !session.sync.dirty && !shown.has(noteId)) drop(noteId);
  },
  /** Throws away the unsaved text of one note. */
  async discard(noteId: string): Promise<void> {
    sessions.get(noteId)?.sync.discard();
    drop(noteId);
    await drafts.remove(noteId);
    for (const listener of listeners) listener();
  },
  reveal(): void {
    revealed = true;
  },
  /** What this phone now knows of a note that is being looked at. */
  async mark(noteId: string, restricted: boolean): Promise<void> {
    const session = sessions.get(noteId);
    if (session) session.restricted = restricted;
    await drafts.restrict(noteId, restricted);
  },
  /** Restricted records are being hidden: what was typed is saved or kept, and nothing stays open. */
  async conceal(): Promise<void> {
    revealed = false;
    for (const [noteId, session] of [...sessions]) {
      if (!session.restricted) continue;
      await session.sync.flush().catch(() => undefined);
      if (sessions.get(noteId) === session) drop(noteId);
    }
  },
  clear(): void {
    revealed = false;
    for (const noteId of [...sessions.keys()]) drop(noteId);
    shown.clear();
  },
};

// The drafts stay on the phone or go with it, but nothing more is sent for a pairing that has ended.
ending.subscribe({ starting: noteSessions.clear, ended: () => undefined });
