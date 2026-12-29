import { ChangeDetectionStrategy, Component, effect, inject, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MessageKey } from '@omnethry/design';
import { LockPage } from './auth/lock-page';
import { SignInPage } from './auth/sign-in-page';
import { Changes } from './core/changes';
import { TranslatePipe } from './core/i18n';
import { IdleLock } from './core/idle-lock';
import { PasswordPrompt } from './core/password-prompt';
import { PageTitle } from './core/page-title';
import { PlanningPrompts } from './core/planning-prompts';
import { Preferences } from './core/preferences';
import { Session, View } from './core/session';
import { Theme } from './core/theme';
import { SetupPage } from './setup/setup-page';
import { PasswordDialog } from './shared/password-dialog';
import { PlanningPromptsDialog } from './shared/planning-prompts-dialog';
import { Shell } from './shell/shell';
import { Logo } from './shared/logo';

const gateTitles: Partial<Record<View, MessageKey>> = {
  setup: 'setup.title',
  signIn: 'signIn.title',
  locked: 'lock.title',
};

/**
 * Chooses which screen the host's answer calls for. Anything private lives inside one of them, so
 * leaving it removes it from the page, whatever the address bar or the Back button say.
 */
@Component({
  selector: 'app-root',
  imports: [Logo, LockPage, PasswordDialog, PlanningPromptsDialog, SetupPage, Shell, SignInPage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (session.view()) {
      @case ('shell') {
        <app-shell />
        @defer (when prompt.asking(); prefetch on idle) {
          @if (prompt.asking()) {
            <app-password-dialog />
          }
        }
        @defer (when planning.question()) {
          @if (planning.question()) {
            <app-planning-prompts />
          }
        }
      }
      @case ('setup') {
        <!-- Used once in the life of an installation, so it is not part of what every visit loads. -->
        @defer (on immediate) {
          <app-setup-page />
        }
      }
      @case ('signIn') {
        <app-sign-in-page />
      }
      @case ('locked') {
        <app-lock-page />
      }
      @case ('unreachable') {
        <main class="card">
          <app-logo />
          <h1>{{ 'app.name' | t }}</h1>
          <p role="alert">{{ 'session.unreachable' | t }}</p>
          <button type="button" class="button primary" (click)="session.refresh()">{{ 'common.retry' | t }}</button>
        </main>
      }
      @default {
        <main class="card">
          <p role="status">{{ 'common.loading' | t }}</p>
        </main>
      }
    }
  `,
})
export class App {
  protected readonly session = inject(Session);
  protected readonly prompt = inject(PasswordPrompt);
  protected readonly planning = inject(PlanningPrompts);

  constructor() {
    // Applies the stored theme before the first view renders.
    inject(Theme);
    inject(IdleLock);
    const title = inject(PageTitle);
    const preferences = inject(Preferences);
    const load = () => preferences.load().catch(() => undefined);

    // What another window or device did.
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (topic === 'session' || topic === 'resync') void this.session.refresh();
        if ((topic === 'preferences' || topic === 'resync') && this.session.view() === 'shell') void load();
      });

    effect(() => {
      const view = this.session.view();
      // A prompt left behind a lock screen must not act later.
      if (view !== 'shell') untracked(() => this.prompt.answer(false));
      title.gate(gateTitles[view] ?? null);
      // Brings the owner's theme and formats to this browser.
      if (view === 'shell') untracked(load);
    });
  }
}
