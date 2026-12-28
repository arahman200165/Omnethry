import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Session } from './session';

const key = 'omnethry.recentSearches';
const most = 8;

/**
 * What was searched for lately, on this browser only and only if the owner turns it on. Turning it
 * off, or signing out, forgets them.
 */
@Injectable({ providedIn: 'root' })
export class RecentSearches {
  /** Null while the owner has not turned it on. */
  private readonly stored = signal<string[] | null>(read());

  readonly list = this.stored.asReadonly();

  constructor() {
    const session = inject(Session);
    // A session that only expired keeps them, as it keeps a draft.
    effect(() => {
      if (session.signOuts() > 0 || session.view() === 'setup') {
        untracked(() => {
          if (this.stored()) this.write([]);
        });
      }
    });
  }

  enable(on: boolean): void {
    this.write(on ? (this.stored() ?? []) : null);
  }

  /** Forgets what was searched for, without turning the remembering off. */
  clear(): void {
    if (this.stored()?.length) this.write([]);
  }

  add(query: string): void {
    const list = this.stored();
    const text = query.trim();
    if (!list || !text) return;
    this.write([text, ...list.filter((other) => other !== text)].slice(0, most));
  }

  private write(list: string[] | null): void {
    this.stored.set(list);
    try {
      if (list) localStorage.setItem(key, JSON.stringify(list));
      else localStorage.removeItem(key);
    } catch {
      // Blocked storage keeps them for this tab only.
    }
  }
}

function read(): string[] | null {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? 'null') as unknown;
    return Array.isArray(stored) ? stored.filter((item) => typeof item === 'string') : null;
  } catch {
    return null;
  }
}
