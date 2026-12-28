import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MessageKey } from '@omnethry/design';
import { describe, Message } from '../core/api';
import { TranslatePipe } from '../core/i18n';
import { PurgePreview, Purging } from '../core/purge';
import { kindKey } from '../core/records';
import { Selection } from '../core/selection';
import { FormMessage } from './form-message';
import { Modal } from './modal';

const effects: Record<string, MessageKey> = {
  files: 'purge.effect.files',
  versions: 'purge.effect.versions',
  linkedFrom: 'purge.effect.linkedFrom',
  derived: 'purge.effect.derived',
  members: 'purge.effect.members',
  checklist: 'purge.effect.checklist',
  reminders: 'purge.effect.reminders',
  savedViews: 'purge.effect.savedViews',
};

/** What deleting records for good would take with it, and the question whether to. */
@Component({
  selector: 'app-purge-dialog',
  imports: [FormMessage, Modal, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (purging.asking(); as ids) {
      <app-modal [heading]="'purge.heading' | t: { count: ids.length }" (dismissed)="purging.close()">
        <app-form-message [message]="failure()" />
        @if (preview(); as preview) {
          @if (preview.items.length) {
            <p>{{ 'purge.intro' | t }}</p>
            <ul class="previewed">
              @for (item of preview.items; track item.id) {
                <li>
                  <strong dir="auto">{{ item.title }}</strong>
                  <span class="badge">{{ kind(item.kind) | t }}</span>
                  @if (item.effects.length) {
                    <ul>
                      @for (effect of item.effects; track effect.code) {
                        <li class="hint">{{ label(effect.code) | t: { count: +effect.count } }}</li>
                      }
                    </ul>
                  }
                </li>
              }
            </ul>
            <p class="hint">{{ 'purge.kept' | t }}</p>
            <p class="hint">{{ 'purge.devices' | t }}</p>
          } @else {
            <p>{{ 'purge.none' | t }}</p>
          }
          @if (preview.unavailable.length && preview.items.length) {
            <p class="notice">{{ 'purge.unavailable' | t: { count: preview.unavailable.length } }}</p>
          }
        } @else if (!failure()) {
          <p role="status">{{ 'common.loading' | t }}</p>
        }
        <div class="actions">
          @if (ready()) {
            <button type="button" class="button destructive" [disabled]="busy()" (click)="confirm()">
              {{ 'purge.confirm' | t }}
            </button>
          }
          @if (failure()) {
            <button type="button" class="button" [disabled]="busy()" (click)="load()">{{ 'common.retry' | t }}</button>
          }
          <button type="button" class="button" data-autofocus (click)="purging.close()">
            {{ 'common.cancel' | t }}
          </button>
        </div>
      </app-modal>
    }
  `,
  styles: `
    p {
      margin: 0;
    }

    .previewed {
      max-block-size: 18rem;
      overflow-y: auto;
    }
  `,
})
export class PurgeDialog {
  protected readonly purging = inject(Purging);
  private readonly selection = inject(Selection);
  protected readonly kind = kindKey;
  protected readonly preview = signal<PurgePreview | null>(null);
  protected readonly failure = signal<Message | null>(null);
  protected readonly busy = signal(false);
  protected readonly ready = computed(() => !!this.preview()?.items.length && !this.failure());

  constructor() {
    effect(() => {
      this.purging.asking();
      untracked(() => void this.load());
    });
  }

  protected label(code: string): MessageKey {
    return effects[code];
  }

  protected async load(): Promise<void> {
    const ids = this.purging.asking();
    this.preview.set(null);
    this.failure.set(null);
    if (!ids) return;
    try {
      const preview = await this.purging.preview(ids);
      if (this.purging.asking() === ids) this.preview.set(preview);
    } catch (error) {
      this.failure.set(describe(error));
    }
  }

  protected async confirm(): Promise<void> {
    const preview = this.preview();
    if (!preview || this.busy()) return;
    this.busy.set(true);
    try {
      if (!(await this.purging.purge(preview.items))) return;
      const open = this.selection.id();
      if (open && preview.items.some((item) => item.id === open)) void this.selection.select(null, true);
      this.purging.close();
    } catch (error) {
      this.failure.set(describe(error));
    } finally {
      this.busy.set(false);
    }
  }
}
