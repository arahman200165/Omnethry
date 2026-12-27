import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from '@angular/core';
import { describe, Message } from '../core/api';
import { HistoryEntry } from '@omnethry/contracts/history';
import { History } from '../core/history';
import { TranslatePipe } from '../core/i18n';
import { FormMessage } from './form-message';
import { HistoryList } from './history-list';

/** One record's history, read only when it is asked for. */
@Component({
  selector: 'app-record-history',
  imports: [FormMessage, HistoryList, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details #details (toggle)="open.set(details.open)">
      <summary>{{ 'history.record' | t }}</summary>
      @if (failure(); as failure) {
        <app-form-message [message]="failure" />
      }
      @if (entries(); as entries) {
        <app-history-list [entries]="entries" [showRecord]="false" />
        @if (cursor()) {
          <button type="button" class="button" (click)="more()">{{ 'list.loadMore' | t }}</button>
        }
      } @else if (!failure()) {
        <p role="status">{{ 'common.loading' | t }}</p>
      }
    </details>
  `,
  styles: `
    summary {
      min-block-size: var(--touch-target);
      display: flex;
      align-items: center;
      cursor: pointer;
      font-weight: 600;
    }
  `,
})
export class RecordHistory {
  readonly recordId = input.required<string>();
  /** Read again when this changes, since a new revision means something happened. */
  readonly revision = input.required<number | string>();

  private readonly history = inject(History);
  protected readonly open = signal(false);
  protected readonly entries = signal<HistoryEntry[] | undefined>(undefined);
  protected readonly cursor = signal<string | null>(null);
  protected readonly failure = signal<Message | null>(null);
  private latest = 0;

  constructor() {
    effect(() => {
      this.recordId();
      untracked(() => this.entries.set(undefined));
    });
    effect(() => {
      this.revision();
      const id = this.recordId();
      if (this.open()) untracked(() => void this.read(id));
    });
  }

  protected async more(): Promise<void> {
    const cursor = this.cursor();
    if (!cursor) return;
    const attempt = ++this.latest;
    try {
      const page = await this.history.record(this.recordId(), cursor);
      if (attempt !== this.latest) return;
      this.entries.update((entries) => [...(entries ?? []), ...page.items]);
      this.cursor.set(page.nextCursor ?? null);
    } catch (error) {
      if (attempt === this.latest) this.failure.set(describe(error));
    }
  }

  private async read(id: string): Promise<void> {
    const attempt = ++this.latest;
    try {
      const page = await this.history.record(id);
      if (attempt !== this.latest) return;
      this.entries.set(page.items);
      this.cursor.set(page.nextCursor ?? null);
      this.failure.set(null);
    } catch (error) {
      if (attempt === this.latest) this.failure.set(describe(error));
    }
  }
}
