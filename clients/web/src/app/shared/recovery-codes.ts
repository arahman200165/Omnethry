import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { ApiError } from '../core/api';
import { checkFields, FormState, formValues } from '../core/form-state';
import { TranslatePipe } from '../core/i18n';
import { Session } from '../core/session';
import { Field } from './field';
import { FormMessage } from './form-message';

/** Makes a fresh set of codes and shows it, once. */
@Component({
  selector: 'app-recovery-codes',
  imports: [Field, FormMessage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p>{{ 'codes.intro' | t }}</p>

    @if (codes().length > 0) {
      <p>
        <strong>{{ 'codes.once' | t }}</strong>
      </p>
      <ul class="codes" [attr.aria-label]="'codes.list' | t">
        @for (code of codes(); track code) {
          <li>
            <code>{{ code }}</code>
          </li>
        }
      </ul>
      <div class="actions">
        <button type="button" class="button" (click)="copy()">
          {{ (copied() ? 'codes.copied' : 'codes.copy') | t }}
        </button>
        <button type="button" class="button" (click)="download()">{{ 'codes.download' | t }}</button>
      </div>
    } @else {
      <form class="form" novalidate (submit)="generate($event)">
        <p>{{ 'codes.replaces' | t }}</p>
        @if (askPassword() || passwordRequired()) {
          <app-field
            label="field.password"
            name="password"
            type="password"
            autocomplete="current-password"
            [error]="state.fields()['password']"
          />
        }
        <app-form-message [message]="state.message()" />
        <button type="submit" class="button primary" [disabled]="state.busy()">{{ 'codes.generate' | t }}</button>
      </form>
    }
  `,
  styleUrl: './recovery-codes.css',
})
export class RecoveryCodes {
  private readonly session = inject(Session);
  readonly askPassword = input(false);
  readonly generated = output<void>();

  protected readonly state = new FormState();
  protected readonly codes = signal<string[]>([]);
  protected readonly copied = signal(false);
  protected readonly passwordRequired = signal(false);

  protected async generate(event: Event): Promise<void> {
    const { value } = formValues(event);
    const asked = this.askPassword() || this.passwordRequired();
    await this.state.run(
      async () => {
        try {
          this.codes.set(await this.session.generateRecoveryCodes(asked ? value('password') : undefined));
          this.generated.emit();
        } catch (error) {
          // Setup was resumed long after signing in.
          if (error instanceof ApiError && error.code === 'auth.password_required') {
            this.passwordRequired.set(true);
            return;
          }
          throw error;
        }
      },
      asked ? checkFields(value, ['password']) : {},
    );
  }

  protected async copy(): Promise<void> {
    await navigator.clipboard.writeText(this.codes().join('\n'));
    this.copied.set(true);
  }

  protected download(): void {
    const file = new Blob([`${this.codes().join('\n')}\n`], { type: 'text/plain' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = 'omnethry-recovery-codes.txt';
    link.click();
    URL.revokeObjectURL(link.href);
  }
}
