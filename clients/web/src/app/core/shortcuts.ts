import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActionId, actionCatalog } from './actions';
import { call } from './api';
import { API_CLIENT } from './api-client';
import { Changes } from './changes';
import { Session } from './session';

const named: Partial<Record<string, string>> = {
  Slash: '/',
  Period: '.',
  Comma: ',',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Equal: '=',
  Minus: '-',
  Enter: 'Enter',
  Space: 'Space',
};

/**
 * The keys pressed, written as bindings are. It reads the physical key, so that a binding stays put
 * when another keyboard layout is in use.
 */
export function pressed(event: KeyboardEvent): string | null {
  const key =
    /^Key([A-Z])$/.exec(event.code)?.[1] ??
    /^Digit([0-9])$/.exec(event.code)?.[1] ??
    /^(F(?:[1-9]|1[0-2]))$/.exec(event.code)?.[1] ??
    named[event.code];
  if (!key) return null;
  const held = [
    event.ctrlKey || event.metaKey ? 'Mod' : null,
    event.altKey ? 'Alt' : null,
    event.shiftKey ? 'Shift' : null,
  ];
  return [...held.filter(Boolean), key].join('+');
}

/** A binding needs Ctrl or Alt, or a function key, so that typing is never taken for a command. */
export const bindable = (keys: string): boolean => /(^|\+)(Mod|Alt)\+|(^|\+)F\d+$/.test(keys);

/** Keys the browser keeps for itself, which a page cannot take. */
export const reserved = new Set(['Mod+N', 'Mod+T', 'Mod+W', 'Mod+Shift+N', 'Mod+Shift+T', 'Mod+Shift+W']);

/** How a binding reads to the owner on this computer. */
export function shown(keys: string): string {
  const apple = /Mac|iPhone|iPad/.test(navigator.platform);
  return keys.replace('Mod', apple ? '⌘' : 'Ctrl').replace('Alt', apple ? '⌥' : 'Alt');
}

/** As `aria-keyshortcuts` writes it. */
export const announced = (keys: string): string | null => keys.replace('Mod', 'Control') || null;

/** Which keys run which action. Changes are stored on the host, so every browser has them. */
@Injectable({ providedIn: 'root' })
export class Shortcuts {
  private readonly client = inject(API_CLIENT);
  private readonly session = inject(Session);
  private readonly changed = signal<Record<string, string>>({});
  private revision = 0;
  private latest = 0;

  readonly overrides = this.changed.asReadonly();

  constructor() {
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (topic === 'preferences' || topic === 'resync') void this.load();
      });
    effect(() => {
      if (this.session.view() === 'shell') untracked(() => void this.load());
    });
  }

  keys(id: ActionId): string {
    return this.changed()[id] ?? actionCatalog[id].keys;
  }

  /** The action these keys run, if any. */
  find(keys: string): ActionId | undefined {
    return (Object.keys(actionCatalog) as ActionId[]).find((id) => this.keys(id) === keys);
  }

  async load(): Promise<void> {
    const attempt = ++this.latest;
    try {
      const stored = await call(this.client.GET('/api/v1/shortcuts'));
      if (attempt !== this.latest) return;
      this.revision = Number(stored.revision);
      this.changed.set(stored.bindings);
    } catch {
      // The defaults stay; the shortcuts page says so when it cannot read.
    }
  }

  /** Replaces what the owner changed. A change made elsewhere in the meantime is not overwritten. */
  async save(bindings: Record<string, string>): Promise<void> {
    // Only what differs from the default is stored, so that a new default still reaches the owner.
    const differing = Object.fromEntries(
      Object.entries(bindings).filter(([id, keys]) => actionCatalog[id as ActionId]?.keys !== keys),
    );
    try {
      await this.session.command('shortcuts.set', { bindings: differing }, { expectedRevision: this.revision });
    } finally {
      await this.load();
    }
  }
}
