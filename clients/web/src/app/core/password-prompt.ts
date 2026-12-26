import { Injectable, signal } from '@angular/core';

/** Asks the owner to enter the password again, for a change that the host will not take without it. */
@Injectable({ providedIn: 'root' })
export class PasswordPrompt {
  private waiting: ((confirmed: boolean) => void)[] = [];
  readonly asking = signal(false);

  ask(): Promise<boolean> {
    this.asking.set(true);
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  answer(confirmed: boolean): void {
    this.asking.set(false);
    for (const resolve of this.waiting.splice(0)) resolve(confirmed);
  }
}
