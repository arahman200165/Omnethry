import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { TranslatePipe } from '../core/i18n';
import { RecordMenu } from '../core/record-menu';
import { Icon } from '../shell/icon';

/** The button every row and record has for its actions. */
@Component({
  selector: 'app-menu-button',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="button quiet icon small"
      aria-haspopup="dialog"
      [attr.aria-label]="'menu.open' | t: { title: title() }"
      (click)="menu.open(recordId())"
    >
      <app-icon name="dots" />
    </button>
  `,
})
export class MenuButton {
  readonly recordId = input.required<string>();
  readonly title = input.required<string>();

  protected readonly menu = inject(RecordMenu);
}
