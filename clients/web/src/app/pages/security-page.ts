import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { components } from '@omnethry/contracts';
import { isMessageKey } from '@omnethry/design';
import { API_CLIENT } from '../core/api-client';
import { call, describe, Message } from '../core/api';
import { Changes } from '../core/changes';
import { checkFields, FormState, formValues } from '../core/form-state';
import { translate, TranslatePipe } from '../core/i18n';
import { Preferences } from '../core/preferences';
import { Session } from '../core/session';
import { Field } from '../shared/field';
import { FormMessage } from '../shared/form-message';
import { RecoveryCodes } from '../shared/recovery-codes';
import { DraftStore } from '../core/draft-store';
import { SignOutWarning } from '../shared/sign-out-warning';

type SessionSummary = components['schemas']['SessionSummary'];
type SecurityEvent = components['schemas']['SecurityEventView'];

@Component({
  selector: 'app-security-page',
  host: { class: 'page narrow' },
  imports: [Field, FormMessage, RecoveryCodes, SignOutWarning, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel stack" aria-labelledby="sessions-title">
      <h2 id="sessions-title">{{ 'security.sessions' | t }}</h2>
      @if (sessions(); as sessions) {
        <ul class="rows">
          @for (item of sessions; track item.id) {
            <li>
              <span>
                <strong>{{ item.client }}</strong>
                @if (item.current) {
                  <span class="badge">{{ 'security.current' | t }}</span>
                }
                @if (item.locked) {
                  <span class="badge">{{ 'security.locked' | t }}</span>
                }
                <span class="hint">{{ 'security.lastActive' | t: { when: format(item.lastActiveAt) } }}</span>
              </span>
              <button
                type="button"
                class="button small"
                [attr.aria-label]="
                  'security.signOutSession' | t: { client: item.client, when: format(item.lastActiveAt) }
                "
                [disabled]="actions.busy()"
                (click)="revoke(item)"
              >
                {{ 'security.signOut' | t }}
              </button>
            </li>
          }
        </ul>
        <label class="check">
          <input #unpair type="checkbox" />
          {{ 'security.unpair' | t }}
        </label>
        <p class="hint">{{ 'devices.deletesUnsent' | t }}</p>
        <div class="actions">
          <button type="button" class="button" (click)="session.lock()">{{ 'lock.now' | t }}</button>
          <button type="button" class="button" [disabled]="actions.busy()" (click)="revokeAll(unpair.checked)">
            {{ 'security.signOutAll' | t }}
          </button>
        </div>
        <app-form-message [message]="actions.message()" />
      } @else if (failure(); as failure) {
        <app-form-message [message]="failure" />
        <button type="button" class="button" (click)="load()">{{ 'common.retry' | t }}</button>
      } @else {
        <p role="status">{{ 'common.loading' | t }}</p>
      }
    </section>

    <section class="panel stack" aria-labelledby="drafts-title">
      <h2 id="drafts-title">{{ 'drafts.title' | t }}</h2>
      <label class="check">
        <input #keep type="checkbox" [checked]="drafts.enabled()" (change)="drafts.enable(keep.checked)" />
        {{ 'drafts.keep' | t }}
      </label>
      <p class="hint">{{ 'drafts.keep.hint' | t }}</p>
    </section>

    @if (signingOut(); as proceed) {
      <app-sign-out-warning (confirmed)="signingOut.set(null); proceed()" (dismissed)="signingOut.set(null)" />
    }

    @if (!local()) {
      <p class="panel">{{ 'security.hostOnly' | t }}</p>
    } @else {
      <section class="panel stack" aria-labelledby="password-title">
        <h2 id="password-title">{{ 'security.password' | t }}</h2>
        <form class="form" novalidate (submit)="changePassword($event)">
          <app-field
            label="field.currentPassword"
            name="currentPassword"
            type="password"
            autocomplete="current-password"
            [error]="password.fields()['currentPassword']"
          />
          <app-field
            label="field.newPassword"
            name="newPassword"
            type="password"
            autocomplete="new-password"
            hint="field.password.hint"
            [error]="password.fields()['newPassword']"
          />
          <app-field
            label="field.confirmPassword"
            name="confirm"
            type="password"
            autocomplete="new-password"
            [error]="password.fields()['confirm']"
          />
          <label class="check">
            <input type="checkbox" name="unpairDevices" />
            {{ 'security.unpair' | t }}
          </label>
          <p class="hint">{{ 'devices.deletesUnsent' | t }}</p>
          <app-form-message [message]="password.message()" />
          <button type="submit" class="button primary" [disabled]="password.busy()">
            {{ 'security.password' | t }}
          </button>
          <p role="status">
            @if (passwordChanged()) {
              {{ 'security.password.done' | t }}
            }
          </p>
        </form>
      </section>

      <section class="panel stack" aria-labelledby="codes-title">
        <h2 id="codes-title">{{ 'security.codes' | t }}</h2>
        <p>{{ 'security.codes.remaining' | t: { count: remaining() } }}</p>
        <app-recovery-codes [askPassword]="true" (generated)="codesGenerated()" />
      </section>
    }

    <section class="panel stack" aria-labelledby="activity-title">
      <h2 id="activity-title">{{ 'security.activity' | t }}</h2>
      @if (events(); as events) {
        @if (events.length === 0) {
          <p>{{ 'security.activity.empty' | t }}</p>
        }
        <ul class="rows">
          @for (event of events; track event.id) {
            <li>
              <span>
                <strong>{{ eventName(event) }}</strong>
                <span class="hint">
                  {{ format(event.occurredAt) }}
                  @if (event.client) {
                    · {{ event.client }}
                  }
                </span>
              </span>
            </li>
          }
        </ul>
      }
    </section>
  `,
  styleUrl: './settings-page.css',
})
export class SecurityPage {
  private readonly client = inject(API_CLIENT);
  private readonly preferences = inject(Preferences);
  protected readonly session = inject(Session);
  protected readonly drafts = inject(DraftStore);
  /** What to do once the owner accepts losing unsaved notes. */
  protected readonly signingOut = signal<(() => void) | null>(null);

  protected readonly actions = new FormState();
  protected readonly password = new FormState();
  protected readonly sessions = signal<SessionSummary[] | undefined>(undefined);
  protected readonly events = signal<SecurityEvent[] | undefined>(undefined);
  protected readonly failure = signal<Message | null>(null);
  protected readonly passwordChanged = signal(false);
  protected readonly local = computed(() => this.session.report()?.local !== false);
  protected readonly remaining = computed(() => this.session.report()?.recoveryCodesRemaining ?? 0);

  constructor() {
    void this.load();
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (topic === 'session' || topic === 'resync') void this.load();
      });
  }

  protected async load(): Promise<void> {
    this.failure.set(null);
    try {
      const [sessions, events] = await Promise.all([
        call(this.client.GET('/api/v1/sessions')),
        call(this.client.GET('/api/v1/security-events')),
      ]);
      this.sessions.set(sessions);
      this.events.set(events);
    } catch (error) {
      this.failure.set(describe(error));
    }
  }

  protected format(instant: string): string {
    return this.preferences.format(instant);
  }

  protected eventName(event: SecurityEvent): string {
    // A newer host may record kinds this page does not know.
    const key = `event.${event.type}`;
    return translate(isMessageKey(key) ? key : 'event.other');
  }

  protected async revoke(item: SessionSummary): Promise<void> {
    if (item.current) {
      await this.leaving(() => this.actions.run(() => this.session.signOut()));
      return;
    }

    await this.actions.run(async () => {
      await this.session.command('session.revoke', {}, { subjectId: item.id });
      await this.load();
    });
  }

  protected async revokeAll(unpairDevices: boolean): Promise<void> {
    await this.leaving(() => this.actions.run(() => this.session.signOutEverywhere(unpairDevices)));
  }

  private async leaving(signOut: () => Promise<unknown>): Promise<void> {
    if (await this.drafts.hasUnsaved()) this.signingOut.set(() => void signOut());
    else await signOut();
  }

  protected async changePassword(event: Event): Promise<void> {
    const { form, value } = formValues(event);
    this.passwordChanged.set(false);
    const changed = await this.password.run(
      () =>
        this.session.changePassword({
          currentPassword: value('currentPassword'),
          newPassword: value('newPassword'),
          unpairDevices: value('unpairDevices') === 'on',
        }),
      checkFields(value, ['currentPassword', 'newPassword', 'confirm'], { field: 'confirm', of: 'newPassword' }),
    );
    if (changed) {
      form.reset();
      this.passwordChanged.set(true);
      await this.load();
    }
  }

  protected async codesGenerated(): Promise<void> {
    await this.session.refresh();
    await this.load();
  }
}
