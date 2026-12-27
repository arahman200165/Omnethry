import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { isMessageKey, MessageKey } from '@omnethry/design';
import { HistoryEntry } from '../core/history';
import { translate, TranslatePipe } from '../core/i18n';
import { Preferences } from '../core/preferences';
import { kindKey } from '../core/records';

/** What happened, newest first. It names actions and records, never what a value was. */
@Component({
  selector: 'app-history-list',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol>
      @for (entry of entries(); track entry.id) {
        <li>
          <p class="what">
            <strong>{{ action(entry) }}</strong>
            @if (entry.count > 1) {
              <span>{{ 'history.times' | t: { count: entry.count } }}</span>
            }
            @for (reference of entry.references; track reference.id) {
              @if (reference.type === 'record' && reference.title) {
                <a [routerLink]="[]" [queryParams]="{ item: reference.id }" queryParamsHandling="merge" dir="auto">{{
                  reference.title
                }}</a>
              } @else if (reference.type === 'record') {
                <span>{{ 'history.hiddenRecord' | t }}</span>
              } @else if (reference.type === 'tag') {
                <span class="badge" dir="auto">{{ reference.title ?? ('history.removedTag' | t) }}</span>
              }
            }
          </p>
          @if (showRecord()) {
            <p>
              @if (entry.title) {
                <a [routerLink]="[]" [queryParams]="{ item: entry.recordId }" queryParamsHandling="merge" dir="auto">{{
                  entry.title
                }}</a>
              } @else {
                <span>{{ hidden(entry) | t }}</span>
              }
              @if (entry.kind) {
                <span class="badge">{{ kind(entry.kind) | t }}</span>
              }
            </p>
          }
          <p class="hint">
            <time [attr.datetime]="entry.at">{{ format(entry.at) }}</time>
            · {{ device(entry) }}
            @if (later(entry)) {
              · {{ 'history.receivedLater' | t: { when: format(entry.recordedAt) } }}
            }
          </p>
        </li>
      }
    </ol>
  `,
  styles: `
    ol {
      display: grid;
      gap: var(--space-m);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      padding-block-end: var(--space-s);
      border-block-end: 1px solid var(--color-border);
      overflow-wrap: anywhere;
    }

    p {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-s);
      margin: 0;
    }
  `,
})
export class HistoryList {
  readonly entries = input.required<HistoryEntry[]>();
  /** Off on a record's own history, where every entry is about it. */
  readonly showRecord = input(true);

  private readonly preferences = inject(Preferences);
  protected readonly kind = kindKey;

  protected action(entry: HistoryEntry): string {
    // Changes made before actions were kept are named by what changed.
    const key = entry.action ? `history.action.${entry.action}` : `history.change.${entry.change}`;
    return translate(isMessageKey(key) ? key : 'history.action.other');
  }

  protected hidden(entry: HistoryEntry): MessageKey {
    if (entry.state === 'restricted') return 'history.restrictedRecord';
    if (entry.state === 'trashed') return 'history.trashedRecord';
    return 'history.hiddenRecord';
  }

  protected device(entry: HistoryEntry): string {
    if (entry.device.type === 'phone') return entry.device.name ?? translate('history.device.phone');
    return translate(entry.device.type === 'browser' ? 'history.device.browser' : 'history.device.host');
  }

  /** Something done offline reaches the host well after it was done. */
  protected later(entry: HistoryEntry): boolean {
    return new Date(entry.recordedAt).getTime() - new Date(entry.at).getTime() > 5 * 60_000;
  }

  protected format(instant: string): string {
    return this.preferences.format(instant);
  }
}
