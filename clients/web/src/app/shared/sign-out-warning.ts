import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { TranslatePipe, translate } from '../core/i18n';
import { Modal } from './modal';

/** Asks before unsaved note text is thrown away. */
@Component({
  selector: 'app-sign-out-warning',
  imports: [Modal, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-modal [heading]="heading" (dismissed)="dismissed.emit()">
      <p>{{ 'drafts.signOutWarning' | t }}</p>
      <div class="actions">
        <button type="button" class="button primary" (click)="confirmed.emit()">{{ 'lock.signOut' | t }}</button>
        <button type="button" class="button" data-autofocus (click)="dismissed.emit()">
          {{ 'common.cancel' | t }}
        </button>
      </div>
    </app-modal>
  `,
})
export class SignOutWarning {
  readonly confirmed = output<void>();
  readonly dismissed = output<void>();
  protected readonly heading = translate('lock.signOut');
}
