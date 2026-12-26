import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Message } from './api';
import { Session } from './session';

export interface Outcome {
  message: Message;
  /** Puts back what was just done, if it can be. */
  undo?: () => Promise<void>;
}

/** What the last action did. It stays until the next one, or until it is dismissed. */
@Injectable({ providedIn: 'root' })
export class Undo {
  private readonly session = inject(Session);
  private readonly current = signal<Outcome | null>(null);
  readonly outcome = this.current.asReadonly();

  constructor() {
    // Nothing from before a lock or sign-out can be undone after it.
    effect(() => {
      if (this.session.view() !== 'shell') untracked(() => this.current.set(null));
    });
  }

  show(message: Message, undo?: () => Promise<void>): void {
    this.current.set({ message, undo });
  }

  dismiss(): void {
    this.current.set(null);
  }
}
