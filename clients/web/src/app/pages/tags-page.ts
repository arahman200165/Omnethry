import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ApiError, describe, describeFields, Message } from '../core/api';
import { Changes } from '../core/changes';
import { TranslatePipe, translate } from '../core/i18n';
import { Lenses } from '../core/lens';
import { Lens, Records, TagInfo } from '../core/records';
import { Session } from '../core/session';
import { FormMessage } from '../shared/form-message';
import { Modal } from '../shared/modal';

/** A rename or delete waiting for the owner's word. */
interface Pending {
  action: 'merge' | 'delete';
  tag: TagInfo;
  path?: string;
}

const lensNames: readonly Lens[] = ['work', 'personal'];

/** Every tag, and which of them each lens shows. */
@Component({
  selector: 'app-tags-page',
  host: { class: 'page narrow' },
  imports: [FormMessage, Modal, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-form-message [message]="failure()" />

    <section class="panel stack" aria-labelledby="tags-title">
      <h2 id="tags-title">{{ 'tags.title' | t }}</h2>
      @if (tags(); as tags) {
        @if (tags.length === 0) {
          <p>{{ 'tags.empty' | t }}</p>
        }
        <ul class="rows">
          @for (tag of tags; track tag.id) {
            <li>
              <span>
                <strong dir="auto">{{ tag.path }}</strong>
                <span class="hint">{{ 'tags.count' | t: { count: tag.count } }}</span>
              </span>
              @if (renaming() === tag.id) {
                <form class="field" novalidate (submit)="rename($event, tag, path.value)">
                  <label [for]="'tag-' + tag.id">{{ 'tags.newName' | t }}</label>
                  <div class="control">
                    <input #path [id]="'tag-' + tag.id" dir="auto" maxlength="254" [value]="tag.path" />
                    <button type="submit" class="button" [disabled]="busy()">{{ 'tags.rename' | t }}</button>
                    <button type="button" class="button" (click)="renaming.set(null)">
                      {{ 'common.cancel' | t }}
                    </button>
                  </div>
                </form>
              } @else {
                <span class="actions">
                  <button
                    type="button"
                    class="button small"
                    [attr.aria-label]="'tags.renameOne' | t: { tag: tag.path }"
                    (click)="renaming.set(tag.id)"
                  >
                    {{ 'tags.rename' | t }}
                  </button>
                  <button
                    type="button"
                    class="button small"
                    aria-haspopup="dialog"
                    [attr.aria-label]="'tags.deleteOne' | t: { tag: tag.path }"
                    (click)="pending.set({ action: 'delete', tag })"
                  >
                    {{ 'tags.delete' | t }}
                  </button>
                </span>
              }
            </li>
          }
        </ul>
      } @else {
        <p role="status">{{ 'common.loading' | t }}</p>
      }
    </section>

    <section class="panel stack" aria-labelledby="lenses-title">
      <h2 id="lenses-title">{{ 'lens.settings' | t }}</h2>
      <p class="hint">{{ 'lens.intro' | t }}</p>
      <form class="stack" novalidate (submit)="saveLenses($event, work.value, personal.value)">
        <div class="field">
          <label for="lens-work">{{ 'lens.tags' | t: { lens: ('lens.work' | t) } }}</label>
          <div class="control"><input #work id="lens-work" dir="auto" [value]="tagsOf('work')" /></div>
        </div>
        <div class="field">
          <label for="lens-personal">{{ 'lens.tags' | t: { lens: ('lens.personal' | t) } }}</label>
          <div class="control"><input #personal id="lens-personal" dir="auto" [value]="tagsOf('personal')" /></div>
        </div>
        <div class="actions">
          <button type="submit" class="button primary" [disabled]="busy()">{{ 'lens.save' | t }}</button>
        </div>
        @if (saved()) {
          <p role="status">{{ 'lens.saved' | t }}</p>
        }
      </form>
    </section>

    @if (pending(); as pending) {
      <app-modal [heading]="heading(pending)" (dismissed)="this.pending.set(null)">
        <p dir="auto">
          {{
            (pending.action === 'delete' ? 'tags.deleteConfirm' : 'tags.mergeConfirm')
              | t: { tag: pending.tag.path, count: pending.tag.count }
          }}
        </p>
        <div class="actions">
          <button type="button" class="button primary" [disabled]="busy()" (click)="confirm(pending)">
            {{ (pending.action === 'delete' ? 'tags.delete' : 'tags.merge') | t }}
          </button>
          <button type="button" class="button" data-autofocus (click)="this.pending.set(null)">
            {{ 'common.cancel' | t }}
          </button>
        </div>
      </app-modal>
    }
  `,
  styleUrl: './settings-page.css',
})
export class TagsPage {
  private readonly records = inject(Records);
  private readonly session = inject(Session);
  private readonly lenses = inject(Lenses);

  protected readonly tags = signal<TagInfo[] | undefined>(undefined);
  protected readonly failure = signal<Message | null>(null);
  protected readonly renaming = signal<string | null>(null);
  protected readonly pending = signal<Pending | null>(null);
  protected readonly busy = signal(false);
  protected readonly saved = signal(false);

  constructor() {
    void this.load();
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (topic === 'tags' || topic === 'record' || topic === 'resync') void this.load();
      });
    effect(() => {
      this.lenses.all();
      untracked(() => this.saved.set(false));
    });
  }

  protected tagsOf(lens: Lens): string {
    return (
      this.lenses
        .all()
        .find((info) => info.lens === lens)
        ?.tags.join(', ') ?? ''
    );
  }

  protected heading(pending: Pending): string {
    return translate(pending.action === 'delete' ? 'tags.deleteOne' : 'tags.renameOne', { tag: pending.tag.path });
  }

  protected rename(event: Event, tag: TagInfo, path: string): Promise<void> {
    event.preventDefault();
    return this.send(tag, 'tag.rename', { path, merge: false }, { action: 'merge', tag, path });
  }

  protected confirm(pending: Pending): Promise<void> {
    this.pending.set(null);
    return pending.action === 'delete'
      ? this.send(pending.tag, 'tag.delete', {})
      : this.send(pending.tag, 'tag.rename', { path: pending.path, merge: true });
  }

  protected async saveLenses(event: Event, work: string, personal: string): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.busy.set(true);
    try {
      for (const lens of lensNames) {
        const typed = lens === 'work' ? work : personal;
        const tags = typed
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean);
        if (tags.join(', ') !== this.tagsOf(lens)) await this.session.command('lens.set', { lens, tags });
      }
      this.failure.set(null);
      this.saved.set(true);
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  private async send(tag: TagInfo, type: string, payload: object, merge?: Pending): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await this.session.command(type, payload, { subjectId: tag.id });
      this.renaming.set(null);
      this.failure.set(null);
      await this.load();
    } catch (error) {
      if (merge && error instanceof ApiError && error.code === 'tag.exists') this.pending.set(merge);
      else this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  private fail(error: unknown): void {
    const field = Object.values(describeFields(error))[0];
    this.failure.set(field ? { key: field } : describe(error));
  }

  private async load(): Promise<void> {
    try {
      this.tags.set(await this.records.tags());
    } catch (error) {
      this.fail(error);
    }
  }
}
