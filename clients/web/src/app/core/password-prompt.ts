import { Injectable, signal } from '@angular/core';

/**
 * Why the password is asked for: a change that wants it to have been entered lately, showing the
 * restricted records, or one change that wants it at that moment.
 */
export type PasswordPurpose = 'confirm' | 'open' | 'approve';

/** Asks the owner to enter the password again, for what the host will not do without it. */
@Injectable({ providedIn: 'root' })
export class PasswordPrompt {
  private waiting: ((confirmed: boolean) => void)[] = [];
  readonly asking = signal(false);
  readonly purpose = signal<PasswordPurpose>('confirm');

  ask(purpose: PasswordPurpose = 'confirm'): Promise<boolean> {
    this.purpose.set(purpose);
    this.asking.set(true);
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  answer(confirmed: boolean): void {
    this.asking.set(false);
    for (const resolve of this.waiting.splice(0)) resolve(confirmed);
  }
}
