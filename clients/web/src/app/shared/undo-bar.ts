import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslatePipe } from '../core/i18n';
import { Undo } from '../core/undo';

/** What the last action did, and the way back. */
@Component({
  selector: 'app-undo-bar',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Always present, so that what appears in it is announced. -->
    <div role="status">
      @if (undo.outcome(); as outcome) {
        <span>{{ outcome.message.key | t: outcome.message.values }}</span>
      }
    </div>
    @if (undo.outcome(); as outcome) {
      <div class="actions">
        @if (outcome.undo) {
          <button type="button" class="button primary" [disabled]="busy()" (click)="run(outcome.undo)">
            {{ 'undo.action' | t }}
          </button>
        }
        <button type="button" class="button" (click)="undo.dismiss()">{{ 'undo.dismiss' | t }}</button>
      </div>
    }
  `,
  host: { '[class.shown]': '!!undo.outcome()' },
  styles: `
    :host.shown {
      position: sticky;
      inset-block-end: var(--space-m);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-m);
      margin-block-start: var(--space-l);
      padding: var(--space-s) var(--space-s) var(--space-s) var(--space-xl);
      border-radius: var(--radius-pill);
      background: var(--color-text);
      color: var(--color-canvas);
      font-weight: 600;
    }

    .button:not(.primary) {
      background: transparent;
      color: var(--color-canvas);
    }

    @media (width < 768px) {
      :host.shown {
        inset-block-end: 5rem;
      }
    }
  `,
})
export class UndoBar {
  protected readonly undo = inject(Undo);
  protected readonly busy = signal(false);

  protected async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await action();
    } finally {
      this.busy.set(false);
    }
  }
}
