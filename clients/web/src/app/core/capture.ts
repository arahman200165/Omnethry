import { DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { ApiError, describe, Message } from './api';
import { choose, Chosen, Files, Prepared, Uploads } from './files';
import { translate } from './i18n';
import { textLimit } from './records';
import { Session } from './session';
import { Undo } from './undo';

/** One attempt to store a draft. A retry of the same one repeats it, so it cannot store twice. */
interface Attempt {
  draft: string;
  id: string;
  commandId: string;
  occurredAt: string;
}

/**
 * The capture being written, with the files chosen for it. It is held in memory only, so it survives
 * a lock, an expired session or an unreachable host, and is gone when the owner signs out or closes
 * the page.
 */
@Injectable({ providedIn: 'root' })
export class Capture {
  private readonly session = inject(Session);
  private readonly undo = inject(Undo);
  private readonly store = inject(Files);
  private readonly uploads = inject(Uploads);
  private attempt: Attempt | null = null;
  /** Whether the owner has chosen for this capture, so that the host's setting no longer applies. */
  private located = false;

  readonly text = signal('');
  /** Both optional: a project's ID, and a civil date. */
  readonly project = signal('');
  readonly due = signal('');
  readonly restricted = signal(false);
  readonly files = signal<Chosen[]>([]);
  readonly refused = signal<Message[]>([]);
  readonly removeLocation = signal(true);
  readonly open = signal(false);
  readonly saving = signal(false);
  readonly failure = signal<Message | null>(null);

  constructor() {
    // Signing out clears it, and so does a host with no owner. A session that expired does not:
    // the text is out of sight until the owner signs in again.
    effect(() => {
      if (this.session.signOuts() > 0) untracked(() => this.discard());
    });
    effect(() => {
      const view = this.session.view();
      if (view === 'setup') untracked(() => this.discard());
      else if (view !== 'shell') untracked(() => this.open.set(false));
    });

    const warn = (event: BeforeUnloadEvent) => {
      if (this.text().trim() || this.files().length) event.preventDefault();
    };
    addEventListener('beforeunload', warn);
    inject(DestroyRef).onDestroy(() => removeEventListener('beforeunload', warn));
  }

  discard(): void {
    this.text.set('');
    this.project.set('');
    this.due.set('');
    this.restricted.set(false);
    this.files.set([]);
    this.refused.set([]);
    this.located = false;
    this.failure.set(null);
    this.open.set(false);
    this.attempt = null;
  }

  add(picked: Iterable<File>): void {
    const { chosen, refused } = choose(picked, this.files().length);
    if (!this.files().length && chosen.length && !this.located) {
      // The owner's default, read when first needed.
      void this.store
        .overview()
        .then((overview) => {
          if (!this.located) this.removeLocation.set(overview.removeLocation);
        })
        .catch(() => undefined);
    }
    this.files.update((files) => [...files, ...chosen]);
    this.refused.set(refused);
  }

  remove(id: string): void {
    this.files.update((files) => files.filter((file) => file.id !== id));
    this.refused.set([]);
  }

  locate(remove: boolean): void {
    this.located = true;
    this.removeLocation.set(remove);
  }

  /** Stores the draft. Until the host has it, the text and files stay. */
  async save(): Promise<boolean> {
    const text = this.text();
    const files = this.files();
    if (this.saving() || (!text.trim() && !files.length)) return false;
    if (text.length > textLimit) {
      this.failure.set({ key: 'capture.tooLong', values: { limit: textLimit } });
      return false;
    }

    const removeLocation = this.removeLocation();
    const projectId = this.project();
    const due = this.due();
    const restricted = this.restricted();
    const draft = JSON.stringify([text, projectId, due, restricted, removeLocation, files.map((file) => file.id)]);
    if (this.attempt?.draft !== draft) {
      this.attempt = {
        draft,
        id: crypto.randomUUID(),
        commandId: crypto.randomUUID(),
        occurredAt: new Date().toISOString(),
      };
    }
    const { id, commandId, occurredAt } = this.attempt;
    this.saving.set(true);
    this.failure.set(null);
    try {
      const prepared: Prepared[] = [];
      for (const file of files) {
        try {
          const { prepare } = await import('./file-bytes');
          prepared.push(await prepare(file, removeLocation));
        } catch {
          this.failure.set({ key: 'file.refused.unreadable', values: { name: file.name } });
          return false;
        }
      }

      const pictures = files.some((file) => file.type !== 'application/pdf');
      const receipt = await this.session.command(
        'capture.create',
        {
          text,
          source: 'web',
          capturedAt: occurredAt,
          // With nothing written, the record is named for what it holds.
          title: text.trim() ? undefined : translate(pictures ? 'file.title.photo' : 'file.title.pdf'),
          files: prepared.length ? prepared.map((each) => each.declaration) : undefined,
          projectId: projectId || undefined,
          due: due || undefined,
          restricted: restricted || undefined,
        },
        { subjectId: id, commandId, occurredAt },
      );
      if (prepared.length) this.uploads.send(id, prepared);
      // Typed on while it was being sent: that text is a new capture, not yet stored.
      const same =
        this.text() === text &&
        this.files() === files &&
        this.project() === projectId &&
        this.due() === due &&
        this.restricted() === restricted;
      if (same) this.discard();
      const lost = receipt.warnings?.includes('capture.project_unavailable');
      this.undo.show({ key: lost ? 'capture.savedWithoutProject' : 'capture.saved' });
      return true;
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'auth.cancelled')) {
        // The host may have stored it and the answer been lost, so do not say that nothing changed.
        // Saving again is safe either way.
        this.failure.set(
          error instanceof ApiError && error.code === 'host.unreachable'
            ? { key: 'capture.unreachable' }
            : describe(error),
        );
      }
      return false;
    } finally {
      this.saving.set(false);
    }
  }
}
