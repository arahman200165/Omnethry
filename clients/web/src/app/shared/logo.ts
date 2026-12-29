import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { logoMark, logoWordmark } from '@omnethry/design';

/** The mark, or the mark with the name. The name is in the text colour, so it follows the theme. */
@Component({
  selector: 'app-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg role="img" aria-label="Omnethry" [attr.viewBox]="markOnly() ? '0 0 120 120' : '0 0 522 120'">
      @for (part of mark; track part.color) {
        <path [attr.fill]="part.color" [attr.d]="part.d" />
      }
      @if (!markOnly()) {
        <path class="name" [attr.d]="wordmark" />
      }
    </svg>
  `,
  host: { '[style.block-size.rem]': 'size()' },
  styles: `
    :host {
      display: inline-block;
    }

    svg {
      display: block;
      block-size: 100%;
    }

    .name {
      fill: var(--color-text);
    }
  `,
})
export class Logo {
  readonly markOnly = input(false);
  /** Height in rem. */
  readonly height = input(2.125);
  protected readonly size = computed(() => this.height());
  protected readonly mark = logoMark;
  protected readonly wordmark = logoWordmark;
}
