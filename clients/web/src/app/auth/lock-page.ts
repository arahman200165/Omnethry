import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { checkFields, FormState, formValues } from '../core/form-state';
import { TranslatePipe } from '../core/i18n';
import { Session } from '../core/session';
import { Field } from '../shared/field';
import { FormMessage } from '../shared/form-message';

/** Stands in place of the whole shell, so nothing behind it is on the page to reveal. */
@Component({
  selector: 'app-lock-page',
  imports: [Field, FormMessage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="card">
      <h1>{{ 'lock.title' | t }}</h1>
      <p>{{ 'lock.intro' | t: { name: name() } }}</p>
      <form class="form" novalidate (submit)="unlock($event)">
        <app-field
          label="field.password"
          name="password"
          type="password"
          autocomplete="current-password"
          [error]="state.fields()['password']"
        />
        <app-form-message [message]="state.message()" />
        <button type="submit" class="button primary" [disabled]="state.busy()">{{ 'lock.unlock' | t }}</button>
      </form>
      <button type="button" class="button" [disabled]="state.busy()" (click)="signOut()">
        {{ 'lock.signOut' | t }}
      </button>
    </main>
  `,
})
export class LockPage {
  private readonly session = inject(Session);
  protected readonly state = new FormState();
  protected readonly name = computed(() => this.session.report()?.userName ?? '');

  protected async unlock(event: Event): Promise<void> {
    const { value } = formValues(event);
    await this.state.run(() => this.session.unlock(value('password')), checkFields(value, ['password']));
  }

  protected async signOut(): Promise<void> {
    await this.state.run(() => this.session.signOut());
  }
}
