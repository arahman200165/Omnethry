import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Session } from './session';

export type MenuStep = 'menu' | 'due' | 'remind' | 'project' | 'swap' | 'sensitivity';

export interface MenuState {
  id: string;
  step: MenuStep;
  /** The day a task is being committed to, while asking which to give up. */
  date?: string;
}

/** The one menu of actions, opened on any record from any list. */
@Injectable({ providedIn: 'root' })
export class RecordMenu {
  private readonly current = signal<MenuState | null>(null);
  readonly state = this.current.asReadonly();

  constructor() {
    const session = inject(Session);
    effect(() => {
      if (session.view() !== 'shell') untracked(() => this.close());
    });
  }

  /** From a button, or from a right click, whose own menu it replaces. */
  open(id: string, event?: Event, step: MenuStep = 'menu', date?: string): void {
    event?.preventDefault();
    this.current.set({ id, step, date });
  }

  close(): void {
    this.current.set(null);
  }
}
