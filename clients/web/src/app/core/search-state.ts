import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Criteria, emptyCriteria } from '@omnethry/contracts/search';
import { Session } from './session';

/**
 * The search in progress. It lives here rather than in the address, so that opening a record and
 * coming back finds it, and so that no address ever holds what was typed.
 */
@Injectable({ providedIn: 'root' })
export class SearchState {
  readonly criteria = signal<Criteria>(emptyCriteria());
  /** Asked for each time: it is never saved in a view. */
  readonly includeRestricted = signal(false);
  /** The saved view the criteria came from. */
  readonly viewId = signal<string | null>(null);

  constructor() {
    const session = inject(Session);
    effect(() => {
      // Nothing typed before a lock or sign-out is still on screen after it.
      if (session.view() !== 'shell') untracked(() => this.clear());
    });
    let open = false;
    effect(() => {
      const now = !!session.report()?.protectedUntil;
      // Asked for again each time they are shown.
      if (open && !now) untracked(() => this.includeRestricted.set(false));
      open = now;
    });
  }

  change(patch: Partial<Criteria>): void {
    this.criteria.update((criteria) => ({ ...criteria, ...patch }));
  }

  clear(): void {
    this.criteria.set(emptyCriteria());
    this.includeRestricted.set(false);
    this.viewId.set(null);
  }
}
