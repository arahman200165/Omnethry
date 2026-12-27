import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { beforeChoices } from '@omnethry/contracts/today';
import { Dates } from '../core/dates';
import { TranslatePipe } from '../core/i18n';
import { ReminderWhen } from '../core/today';

let sequence = 0;

/** When to be reminded: at a set time, or a while before the record is due. */
@Component({
  selector: 'app-reminder-form',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="form" novalidate (submit)="submit($event)">
      @if (dated()) {
        <div class="field">
          <label [for]="id + '-when'">{{ 'reminder.when' | t }}</label>
          <div class="control">
            <select #when [id]="id + '-when'" (change)="choice.set(+when.value)">
              <option value="-1" [selected]="choice() === -1">{{ 'reminder.atTime' | t }}</option>
              @for (option of choices; track option.key; let index = $index) {
                <option [value]="index" [selected]="choice() === index">{{ option.key | t }}</option>
              }
            </select>
          </div>
        </div>
      }
      @if (choice() === -1) {
        <div class="field">
          <label [for]="id + '-date'">{{ 'reminder.date' | t }}</label>
          <div class="control">
            <input [id]="id + '-date'" name="date" type="date" [value]="today" (input)="missing.set(false)" />
          </div>
        </div>
        <div class="field">
          <label [for]="id + '-time'">{{ 'due.time' | t }}</label>
          <div class="control">
            <input [id]="id + '-time'" name="time" type="time" (input)="missing.set(false)" />
          </div>
        </div>
      }
      @if (missing()) {
        <p class="error" role="alert">{{ 'reminder.incomplete' | t }}</p>
      }
      <div class="actions">
        <button type="submit" class="button primary" [disabled]="busy()">{{ 'reminder.add' | t }}</button>
      </div>
    </form>
  `,
})
export class ReminderForm {
  /** The record has a due date to count back from. */
  readonly dated = input(false);
  readonly busy = input(false);
  readonly added = output<ReminderWhen>();

  protected readonly id = `reminder-${++sequence}`;
  protected readonly choices = beforeChoices;
  /** The index of a time before due, or -1 for a set time. */
  protected readonly choice = signal(-1);
  protected readonly missing = signal(false);
  protected readonly today = inject(Dates).today();

  protected submit(event: Event): void {
    event.preventDefault();
    const before = this.choices[this.choice()];
    if (before) {
      this.added.emit({ before: { days: before.days, minutes: before.minutes } });
      return;
    }

    const form = new FormData(event.target as HTMLFormElement);
    const date = form.get('date') as string | null;
    const time = form.get('time') as string | null;
    if (!date || !time) return this.missing.set(true);
    this.added.emit({ at: { date, time } });
  }
}
