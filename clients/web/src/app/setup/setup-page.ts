import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, signal } from '@angular/core';
import { MessageKey } from '@omnethry/design';
import { ApiError, describe } from '../core/api';
import { checkFields, FormState, formValues } from '../core/form-state';
import { TranslatePipe } from '../core/i18n';
import { PreferenceOptions, Preferences, PreferencesValues, PreferencesView } from '../core/preferences';
import { Session } from '../core/session';
import { Field } from '../shared/field';
import { FormMessage } from '../shared/form-message';
import { browserDefaults } from '../shared/preference-choices';
import { PreferencesForm } from '../shared/preferences-form';
import { RecoveryCodes } from '../shared/recovery-codes';
import { Logo } from '../shared/logo';

type Step = 'account' | 'codes' | 'preferences';

const titles = {
  account: 'setup.account.title',
  codes: 'setup.codes.title',
  preferences: 'setup.preferences.title',
} as const satisfies Record<Step, MessageKey>;

/** First run. The host remembers the step, so closing the browser loses nothing. */
@Component({
  selector: 'app-setup-page',
  imports: [Logo, Field, FormMessage, PreferencesForm, RecoveryCodes, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="card">
      <app-logo />
      <p class="hint">{{ 'setup.title' | t }} · {{ 'setup.step' | t: { step: number() } }}</p>
      <h1 tabindex="-1">{{ titles[step()] | t }}</h1>

      @switch (step()) {
        @case ('account') {
          <p>{{ 'setup.account.intro' | t }}</p>
          <form class="form" novalidate (submit)="claim($event)">
            <app-field
              label="field.setupCode"
              name="setupCode"
              hint="field.setupCode.hint"
              [error]="state.fields()['setupCode']"
            />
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
              autocomplete="new-password"
              hint="field.password.hint"
              [error]="state.fields()['password']"
            />
            <app-field
              label="field.confirmPassword"
              name="confirm"
              type="password"
              autocomplete="new-password"
              [error]="state.fields()['confirm']"
            />
            <app-form-message [message]="state.message()" />
            <button type="submit" class="button primary" [disabled]="state.busy()">
              {{ 'setup.account.submit' | t }}
            </button>
          </form>
        }
        @case ('codes') {
          <app-recovery-codes (generated)="generated.set(true)" />
          @if (generated()) {
            <form class="form" (submit)="confirm($event)">
              <label class="check">
                <input type="checkbox" [checked]="saved()" (change)="saved.set(!saved())" />
                {{ 'codes.saved' | t }}
              </label>
              <app-form-message [message]="state.message()" />
              <button type="submit" class="button primary" [disabled]="!saved() || state.busy()">
                {{ 'codes.continue' | t }}
              </button>
            </form>
          }
        }
        @case ('preferences') {
          @if (loaded(); as loaded) {
            <app-preferences-form
              [initial]="loaded.initial"
              [options]="loaded.options"
              submitLabel="setup.finish"
              [busy]="state.busy()"
              [message]="state.message()"
              [errors]="state.fields()"
              (save)="finish($event, loaded.revision)"
            />
          } @else if (state.message(); as message) {
            <app-form-message [message]="message" />
            <button type="button" class="button" (click)="load()">{{ 'common.retry' | t }}</button>
          } @else {
            <p role="status">{{ 'common.loading' | t }}</p>
          }
        }
      }
    </main>
  `,
})
export class SetupPage {
  private readonly session = inject(Session);
  private readonly preferences = inject(Preferences);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly titles = titles;
  protected readonly state = new FormState();
  protected readonly generated = signal(false);
  protected readonly saved = signal(false);
  protected readonly loaded = signal<
    { initial: PreferencesValues; options: PreferenceOptions; revision: number } | undefined
  >(undefined);

  protected readonly step = computed<Step>(() => {
    const report = this.session.report();
    if (report?.status === 'unclaimed') return 'account';
    return report?.setupStep === 'preferences' ? 'preferences' : 'codes';
  });
  protected readonly number = computed(() => ['account', 'codes', 'preferences'].indexOf(this.step()) + 1);

  constructor() {
    let previous: Step | undefined;
    effect(() => {
      const step = this.step();
      // Moving between steps is moving between pages, so say where the reader now is.
      if (previous) setTimeout(() => this.host.nativeElement.querySelector('h1')?.focus());
      previous = step;
      this.state.message.set(null);
      this.state.fields.set({});
      if (step === 'preferences') void this.load();
    });
  }

  protected async load(): Promise<void> {
    this.state.message.set(null);
    try {
      const [view, options]: [PreferencesView, PreferenceOptions] = await Promise.all([
        this.preferences.load(),
        this.preferences.options(),
      ]);
      this.loaded.set({ initial: browserDefaults(options.timeZones), options, revision: view.revision });
    } catch (error) {
      this.state.message.set(describe(error));
    }
  }

  protected async claim(event: Event): Promise<void> {
    const { value } = formValues(event);
    await this.state.run(
      async () => {
        try {
          await this.session.claim({
            setupCode: value('setupCode'),
            userName: value('userName'),
            password: value('password'),
          });
        } catch (error) {
          // Claimed from another window while this form was open.
          if (error instanceof ApiError && error.code === 'setup.already_claimed') await this.session.refresh();
          throw error;
        }
      },
      checkFields(value, ['setupCode', 'userName', 'password', 'confirm'], { field: 'confirm', of: 'password' }),
    );
  }

  protected async confirm(event: Event): Promise<void> {
    event.preventDefault();
    await this.state.run(async () => {
      await this.session.command('recovery_codes.confirm', {});
      await this.session.refresh();
    });
  }

  protected async finish(values: PreferencesValues, revision: number): Promise<void> {
    await this.state.run(async () => {
      await this.session.command('setup.complete', values, { expectedRevision: revision });
      await this.preferences.load();
      await this.session.refresh();
    });
  }
}
