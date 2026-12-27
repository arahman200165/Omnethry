import { computed, Injectable, signal } from '@angular/core';
import { MessageKey } from '@omnethry/design';

export type ActionGroup = 'record' | 'navigate' | 'app';

/** Something the owner can do, from the palette or with a key. */
export interface Action {
  /** Stable, because the owner's key bindings are stored against it. */
  id: string;
  label: MessageKey;
  group: ActionGroup;
  /** The key it has unless the owner changed it, such as `Mod+K`. Empty for none. */
  keys: string;
  run(): void;
}

/** Every action the client has, named once so that keys can be changed for those not on screen. */
export const actionCatalog = {
  'palette.open': { label: 'action.palette', group: 'app', keys: 'Mod+K' },
  'help.open': { label: 'action.help', group: 'app', keys: 'Mod+/' },
  'capture.open': { label: 'capture.open', group: 'app', keys: 'Alt+Shift+N' },
  'note.new': { label: 'note.new', group: 'app', keys: 'Alt+Shift+M' },
  'add.open': { label: 'add.open', group: 'app', keys: 'Alt+Shift+P' },
  'lock.now': { label: 'lock.now', group: 'app', keys: 'Alt+Shift+O' },
  'nav.today': { label: 'action.goToday', group: 'navigate', keys: 'Alt+Shift+T' },
  'nav.inbox': { label: 'action.goInbox', group: 'navigate', keys: 'Alt+Shift+I' },
  'nav.library': { label: 'action.goLibrary', group: 'navigate', keys: 'Alt+Shift+L' },
  'nav.search': { label: 'action.goSearch', group: 'navigate', keys: 'Alt+Shift+F' },
  'nav.tasks': { label: 'action.goTasks', group: 'navigate', keys: '' },
  'nav.projects': { label: 'action.goProjects', group: 'navigate', keys: '' },
  'nav.activity': { label: 'action.goActivity', group: 'navigate', keys: '' },
  'nav.more': { label: 'action.goMore', group: 'navigate', keys: '' },
  'record.menu': { label: 'menu.more', group: 'record', keys: 'Alt+Shift+K' },
  'record.file': { label: 'triage.file', group: 'record', keys: 'Alt+Shift+E' },
  'record.archive': { label: 'triage.archive', group: 'record', keys: 'Alt+Shift+A' },
  'record.unarchive': { label: 'triage.unarchive', group: 'record', keys: '' },
  'record.trash': { label: 'triage.trash', group: 'record', keys: '' },
  'record.restore': { label: 'triage.restore', group: 'record', keys: '' },
  'record.toTask': { label: 'triage.toTask', group: 'record', keys: '' },
  'record.toNote': { label: 'triage.toNote', group: 'record', keys: '' },
  'record.openNote': { label: 'note.open', group: 'record', keys: '' },
  'record.copyLink': { label: 'action.copyLink', group: 'record', keys: '' },
} as const satisfies Record<string, { label: MessageKey; group: ActionGroup; keys: string }>;

export type ActionId = keyof typeof actionCatalog;

export const action = (id: ActionId, run: () => void): Action => ({ id, ...actionCatalog[id], run });

/** The actions that can be run now. Whatever can carry one out offers it, and takes it back. */
@Injectable({ providedIn: 'root' })
export class Actions {
  private readonly offers = signal<readonly (readonly Action[])[]>([]);

  /** What the latest offer of each action would do. */
  readonly all = computed(() => [
    ...new Map(
      this.offers()
        .flat()
        .map((item) => [item.id, item]),
    ).values(),
  ]);

  offer(actions: Action[]): () => void {
    this.offers.update((offers) => [...offers, actions]);
    return () => this.offers.update((offers) => offers.filter((other) => other !== actions));
  }

  run(id: string): boolean {
    const found = this.all().find((item) => item.id === id);
    found?.run();
    return !!found;
  }
}
