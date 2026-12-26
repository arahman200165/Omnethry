import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { compare } from '@omnethry/contracts/compare';
import { TranslatePipe } from '../core/i18n';

/** Two versions of a text side by side, or one above the other where there is no room. */
@Component({
  selector: 'app-compare',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (same()) {
      <p class="hint">{{ 'compare.same' | t }}</p>
    }
    <div class="sides">
      @for (side of sides(); track side.label) {
        <section [attr.aria-label]="side.label">
          <h3>{{ side.label }}</h3>
          <div class="lines" tabindex="0" dir="auto">
            @for (line of side.lines; track $index) {
              <p [class.changed]="line.changed">
                @if (line.changed) {
                  <span class="mark">{{ side.mark | t }}: </span>
                }
                @for (part of line.parts; track $index) {
                  <span [class.part]="part.changed">{{ part.text }}</span>
                }
              </p>
            }
          </div>
        </section>
      }
    </div>
  `,
  styles: `
    .sides {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr));
      gap: var(--space-m);
    }

    h3,
    p {
      margin: 0;
    }

    h3 {
      margin-block-end: var(--space-xs);
      font-size: var(--font-small);
    }

    .lines {
      overflow: auto;
      max-block-size: 24rem;
      padding: var(--space-s);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-control);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    p {
      min-block-size: 1.5em;
    }

    p.changed {
      border-inline-start: 3px solid var(--color-warning);
      padding-inline-start: var(--space-xs);
      background: var(--color-surface-raised);
    }

    .part {
      text-decoration: underline 2px var(--color-warning);
      font-weight: 600;
    }

    .mark {
      position: absolute;
      overflow: hidden;
      inline-size: 1px;
      block-size: 1px;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  `,
})
export class CompareView {
  readonly left = input.required<string>();
  readonly right = input.required<string>();
  readonly leftLabel = input.required<string>();
  readonly rightLabel = input.required<string>();

  private readonly rows = computed(() => compare(this.left(), this.right()));
  protected readonly same = computed(() => this.rows().every((row) => !row.changed));
  protected readonly sides = computed(() => [
    {
      label: this.leftLabel(),
      mark: 'compare.removed' as const,
      lines: this.rows().flatMap((row) => (row.left ? [{ parts: row.left, changed: row.changed }] : [])),
    },
    {
      label: this.rightLabel(),
      mark: 'compare.added' as const,
      lines: this.rows().flatMap((row) => (row.right ? [{ parts: row.right, changed: row.changed }] : [])),
    },
  ]);
}
