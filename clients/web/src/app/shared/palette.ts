import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  output,
  signal,
  untracked,
} from '@angular/core';
import { emptyCriteria, requestOf, SearchItem } from '@omnethry/contracts/search';
import { Router } from '@angular/router';
import { Action, Actions } from '../core/actions';
import { describe, Message } from '../core/api';
import { translate, TranslatePipe } from '../core/i18n';
import { RecentSearches } from '../core/recent-searches';
import { kindKey } from '../core/records';
import { Search } from '../core/search';
import { SearchState } from '../core/search-state';
import { Selection } from '../core/selection';
import { Shortcuts, shown } from '../core/shortcuts';
import { Excerpt } from './excerpt';
import { FormMessage } from './form-message';
import { Modal } from './modal';

const mostRecords = 8;

type Option =
  | { id: string; type: 'action'; action: Action; label: string; keys: string; group: string }
  | { id: string; type: 'record'; item: SearchItem }
  | { id: string; type: 'recent'; query: string }
  | { id: string; type: 'all' };

/** One box for doing things and finding records, driven from the keyboard. */
@Component({
  selector: 'app-palette',
  imports: [Excerpt, FormMessage, Modal, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-modal [heading]="'action.palette' | t" (dismissed)="dismissed.emit()">
      <div class="field">
        <label class="visually-hidden" for="palette-query">{{ 'palette.label' | t }}</label>
        <div class="control">
          <input
            #box
            id="palette-query"
            data-autofocus
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-options"
            aria-autocomplete="list"
            [attr.aria-activedescendant]="options()[active()]?.id ?? null"
            dir="auto"
            autocomplete="off"
            maxlength="500"
            [placeholder]="'palette.label' | t"
            (input)="type(box.value)"
            (keydown)="key($event)"
          />
        </div>
      </div>
      <app-form-message [message]="failure()" />
      <ul id="palette-options" role="listbox" [attr.aria-label]="'palette.results' | t">
        @for (option of options(); track option.id; let index = $index) {
          <li
            [id]="option.id"
            role="option"
            [attr.aria-selected]="index === active()"
            tabindex="-1"
            (click)="choose(option)"
            (keydown.enter)="choose(option)"
            (mousemove)="active.set(index)"
          >
            @switch (option.type) {
              @case ('action') {
                <span>{{ option.label }}</span>
                <span class="hint">{{ option.group }}</span>
                @if (option.keys) {
                  <kbd>{{ option.keys }}</kbd>
                }
              }
              @case ('record') {
                <span dir="auto"><app-excerpt [value]="option.item.title" /></span>
                <span class="hint">{{ kind(option.item.kind) | t }}</span>
              }
              @case ('recent') {
                <span dir="auto">{{ option.query }}</span>
                <span class="hint">{{ 'palette.recent' | t }}</span>
              }
              @case ('all') {
                <span>{{ 'palette.all' | t }}</span>
              }
            }
          </li>
        }
      </ul>
      @if (options().length === 0) {
        <p class="hint" role="status">{{ 'palette.empty' | t }}</p>
      }
    </app-modal>
  `,
  styles: `
    ul {
      display: grid;
      overflow: auto;
      max-block-size: 22rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: flex;
      align-items: center;
      gap: var(--space-m);
      min-block-size: var(--touch-target);
      padding-inline: var(--space-m);
      border-radius: var(--radius-control);
      cursor: pointer;
      overflow-wrap: anywhere;
    }

    li > :first-child {
      flex: 1;
    }

    li[aria-selected='true'] {
      background: var(--color-surface-hover);
      outline: 2px solid var(--color-focus);
      outline-offset: -2px;
    }

    p {
      margin: 0;
    }
  `,
})
export class Palette {
  readonly dismissed = output<void>();

  private readonly actions = inject(Actions);
  private readonly shortcuts = inject(Shortcuts);
  private readonly search = inject(Search);
  private readonly state = inject(SearchState);
  private readonly selection = inject(Selection);
  private readonly recent = inject(RecentSearches);
  private readonly router = inject(Router);

  protected readonly kind = kindKey;
  protected readonly typed = signal('');
  protected readonly active = signal(0);
  protected readonly failure = signal<Message | null>(null);
  private readonly found = signal<SearchItem[]>([]);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private latest = 0;
  /** What could be done when the palette opened, before the palette itself took the focus. */
  private readonly offered = untracked(() => this.actions.all().filter((item) => item.id !== 'palette.open'));

  protected readonly options = computed<Option[]>(() => {
    const typed = this.typed().trim().toLocaleLowerCase();
    const matching = this.offered
      .map((action) => ({ action, label: translate(action.label) }))
      .filter(({ label }) => typed.split(/\s+/).every((word) => label.toLocaleLowerCase().includes(word)))
      // What can be done with the open record comes first.
      .sort((a, b) => Number(b.action.group === 'record') - Number(a.action.group === 'record'))
      .map(({ action, label }): Option => ({
        id: `palette-action-${action.id}`,
        type: 'action',
        action,
        label,
        keys: shown(this.shortcuts.keys(action.id as never)),
        group: translate(`palette.group.${action.group}`),
      }));
    if (!typed) {
      const recent = (this.recent.list() ?? []).map((query, index): Option => ({
        id: `palette-recent-${index}`,
        type: 'recent',
        query,
      }));
      return [...recent, ...matching];
    }

    const records = this.found().map((item): Option => ({ id: `palette-record-${item.id}`, type: 'record', item }));
    return [...records, { id: 'palette-all', type: 'all' }, ...matching];
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected type(value: string): void {
    this.typed.set(value);
    this.active.set(0);
    this.found.set([]);
    clearTimeout(this.timer);
    this.latest++;
    if (value.trim()) this.timer = setTimeout(() => void this.read(value), 200);
    else this.failure.set(null);
  }

  protected key(event: KeyboardEvent): void {
    const count = this.options().length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (count) this.active.set((this.active() + (event.key === 'ArrowDown' ? 1 : count - 1)) % count);
      this.reveal();
    } else if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      const option = this.options()[this.active()];
      if (option) this.choose(option);
    }
  }

  protected choose(option: Option): void {
    switch (option.type) {
      case 'action':
        this.dismissed.emit();
        // After the palette has gone, so that the action gets the focus it asks for.
        setTimeout(() => option.action.run(), 0);
        break;
      case 'record':
        this.recent.add(this.typed());
        this.dismissed.emit();
        void this.selection.select(option.item.id);
        break;
      case 'recent':
        this.showAll(option.query);
        break;
      case 'all':
        this.showAll(this.typed());
        break;
    }
  }

  private showAll(query: string): void {
    this.recent.add(query);
    this.state.clear();
    this.state.criteria.set({ ...emptyCriteria(), query });
    this.dismissed.emit();
    void this.router.navigate(['/library/search']);
  }

  private reveal(): void {
    const id = this.options()[this.active()]?.id;
    if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView?.({ block: 'nearest' }));
  }

  private async read(query: string): Promise<void> {
    const attempt = ++this.latest;
    try {
      const request = { ...requestOf({ ...emptyCriteria(), query }, false), limit: mostRecords };
      const page = await this.search.search(request);
      if (attempt !== this.latest) return;
      this.found.set(page.items);
      this.failure.set(null);
    } catch (error) {
      if (attempt === this.latest) this.failure.set(describe(error));
    }
  }
}
