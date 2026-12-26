import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Message } from '../core/api';
import { TranslatePipe } from '../core/i18n';

/** Why the last submission failed. Announced as it appears. */
@Component({
  selector: 'app-form-message',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (message(); as message) {
      <p class="error" role="alert">{{ message.key | t: message.values }}</p>
    }
  `,
})
export class FormMessage {
  readonly message = input.required<Message | null>();
}
