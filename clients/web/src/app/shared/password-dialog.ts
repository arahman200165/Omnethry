import { afterNextRender, ChangeDetectionStrategy, Component, ElementRef, inject, viewChild } from '@angular/core';
import { checkFields, FormState, formValues } from '../core/form-state';
import { TranslatePipe } from '../core/i18n';
import { PasswordPrompt } from '../core/password-prompt';
import { Session } from '../core/session';
import { Field } from './field';
import { FormMessage } from './form-message';

/** A modal dialog, so that nothing behind it can be used and Escape leaves it. */
@Component({
  selector: 'app-password-dialog',
  imports: [Field, FormMessage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog class="panel" aria-labelledby="confirm-title" (cancel)="cancel($event)">
      <form class="form" novalidate (submit)="confirm($event)">
        <h2 id="confirm-title">{{ words[prompt.purpose()].title | t }}</h2>
        <p>{{ words[prompt.purpose()].intro | t }}</p>
        <app-field
          label="field.password"
          name="password"
          type="password"
          autocomplete="current-password"
          [error]="state.fields()['password']"
        />
        <app-form-message [message]="state.message()" />
        <div class="actions">
          <button type="submit" class="button primary" [disabled]="state.busy()">{{ 'confirm.submit' | t }}</button>
          <button type="button" class="button" (click)="close(false)">{{ 'common.cancel' | t }}</button>
        </div>
      </form>
    </dialog>
  `,
  styles: `
    dialog {
      inline-size: min(28rem, 100% - 2rem);
      color: var(--color-text);
    }

    h2,
    p {
      margin: 0;
    }
  `,
})
export class PasswordDialog {
  private readonly session = inject(Session);
  protected readonly prompt = inject(PasswordPrompt);
  protected readonly words = {
    confirm: { title: 'confirm.title', intro: 'confirm.intro' },
    open: { title: 'protected.title', intro: 'protected.intro' },
    approve: { title: 'approve.title', intro: 'approve.intro' },
  } as const;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  protected readonly state = new FormState();

  constructor() {
    afterNextRender(() => {
      const dialog = this.dialog().nativeElement;
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.open = true;
      dialog.querySelector('input')?.focus();
    });
  }

  protected async confirm(event: Event): Promise<void> {
    const { value } = formValues(event);
    const confirmed = await this.state.run(() => this.send(value('password')), checkFields(value, ['password']));
    if (confirmed) this.close(true);
  }

  private send(password: string): Promise<void> {
    switch (this.prompt.purpose()) {
      case 'open':
        return this.session.openProtected(password);
      case 'approve':
        return this.session.approve(password);
      default:
        return this.session.confirmPassword(password);
    }
  }

  protected cancel(event: Event): void {
    event.preventDefault();
    this.close(false);
  }

  protected close(confirmed: boolean): void {
    this.prompt.answer(confirmed);
  }
}
