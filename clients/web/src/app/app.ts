import { ChangeDetectionStrategy, Component, effect, inject, untracked } from '@angular/core';
import { MessageKey } from '@omnethry/design';
import { LockPage } from './auth/lock-page';
import { SignInPage } from './auth/sign-in-page';
import { TranslatePipe } from './core/i18n';
import { IdleLock } from './core/idle-lock';
import { PageTitle } from './core/page-title';
import { Preferences } from './core/preferences';
import { Session, View } from './core/session';
import { Theme } from './core/theme';
import { SetupPage } from './setup/setup-page';
import { Shell } from './shell/shell';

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
  imports: [LockPage, SetupPage, Shell, SignInPage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (session.view()) {
      @case ('shell') {
        <app-shell />
      }
      @case ('setup') {
        <app-setup-page />
      }
      @case ('signIn') {
        <app-sign-in-page />
      }
      @case ('locked') {
        <app-lock-page />
      }
      @case ('unreachable') {
        <main class="card">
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

  constructor() {
    // Applies the stored theme before the first view renders.
    inject(Theme);
    inject(IdleLock);
    const title = inject(PageTitle);
    const preferences = inject(Preferences);

    effect(() => {
      const view = this.session.view();
      title.gate(gateTitles[view] ?? null);
      // Brings the owner's theme and formats to this browser.
      if (view === 'shell') untracked(() => preferences.load().catch(() => undefined));
    });
  }
}
