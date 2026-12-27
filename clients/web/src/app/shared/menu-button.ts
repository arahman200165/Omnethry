import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { TranslatePipe } from '../core/i18n';
import { RecordMenu } from '../core/record-menu';

/** The button every row and record has for its actions. */
@Component({
  selector: 'app-menu-button',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="button"
      aria-haspopup="dialog"
      [attr.aria-label]="'menu.open' | t: { title: title() }"
      (click)="menu.open(recordId())"
    >
      ⋯
    </button>
  `,
})
export class MenuButton {
  readonly recordId = input.required<string>();
  readonly title = input.required<string>();

  protected readonly menu = inject(RecordMenu);
}
