import { DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { ApiError, describe, Message } from './api';
import { textLimit } from './records';
import { Session } from './session';
import { Undo } from './undo';

/** One attempt to store a draft. A retry of unchanged text repeats it, so it cannot store twice. */
interface Attempt {
  text: string;
  id: string;
  commandId: string;
  occurredAt: string;
}

/**
 * The capture being written. It is held in memory only, so it survives a lock, an expired session
 * or an unreachable host, and is gone when the owner signs out or closes the page.
 */
@Injectable({ providedIn: 'root' })
export class Capture {
  private readonly session = inject(Session);
  private readonly undo = inject(Undo);
  private attempt: Attempt | null = null;

  readonly text = signal('');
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
      if (this.text().trim()) event.preventDefault();
    };
    addEventListener('beforeunload', warn);
    inject(DestroyRef).onDestroy(() => removeEventListener('beforeunload', warn));
  }

  discard(): void {
    this.text.set('');
    this.failure.set(null);
    this.open.set(false);
    this.attempt = null;
  }

  /** Stores the draft. Until the host has it, the text stays. */
  async save(): Promise<boolean> {
    const text = this.text();
    if (this.saving() || !text.trim()) return false;
    if (text.length > textLimit) {
      this.failure.set({ key: 'capture.tooLong', values: { limit: textLimit } });
      return false;
    }

    if (this.attempt?.text !== text) {
      this.attempt = {
        text,
        id: crypto.randomUUID(),
        commandId: crypto.randomUUID(),
        occurredAt: new Date().toISOString(),
      };
    }
    const { id, commandId, occurredAt } = this.attempt;
    this.saving.set(true);
    this.failure.set(null);
    try {
      await this.session.command(
        'capture.create',
        { text, source: 'web', capturedAt: occurredAt },
        { subjectId: id, commandId, occurredAt },
      );
      // Typed on while it was being sent: that text is a new capture, not yet stored.
      if (this.text() === text) this.discard();
      this.undo.show({ key: 'capture.saved' });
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
