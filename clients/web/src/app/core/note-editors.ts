import { DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { titleFrom } from '@omnethry/contracts/markdown';
import { NoteCommand, NoteDraft, NoteSync, NoteTransport, SavedNote } from '@omnethry/contracts/note-sync';
import { Changes } from './changes';
import { DraftStore } from './draft-store';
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
  private readonly count = signal(0);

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
        try {
          const detail = await record();
          saved = detail && savedNote(detail);
        } catch (error) {
          // Out of reach: a stored draft can still be read and worked on.
          if (!draft) throw error;
        }

        return saved || draft ? this.create(id, saved, draft) : null;
      })().finally(() => this.opening.delete(id));
      this.opening.set(id, opening);
    }

    return opening;
  }

  create(id: string, saved: SavedNote | null = null, draft?: NoteDraft, tags?: string[]): NoteSync {
    const sync = new NoteSync({
      noteId: id,
      editorId: crypto.randomUUID(),
      transport: this.transport,
      saved,
      draft,
      tags,
      newId: () => crypto.randomUUID(),
      titleFor: (body) => titleFrom(body, translate('note.untitled')),
    });
    sync.subscribe(() => this.changed(sync));
    this.open.set(id, sync);
    this.count.update((n) => n + 1);
    return sync;
  }

  /** The screen closed: send what is waiting, and forget the note if nothing is left to lose. */
  async leave(sync: NoteSync): Promise<void> {
    await sync.flush();
    if (!sync.dirty && sync.state !== 'saving') this.forget(sync);
  }

  /** Every note with text the host does not have, including ones only kept in this browser. */
  async unsavedDrafts(): Promise<NoteDraft[]> {
    const stored = await this.drafts.all().catch(() => []);
    const open = this.unsaved().map((sync) => sync.draft!);
    return [...open, ...stored.filter((draft) => !this.open.has(draft.noteId))];
  }

  unsaved(): NoteSync[] {
    return [...this.open.values()].filter((sync) => sync.dirty);
  }

  async discard(sync: NoteSync): Promise<void> {
    sync.discard();
    await this.drafts.delete(sync.noteId).catch(() => undefined);
    // A note that was never created has nothing to go back to.
    if (sync.version === 0) this.forget(sync);
  }

  async discardAll(): Promise<void> {
    for (const sync of [...this.open.values()]) this.forget(sync);
    for (const timer of this.writes.values()) clearTimeout(timer);
    this.writes.clear();
    await this.drafts.clear().catch(() => undefined);
  }

  private forget(sync: NoteSync): void {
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
      const draft = sync.draft;
      void (draft ? this.drafts.put(draft) : this.drafts.delete(sync.noteId)).catch(() => undefined);
    };
    // Soon after typing, and at once when there is nothing left to keep.
    if (sync.draft && this.drafts.enabled()) this.writes.set(sync.noteId, setTimeout(store, 500));
    else store();
  }
}
