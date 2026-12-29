import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Capture } from '../core/capture';
import { TranslatePipe } from '../core/i18n';
import { announced, Shortcuts } from '../core/shortcuts';
import { Icon } from '../shell/icon';

/**
 * A line typed here is captured with Enter. Anything more than a line, such as a file or a due date
 * already chosen, opens the full form instead, so that nothing is saved unseen.
 */
@Component({
  selector: 'app-quick-capture',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bar">
      <button
        type="button"
        class="button quiet icon small open"
        aria-haspopup="dialog"
        [attr.aria-keyshortcuts]="keys()"
        [title]="'capture.open' | t"
        (click)="capture.open.set(true)"
      >
        <app-icon name="add" />
        <span class="visually-hidden">{{ 'capture.open' | t }}</span>
      </button>
      <input
        #line
        type="text"
        dir="auto"
        autocomplete="off"
        [attr.aria-label]="'capture.quick' | t"
        [placeholder]="'capture.placeholder' | t"
        [value]="shown()"
        [readonly]="!plain()"
        [disabled]="capture.saving()"
        (input)="capture.text.set(line.value)"
        (click)="plain() || capture.open.set(true)"
        (keydown.enter)="save($event)"
      />
    </div>
  `,
  styles: `
    :host {
      display: block;
      min-inline-size: 0;
    }

    .bar {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
      padding-inline: var(--space-xs) var(--space-l);
      border: 1.5px solid var(--color-border-strong);
      border-radius: var(--radius-pill);
      background: var(--color-surface);
    }

    .bar:has(input:focus-visible) {
      outline: 3px solid var(--color-focus);
      outline-offset: 2px;
    }

    .open {
      color: var(--color-accent-text);
    }

    input {
      flex: 1;
      min-inline-size: 0;
      block-size: var(--touch-target);
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--color-text);
      font: inherit;
      outline: 0;
    }
  `,
})
export class QuickCapture {
  protected readonly capture = inject(Capture);
  private readonly shortcuts = inject(Shortcuts);
  protected readonly keys = computed(() => announced(this.shortcuts.keys('capture.open')));

  /** Only one line, with nothing else chosen. */
  protected readonly plain = computed(
    () =>
      !this.capture.files().length &&
      !this.capture.project() &&
      !this.capture.due() &&
      !this.capture.restricted() &&
      !this.capture.text().includes('\n'),
  );
  protected readonly shown = computed(() => this.capture.text().replace(/\s*\n\s*/g, ' '));

  protected async save(event: Event): Promise<void> {
    if ((event as KeyboardEvent).isComposing) return;
    event.preventDefault();
    if (!this.plain()) return this.capture.open.set(true);
    // A failure is explained by the full form, which still holds the text.
    if (this.capture.text().trim() && !(await this.capture.save())) this.capture.open.set(true);
  }
}
