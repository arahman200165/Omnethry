import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { checkFields, FormState, formValues } from '../core/form-state';
import { TranslatePipe } from '../core/i18n';
import { Session } from '../core/session';
import { Field } from '../shared/field';
import { FormMessage } from '../shared/form-message';
import { Logo } from '../shared/logo';

/** Signing in, or resetting the password with a code. */
@Component({
  selector: 'app-sign-in-page',
  imports: [Logo, Field, FormMessage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="card">
      <app-logo />
      @if (recovering()) {
        <h1>{{ 'recover.title' | t }}</h1>
        <p>{{ (restored() ? 'recover.restored' : 'recover.intro') | t }}</p>
        <form class="form" novalidate (submit)="recover($event)">
          <app-field label="field.code" name="code" [error]="state.fields()['code']" />
          <app-field
            label="field.newPassword"
            name="newPassword"
            type="password"
            autocomplete="new-password"
            hint="field.password.hint"
            [error]="state.fields()['newPassword']"
          />
          <app-field
            label="field.confirmPassword"
            name="confirm"
            type="password"
            autocomplete="new-password"
            [error]="state.fields()['confirm']"
          />
          <app-form-message [message]="state.message()" />
          <button type="submit" class="button primary" [disabled]="state.busy()">{{ 'recover.submit' | t }}</button>
        </form>
        @if (!restored()) {
          <button type="button" class="button" (click)="show(false)">{{ 'recover.back' | t }}</button>
        }
      } @else {
        <h1>{{ 'signIn.title' | t }}</h1>
        <form class="form" novalidate (submit)="signIn($event)">
          <app-field
            label="field.userName"
            name="userName"
            autocomplete="username"
            [error]="state.fields()['userName']"
          />
          <app-field
            label="field.password"
            name="password"
            type="password"
            autocomplete="current-password"
            [error]="state.fields()['password']"
          />
          <app-form-message [message]="state.message()" />
          <button type="submit" class="button primary" [disabled]="state.busy()">{{ 'signIn.submit' | t }}</button>
        </form>
        @if (local()) {
          <button type="button" class="button" (click)="show(true)">{{ 'signIn.forgot' | t }}</button>
        }
      }
    </main>
  `,
})
export class SignInPage {
  private readonly session = inject(Session);
  private readonly chosen = signal(false);

  protected readonly state = new FormState();
  /** A forgotten password is reset at the host computer. */
  protected readonly local = computed(() => this.session.report()?.local !== false);
  protected readonly restored = computed(() => this.session.report()?.passwordResetRequired === true);
  protected readonly recovering = computed(() => this.restored() || this.chosen());

  protected show(recovering: boolean): void {
    this.chosen.set(recovering);
    this.state.message.set(null);
    this.state.fields.set({});
  }

  protected async signIn(event: Event): Promise<void> {
    const { value } = formValues(event);
    await this.state.run(
      () => this.session.signIn({ userName: value('userName'), password: value('password') }),
      checkFields(value, ['userName', 'password']),
    );
  }

  protected async recover(event: Event): Promise<void> {
    const { value } = formValues(event);
    await this.state.run(
      () => this.session.recover({ code: value('code'), newPassword: value('newPassword') }),
      checkFields(value, ['code', 'newPassword', 'confirm'], { field: 'confirm', of: 'newPassword' }),
    );
  }
}
