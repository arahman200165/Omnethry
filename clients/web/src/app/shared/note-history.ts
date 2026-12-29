import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from '@angular/core';
import { NoteSync } from '@omnethry/contracts/note-sync';
import { describe, Message } from '../core/api';
import { TranslatePipe } from '../core/i18n';
import { savedNote } from '../core/note-editors';
import { Preferences } from '../core/preferences';
import { NoteRevisionDetail, NoteRevisionSummary, Records } from '../core/records';
import { Session } from '../core/session';
import { CompareView } from './compare-view';
import { FormMessage } from './form-message';

/** The versions of a note that were kept, and what differs from now. */
@Component({
  selector: 'app-note-history',
  imports: [CompareView, FormMessage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h3>{{ 'history.title' | t }}</h3>
    <button type="button" class="button small" [attr.aria-expanded]="open()" (click)="toggle()">
      {{ (open() ? 'history.close' : 'history.show') | t }}
    </button>
    @if (open()) {
      <app-form-message [message]="failure()" />
      @if (message()) {
        <p role="status">{{ 'history.restored' | t }}</p>
      }
      @if (items(); as items) {
        @if (items.length === 0) {
          <p class="hint">{{ 'history.empty' | t }}</p>
        }
        @if (oldest(); as oldest) {
          <p class="hint">{{ 'history.kept' | t: { when: when(oldest) } }}</p>
        }
        <ul>
          @for (item of items; track item.id) {
            <li>
              <span>
                <time [attr.datetime]="item.at">{{ when(item.at) }}</time>
                @if (item.name) {
                  <strong dir="auto">{{ item.name }}</strong>
                }
              </span>
              <button
                type="button"
                class="button small"
                [attr.aria-expanded]="shown()?.id === item.id"
                [attr.aria-label]="'history.compareWith' | t: { when: when(item.at) }"
                (click)="compare(item)"
              >
                {{ 'history.compare' | t }}
              </button>
              @if (shown()?.id === item.id) {
                <div class="compared">
                  <app-compare
                    [left]="
                      shown()!.title +
                      '

' +
                      shown()!.body
                    "
                    [right]="now()"
                    [leftLabel]="'history.earlier' | t"
                    [rightLabel]="'history.current' | t"
                  />
                  @if (!readOnly()) {
                    <button type="button" class="button small" [disabled]="!restorable()" (click)="restore(item.id)">
                      {{ 'history.restore' | t }}
                    </button>
                    @if (!restorable()) {
                      <p class="hint">{{ 'history.saveFirst' | t }}</p>
                    }
                  }
                </div>
              }
            </li>
          }
        </ul>
        @if (cursor()) {
          <button type="button" class="button small" (click)="more()">{{ 'list.loadMore' | t }}</button>
        }
      } @else if (!failure()) {
        <p role="status">{{ 'common.loading' | t }}</p>
      }
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-s);
      justify-items: start;
    }

    h3,
    p {
      margin: 0;
    }

    ul {
      inline-size: 100%;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-s);
      padding-block: var(--space-xs);
      border-block-end: 1px solid var(--color-border);
    }

    li span {
      display: grid;
    }

    .compared {
      display: grid;
      gap: var(--space-s);
      inline-size: 100%;
    }
  `,
})
export class NoteHistory {
  readonly recordId = input.required<string>();
  readonly sync = input.required<NoteSync>();
  /** Changes when the record does, so the list is read again. */
  readonly revision = input.required<number | string>();
  /** The title and text as they stand, to compare with. */
  readonly now = input.required<string>();
  readonly restorable = input(false);
  readonly readOnly = input(false);

  private readonly records = inject(Records);
  private readonly session = inject(Session);
  private readonly preferences = inject(Preferences);
  protected readonly open = signal(false);
  protected readonly items = signal<NoteRevisionSummary[] | undefined>(undefined);
  protected readonly cursor = signal<string | null>(null);
  /** When the oldest version still kept was written. */
  protected readonly oldest = signal<string | null>(null);
  protected readonly shown = signal<NoteRevisionDetail | null>(null);
  protected readonly failure = signal<Message | null>(null);
  protected readonly message = signal(false);

  constructor() {
    effect(() => {
      this.recordId();
      untracked(() => {
        this.open.set(false);
        this.shown.set(null);
        this.message.set(false);
      });
    });
    effect(() => {
      this.revision();
      if (this.open()) untracked(() => void this.load());
    });
  }

  protected when(instant: string): string {
    return this.preferences.format(instant);
  }

  protected toggle(): void {
    this.open.update((open) => !open);
    this.message.set(false);
  }

  protected async compare(item: NoteRevisionSummary): Promise<void> {
    if (this.shown()?.id === item.id) return this.shown.set(null);
    try {
      this.shown.set(await this.records.revision(this.recordId(), item.id));
      this.failure.set(null);
    } catch (error) {
      this.failure.set(describe(error));
    }
  }

  protected async restore(revisionId: string): Promise<void> {
    const sync = this.sync();
    try {
      await this.session.command(
        'note.restore',
        { revisionId, baseVersion: sync.version },
        { subjectId: this.recordId() },
      );
      sync.remote(savedNote(await this.records.get(this.recordId())));
      this.shown.set(null);
      this.message.set(true);
      this.failure.set(null);
      await this.load();
    } catch (error) {
      this.failure.set(describe(error));
    }
  }

  protected async more(): Promise<void> {
    try {
      const page = await this.records.revisions(this.recordId(), this.cursor()!);
      this.items.update((items) => [...(items ?? []), ...page.items]);
      this.cursor.set(page.nextCursor ?? null);
    } catch (error) {
      this.failure.set(describe(error));
    }
  }

  private async load(): Promise<void> {
    try {
      const page = await this.records.revisions(this.recordId());
      this.items.set(page.items);
      this.oldest.set(page.oldest ?? null);
      this.cursor.set(page.nextCursor ?? null);
      this.failure.set(null);
    } catch (error) {
      this.failure.set(describe(error));
    }
  }
}
