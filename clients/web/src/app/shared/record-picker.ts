import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { describe, Message } from '../core/api';
import { TranslatePipe, translate } from '../core/i18n';
import { Lenses } from '../core/lens';
import { kindKey, LookupItem, Records } from '../core/records';
import { FormMessage } from './form-message';
import { Modal } from './modal';

/** Finds a record by its title, to link to. Full search comes later. */
@Component({
  selector: 'app-record-picker',
  imports: [FormMessage, Modal, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-modal [heading]="heading" (dismissed)="dismissed.emit()">
      <div class="field">
        <label for="picker-query">{{ 'picker.search' | t }}</label>
        <div class="control">
          <input
            id="picker-query"
            data-autofocus
            dir="auto"
            maxlength="500"
            autocomplete="off"
            #query
            (input)="search(query.value)"
            (keydown.enter)="first($event)"
          />
        </div>
      </div>
      <app-form-message [message]="failure()" />
      @if (lenses.selected(); as lens) {
        <p class="hint">{{ 'lens.showing' | t: { lens: name(lens) } }}</p>
      }
      <ul [attr.aria-label]="'picker.results' | t">
        @for (item of found(); track item.id) {
          <li>
            <button type="button" class="button" (click)="picked.emit(item)">
              <span dir="auto">{{ item.title }}</span>
              <span class="hint">{{ kind(item.kind) | t }}</span>
            </button>
          </li>
        }
      </ul>
      @if (searched() && found().length === 0) {
        <p class="hint" role="status">{{ 'picker.empty' | t }}</p>
      }
      <div class="actions">
        @if (creatable() && typed().trim() && searched() && found().length === 0) {
          <button type="button" class="button" (click)="created.emit(typed().trim())">
            {{ 'picker.create' | t: { title: typed().trim() } }}
          </button>
        }
        <button type="button" class="button" (click)="dismissed.emit()">{{ 'common.cancel' | t }}</button>
      </div>
    </app-modal>
  `,
  styles: `
    ul {
      display: grid;
      gap: var(--space-xs);
      overflow: auto;
      max-block-size: 16rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li button {
      inline-size: 100%;
      justify-content: space-between;
      text-align: start;
    }

    p {
      margin: 0;
    }
  `,
})
export class RecordPicker {
  /** The record doing the linking, which is not offered. */
  readonly exclude = input<string>();
  readonly creatable = input(false);
  readonly picked = output<LookupItem>();
  readonly created = output<string>();
  readonly dismissed = output<void>();

  private readonly records = inject(Records);
  protected readonly lenses = inject(Lenses);
  protected readonly heading = translate('picker.title');
  protected readonly kind = kindKey;
  protected readonly typed = signal('');
  protected readonly found = signal<LookupItem[]>([]);
  protected readonly searched = signal(false);
  protected readonly failure = signal<Message | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private latest = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
    void this.read('');
  }

  protected name(lens: 'work' | 'personal'): string {
    return translate(`lens.${lens}`);
  }

  protected search(query: string): void {
    this.typed.set(query);
    this.searched.set(false);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.read(query), 200);
  }

  protected first(event: Event): void {
    event.preventDefault();
    const [item] = this.found();
    if (item && this.searched()) this.picked.emit(item);
  }

  private async read(query: string): Promise<void> {
    const attempt = ++this.latest;
    try {
      const found = await this.records.lookup(query, this.exclude(), this.lenses.selected());
      if (attempt !== this.latest) return;
      this.found.set(found);
      this.searched.set(true);
      this.failure.set(null);
    } catch (error) {
      if (attempt === this.latest) this.failure.set(describe(error));
    }
  }
}
