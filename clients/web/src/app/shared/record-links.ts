import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MessageKey } from '@omnethry/design';
import { ApiError, describe, describeFields, Message } from '../core/api';
import { TranslatePipe, translate } from '../core/i18n';
import { Lenses } from '../core/lens';
import { LinkInfo, LookupItem, Records } from '../core/records';
import { Session } from '../core/session';
import { FormMessage } from './form-message';
import { RecordPicker } from './record-picker';

export const predicates = [
  'references',
  'part-of',
  'supports',
  'depends-on',
  'documents',
  'paid-by',
  'located-in',
  'derived-from',
  'supersedes',
] as const;

interface Shown extends LinkInfo {
  label: MessageKey;
}

let sequence = 0;

/** What a record links to and what links to it. */
@Component({
  selector: 'app-record-links',
  imports: [FormMessage, RecordPicker, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h3>{{ 'links.title' | t }}</h3>
    @for (group of groups(); track group.heading) {
      <section>
        <h4>{{ group.heading | t }}</h4>
        <ul>
          @for (link of group.links; track link.predicate + link.origin + link.id) {
            <li>
              <span class="hint">{{ link.label | t }}</span>
              @switch (link.state) {
                @case ('hidden') {
                  <span>{{ 'links.hidden' | t }}</span>
                }
                @case ('missing') {
                  <span>{{ 'links.missing' | t }}</span>
                }
                @default {
                  <a
                    [routerLink]="link.kind === 'note' ? ['/notes', link.id] : ['/library']"
                    [queryParams]="link.kind === 'note' ? {} : { item: link.id }"
                    dir="auto"
                    >{{ link.state === 'trashed' ? ('links.trashed' | t: { title: link.title! }) : link.title }}</a
                  >
                }
              }
              @if (link.origin === 'text') {
                <span class="hint">{{ 'links.inText' | t }}</span>
              } @else if (group.removable && !readOnly()) {
                <button
                  type="button"
                  class="button small"
                  [disabled]="busy()"
                  [attr.aria-label]="'links.removeOne' | t: { title: link.title ?? '' }"
                  (click)="remove(link)"
                >
                  {{ 'links.remove' | t }}
                </button>
              }
            </li>
          }
        </ul>
      </section>
    } @empty {
      <p class="hint">{{ 'links.none' | t }}</p>
    }
    @if (hidden() > 0) {
      <p class="hint">
        {{ 'links.hiddenByLens' | t: { count: hidden() } }}
        <button type="button" class="button small" (click)="showAll.set(true)">{{ 'links.showAll' | t }}</button>
      </p>
    }
    @if (!readOnly()) {
      <div class="field">
        <label [for]="id">{{ 'links.type' | t }}</label>
        <div class="control">
          <select [id]="id" #type>
            @for (predicate of predicates; track predicate) {
              <option [value]="predicate">{{ name(predicate) }}</option>
            }
          </select>
          <button type="button" class="button small" [disabled]="busy()" (click)="choose(type.value)">
            {{ 'links.add' | t }}
          </button>
        </div>
      </div>
    }
    <app-form-message [message]="failure()" />
    @if (choosing()) {
      <app-record-picker [exclude]="recordId()" (picked)="add($event)" (dismissed)="choosing.set(null)" />
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-s);
      overflow-wrap: anywhere;
    }

    h3,
    h4,
    p {
      margin: 0;
    }

    h4 {
      font-size: var(--font-small);
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-s);
      padding-block: var(--space-xs);
    }

    a {
      display: inline-flex;
      align-items: center;
      min-block-size: var(--touch-target);
    }
  `,
})
export class RecordLinksPanel {
  readonly recordId = input.required<string>();
  readonly outgoing = input.required<readonly LinkInfo[]>();
  readonly incoming = input.required<readonly LinkInfo[]>();
  readonly readOnly = input(false);
  readonly changed = output<void>();

  private readonly session = inject(Session);
  private readonly records = inject(Records);
  private readonly lenses = inject(Lenses);
  protected readonly predicates = predicates;
  protected readonly id = `relation-${++sequence}`;
  protected readonly busy = signal(false);
  protected readonly choosing = signal<string | null>(null);
  protected readonly showAll = signal(false);
  protected readonly failure = signal<Message | null>(null);

  private readonly filtered = computed(() => {
    const lens = this.showAll() ? null : this.lenses.selected();
    const shown = (link: LinkInfo) => !lens || link.lenses.includes(lens);
    return { outgoing: this.outgoing().filter(shown), incoming: this.incoming().filter(shown) };
  });
  protected readonly hidden = computed(
    () =>
      this.outgoing().length +
      this.incoming().length -
      this.filtered().outgoing.length -
      this.filtered().incoming.length,
  );
  protected readonly groups = computed(() => {
    const { outgoing, incoming } = this.filtered();
    const label = (link: LinkInfo, inverse: boolean): Shown => ({
      ...link,
      label: `relation.${link.predicate}${inverse ? '.inverse' : ''}` as MessageKey,
    });
    return [
      { heading: 'links.outgoing' as const, removable: true, links: outgoing.map((link) => label(link, false)) },
      { heading: 'links.incoming' as const, removable: false, links: incoming.map((link) => label(link, true)) },
    ].filter((group) => group.links.length > 0);
  });

  protected name(predicate: (typeof predicates)[number]): string {
    return translate(`relation.${predicate}`);
  }

  protected choose(predicate: string): void {
    this.failure.set(null);
    this.choosing.set(predicate);
  }

  protected add(item: LookupItem): void {
    const predicate = this.choosing();
    this.choosing.set(null);
    if (predicate) void this.send('relation.add', { predicate, toId: item.id });
  }

  protected remove(link: LinkInfo): void {
    void this.send('relation.remove', { predicate: link.predicate, toId: link.id });
  }

  private async send(type: string, payload: object): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await this.session.command(type, payload, { subjectId: this.recordId() });
      this.failure.set(null);
      this.changed.emit();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'relation.cycle') {
        this.failure.set({ key: 'links.cycle', values: { path: await this.titles(error.path) } });
      } else {
        const field = Object.values(describeFields(error))[0];
        this.failure.set(field ? { key: field } : describe(error));
      }
    } finally {
      this.busy.set(false);
    }
  }

  /** The way round a refused loop, in titles. */
  private async titles(ids: string[]): Promise<string> {
    const titles = await Promise.all(
      ids.map((id) =>
        this.records.get(id).then(
          (record) => record.title,
          () => translate('links.missing'),
        ),
      ),
    );
    return titles.join(' → ');
  }
}
