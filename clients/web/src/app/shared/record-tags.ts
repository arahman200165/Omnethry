import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { describe, describeFields, Message } from '../core/api';
import { Icon } from '../shell/icon';
import { TranslatePipe } from '../core/i18n';
import { Records, TagInfo } from '../core/records';
import { Session } from '../core/session';
import { FormMessage } from './form-message';

let sequence = 0;

/** A record's tags. Adding and removing never collide with other changes. */
@Component({
  selector: 'app-record-tags',
  imports: [Icon, FormMessage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h3>{{ 'tags.title' | t }}</h3>
    @if (tags().length === 0) {
      <p class="hint">{{ 'tags.none' | t }}</p>
    } @else {
      <ul>
        @for (tag of tags(); track tag) {
          <li>
            <span dir="auto">{{ tag }}</span>
            @if (!readOnly()) {
              <button
                type="button"
                class="button small quiet icon"
                [disabled]="busy()"
                [attr.aria-label]="'tags.remove' | t: { tag }"
                (click)="remove(tag)"
              >
                <app-icon name="close" />
              </button>
            }
          </li>
        }
      </ul>
    }
    @if (!readOnly()) {
      <form class="field" novalidate (submit)="add($event, box)">
        <label [for]="id">{{ 'tags.name' | t }}</label>
        <div class="control">
          <input #box [id]="id" [attr.list]="id + '-known'" dir="auto" maxlength="254" (focus)="suggest()" />
          <button type="submit" class="button small" [disabled]="busy()">{{ 'tags.add' | t }}</button>
        </div>
        <datalist [id]="id + '-known'">
          @for (tag of known(); track tag.id) {
            <option [value]="tag.path"></option>
          }
        </datalist>
        <p class="hint">{{ 'tags.hint' | t }}</p>
      </form>
    }
    <app-form-message [message]="failure()" />
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-s);
    }

    h3,
    p {
      margin: 0;
    }

    h3 {
      font-size: var(--font-body);
    }

    ul {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
      min-block-size: 2.25rem;
      padding-inline-start: var(--space-m);
      border-radius: var(--radius-pill);
      background: var(--color-surface-raised);
      font-size: var(--font-small);
      font-weight: 600;
    }

    li:not(:has(button)) {
      padding-inline-end: var(--space-m);
    }
  `,
})
export class RecordTags {
  readonly recordId = input.required<string>();
  readonly tags = input.required<readonly string[]>();
  readonly readOnly = input(false);
  readonly changed = output<void>();

  private readonly session = inject(Session);
  private readonly records = inject(Records);
  protected readonly id = `tags-${++sequence}`;
  protected readonly known = signal<TagInfo[]>([]);
  protected readonly busy = signal(false);
  protected readonly failure = signal<Message | null>(null);

  protected suggest(): void {
    this.records.tags().then(
      (tags) => this.known.set(tags),
      () => undefined,
    );
  }

  protected async add(event: Event, box: HTMLInputElement): Promise<void> {
    event.preventDefault();
    if (box.value.trim() && (await this.send({ add: [box.value] }))) box.value = '';
  }

  protected remove(tag: string): void {
    void this.send({ remove: [tag] });
  }

  private async send(payload: { add?: string[]; remove?: string[] }): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    try {
      await this.session.command('record.tag', payload, { subjectId: this.recordId() });
      this.failure.set(null);
      this.changed.emit();
      return true;
    } catch (error) {
      const field = Object.values(describeFields(error))[0];
      this.failure.set(field ? { key: field } : describe(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
