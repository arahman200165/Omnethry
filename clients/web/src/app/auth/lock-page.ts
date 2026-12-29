import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { checkFields, FormState, formValues } from '../core/form-state';
import { DraftStore } from '../core/draft-store';
import { TranslatePipe } from '../core/i18n';
import { Session } from '../core/session';
import { Field } from '../shared/field';
import { FormMessage } from '../shared/form-message';
import { SignOutWarning } from '../shared/sign-out-warning';
import { Logo } from '../shared/logo';

/** Stands in place of the whole shell, so nothing behind it is on the page to reveal. */
@Component({
  selector: 'app-lock-page',
  imports: [Logo, Field, FormMessage, SignOutWarning, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="card">
      <app-logo />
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
    @defer (when warning(); prefetch on idle) {
      @if (warning()) {
        <app-sign-out-warning (confirmed)="signOut(true)" (dismissed)="warning.set(false)" />
      }
    }
  `,
})
export class LockPage {
  private readonly session = inject(Session);
  private readonly drafts = inject(DraftStore);
  protected readonly state = new FormState();
  protected readonly warning = signal(false);
  protected readonly name = computed(() => this.session.report()?.userName ?? '');

  protected async unlock(event: Event): Promise<void> {
    const { value } = formValues(event);
    await this.state.run(() => this.session.unlock(value('password')), checkFields(value, ['password']));
  }

  protected async signOut(accepted = false): Promise<void> {
    if (!accepted && (await this.drafts.hasUnsaved())) return this.warning.set(true);
    this.warning.set(false);
    await this.state.run(() => this.session.signOut());
  }
}
