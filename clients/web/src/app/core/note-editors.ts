import { DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { titleFrom } from '@omnethry/contracts/markdown';
import { ApiError } from './api';
import { NoteCommand, NoteDraft, NoteSync, NoteTransport, SavedNote } from '@omnethry/contracts/note-sync';
import { Changes } from './changes';
import { DraftStore, KeptDraft } from './draft-store';
import { translate } from './i18n';
import { RecordDetail, Records } from './records';
import { Session } from './session';

export function savedNote(record: RecordDetail): SavedNote | null {
  return record.note ? { title: record.title, body: record.note.body, version: Number(record.note.version) } : null;
}

/**
 * The notes being edited. They live outside the screens, so that unsaved text survives moving
 * about, a lock and an unreachable host. Like a capture, it is gone when the owner signs out.
 */
@Injectable({ providedIn: 'root' })
export class NoteEditors {
  private readonly records = inject(Records);
  private readonly session = inject(Session);
  private readonly drafts = inject(DraftStore);
  private readonly open = new Map<string, NoteSync>();
  private readonly opening = new Map<string, Promise<NoteSync | null>>();
  private readonly writes = new Map<string, ReturnType<typeof setTimeout>>();
  /** How many screens show each editor. */
  private readonly shown = new Map<NoteSync, number>();
  /** Where each editor keeps its draft, and the stored draft it was opened from. */
  private readonly kept = new Map<NoteSync, { key: string; from?: { key: string; savedAt: number } }>();
  private readonly count = signal(0);

  private readonly gone = signal<ReadonlySet<string>>(new Set());
  /** Notes deleted for good, for a screen that may still be showing one. */
  readonly purged = this.gone.asReadonly();

  /** Changes whenever any note's state does. */
  readonly changes = this.count.asReadonly();

  private readonly transport: NoteTransport = {
    send: (command: NoteCommand) =>
      this.session.command(command.type, command.payload, {
        subjectId: command.noteId,
        commandId: command.commandId,
        occurredAt: command.occurredAt,
      }),
    read: async (noteId) => savedNote(await this.records.get(noteId)),
  };

  constructor() {
    this.drafts.openEdits = () => this.unsaved().length > 0;
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic, id }) => {
        if (topic === 'record' && id && this.open.has(id)) void this.follow(id);
        else if (topic === 'resync') for (const open of this.open.keys()) void this.follow(open);
      });

    // Signing out throws unsaved text away, and so does a host with no owner.
    effect(() => {
      if (this.session.signOuts() > 0) untracked(() => void this.discardAll());
    });
    effect(() => {
      if (this.session.view() === 'setup') untracked(() => void this.discardAll());
    });

    this.session.onProtectedClosed(() => this.conceal());

    const warn = (event: BeforeUnloadEvent) => {
      if (this.unsaved().length > 0) event.preventDefault();
    };
    addEventListener('beforeunload', warn);
    inject(DestroyRef).onDestroy(() => removeEventListener('beforeunload', warn));
  }

  /** The editor of a note, or null if there is no note there. */
  load(id: string, record: () => Promise<RecordDetail | null>): Promise<NoteSync | null> {
    const existing = this.open.get(id);
    if (existing) return Promise.resolve(existing);

    let opening = this.opening.get(id);
    if (!opening) {
      opening = (async () => {
        const draft = await this.drafts.get(id).catch(() => undefined);
        let saved: SavedNote | null = null;
        let reached = false;
        try {
          const detail = await record();
          reached = true;
          saved = detail && savedNote(detail);
        } catch (error) {
          // Out of reach: a stored draft can still be read and worked on.
          if (!draft) throw error;
        }

        // A draft of a note that the host no longer gives out is kept, and not shown.
        const hidden = !saved && draft && draft.version > 0 && reached;
        return !hidden && (saved || draft) ? this.create(id, saved, draft) : null;
      })().finally(() => this.opening.delete(id));
      this.opening.set(id, opening);
    }

    return opening;
  }

  create(id: string, saved: SavedNote | null = null, draft?: NoteDraft | KeptDraft, tags?: string[]): NoteSync {
    const editorId = crypto.randomUUID();
    const sync = new NoteSync({
      noteId: id,
      editorId,
      transport: this.transport,
      saved,
      draft,
      tags,
      newId: () => crypto.randomUUID(),
      titleFor: (body) => titleFrom(body, translate('note.untitled')),
    });
    const from = draft && 'key' in draft ? { key: draft.key, savedAt: draft.savedAt } : undefined;
    this.kept.set(sync, { key: `${id}/${editorId}`, from });
    sync.subscribe(() => this.changed(sync));
    this.open.set(id, sync);
    // A stored draft that says nothing new has no reason to stay.
    if (from && !sync.dirty) void this.drafts.delete(from.key, from.savedAt).catch(() => undefined);
    this.count.update((n) => n + 1);
    return sync;
  }

  /** A screen is showing the editor, until it calls `leave`. */
  hold(sync: NoteSync): void {
    this.shown.set(sync, (this.shown.get(sync) ?? 0) + 1);
  }

  /** The screen closed: send what is waiting, and forget the note if nothing is left to lose. */
  async leave(sync: NoteSync): Promise<void> {
    const left = (this.shown.get(sync) ?? 1) - 1;
    this.shown.set(sync, left);
    await sync.flush();
    // It may have been opened again while that was on its way.
    if (!this.shown.get(sync) && !sync.dirty && sync.state !== 'saving') this.forget(sync);
  }

  /** Every note with text the host does not have, including ones only kept in this browser. */
  async unsavedDrafts(): Promise<NoteDraft[]> {
    const stored = await this.drafts.all().catch(() => []);
    const drafts = new Map<string, NoteDraft>();
    for (const sync of this.unsaved()) drafts.set(sync.noteId, sync.draft!);
    for (const draft of stored)
      if (!this.open.has(draft.noteId) && !drafts.has(draft.noteId)) drafts.set(draft.noteId, draft);
    return [...drafts.values()];
  }

  /** The notes this browser holds anything of, for asking whether they are still there. */
  async heldIds(): Promise<string[]> {
    const stored = await this.drafts.all().catch(() => []);
    return [...new Set([...this.open.keys(), ...stored.map((draft) => draft.noteId)])];
  }

  /** Drops everything held of records that were deleted for good. Says whether unsaved text went. */
  async purge(ids: ReadonlySet<string>): Promise<boolean> {
    this.gone.update((known) => new Set([...known, ...ids]));
    let lost = false;
    for (const sync of [...this.open.values()]) {
      if (!ids.has(sync.noteId)) continue;
      lost ||= sync.dirty;
      sync.discard();
      this.forget(sync);
    }

    for (const draft of await this.drafts.all().catch(() => [])) {
      if (!ids.has(draft.noteId)) continue;
      lost = true;
      await this.drafts.delete(draft.key).catch(() => undefined);
    }

    return lost;
  }

  unsaved(): NoteSync[] {
    return [...this.open.values()].filter((sync) => sync.dirty);
  }

  /**
   * Throws unsaved text away. Says false if the editor went with it, either because the note was
   * never created or because the host's copy was never read and has to be fetched afresh.
   */
  async discard(sync: NoteSync): Promise<boolean> {
    const keep = sync.version > 0 && !sync.unseen;
    const kept = this.kept.get(sync);
    sync.discard();
    if (kept) {
      await this.drafts.delete(kept.key).catch(() => undefined);
      if (kept.from) await this.drafts.delete(kept.from.key, kept.from.savedAt).catch(() => undefined);
    }
    if (!keep) this.forget(sync);
    return keep;
  }

  /**
   * Restricted records have been hidden. Editors of notes that can no longer be read are dropped,
   * after their unsaved text is put away, encrypted, to come back when they are shown again.
   */
  async conceal(): Promise<void> {
    for (const sync of [...this.open.values()]) {
      if (sync.version === 0) continue;
      try {
        await this.records.get(sync.noteId);
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) continue;
        clearTimeout(this.writes.get(sync.noteId));
        this.writes.delete(sync.noteId);
        await this.keep(sync).catch(() => undefined);
        this.forget(sync);
      }
    }
  }

  async discardAll(): Promise<void> {
    for (const sync of [...this.open.values()]) this.forget(sync);
    for (const timer of this.writes.values()) clearTimeout(timer);
    this.writes.clear();
    this.kept.clear();
    await this.drafts.clear().catch(() => undefined);
  }

  private forget(sync: NoteSync): void {
    clearTimeout(this.writes.get(sync.noteId));
    this.shown.delete(sync);
    this.kept.delete(sync);
    sync.dispose();
    this.open.delete(sync.noteId);
    this.count.update((n) => n + 1);
  }

  private async follow(id: string): Promise<void> {
    const sync = this.open.get(id);
    if (!sync || sync.version === 0) return;
    try {
      sync.remote(savedNote(await this.records.get(id)));
    } catch {
      // Unreachable or locked; saving says so for itself.
    }
  }

  private changed(sync: NoteSync): void {
    this.count.update((n) => n + 1);
    clearTimeout(this.writes.get(sync.noteId));
    const store = () => {
      this.writes.delete(sync.noteId);
      void this.keep(sync).catch(() => undefined);
    };
    // Soon after typing, and at once when there is nothing left to keep.
    if (sync.draft && this.drafts.enabled()) this.writes.set(sync.noteId, setTimeout(store, 500));
    else store();
  }

  private async keep(sync: NoteSync): Promise<void> {
    const kept = this.kept.get(sync);
    if (!kept) return;
    const draft = sync.draft;
    if (draft) await this.drafts.put(draft, kept.key);
    else await this.drafts.delete(kept.key);

    // What this editor was opened from is now held here, unless another tab has written to it since.
    const { from } = kept;
    if (from) {
      kept.from = undefined;
      await this.drafts.delete(from.key, from.savedAt);
    }
  }
}
