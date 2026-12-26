import { ElementRef, inject, signal } from '@angular/core';
import { MessageKey } from '@omnethry/design';
import { ApiError, describe, describeFields, Message } from './api';

/** Submission state shared by every form. Create it in a component's field initialiser. */
export class FormState {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly busy = signal(false);
  readonly message = signal<Message | null>(null);
  readonly fields = signal<Partial<Record<string, MessageKey>>>({});

  /** Runs one submission. Field problems found before sending are passed in `local`. */
  async run(action: () => Promise<void>, local: Partial<Record<string, MessageKey>> = {}): Promise<boolean> {
    if (this.busy()) return false;

    this.message.set(null);
    this.fields.set(local);
    if (Object.keys(local).length > 0) {
      this.showProblem({ key: 'error.fields' });
      return false;
    }

    this.busy.set(true);
    try {
      await action();
      return true;
    } catch (error) {
      // The owner closed the password prompt, and knows that nothing happened.
      if (error instanceof ApiError && error.code === 'auth.cancelled') return false;
      this.fields.set(describeFields(error));
      this.showProblem(describe(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  private showProblem(message: Message): void {
    this.message.set(message);
    // After the view has marked the fields.
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }
}

export function formValues(event: Event): { form: HTMLFormElement; value: (name: string) => string } {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const data = new FormData(form);
  return { form, value: (name) => (data.get(name) as string | null) ?? '' };
}

/** Every named field must hold something, and a repeated password must match. */
export function checkFields(
  value: (name: string) => string,
  required: string[],
  confirms?: { field: string; of: string },
): Partial<Record<string, MessageKey>> {
  const problems: Partial<Record<string, MessageKey>> = {};
  for (const name of required) {
    if (value(name).trim() === '') problems[name] = 'error.required';
  }
  if (confirms && !problems[confirms.field] && value(confirms.field) !== value(confirms.of)) {
    problems[confirms.field] = 'error.passwordMismatch';
  }
  return problems;
}
