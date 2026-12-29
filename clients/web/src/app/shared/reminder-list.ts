import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { beforeChoices, ReminderInfo } from '@omnethry/contracts/today';
import { Dates } from '../core/dates';
import { translate, TranslatePipe } from '../core/i18n';
import { ReminderWhen, Today } from '../core/today';
import { ReminderForm } from './reminder-form';

/** The reminders of one record. */
@Component({
  selector: 'app-reminder-list',
  imports: [ReminderForm, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-labelledby="reminders-heading">
      <h3 id="reminders-heading">{{ 'reminder.heading' | t }}</h3>
      @if (reminders().length) {
        <ul aria-labelledby="reminders-heading">
          @for (reminder of reminders(); track reminder.id) {
            <li>
              <span>{{ describe(reminder) }}</span>
              @if (reminder.state !== 'pending') {
                <span class="badge">{{ $any('reminder.state.' + reminder.state) | t }}</span>
              }
              @if (!readOnly()) {
                <button
                  type="button"
                  class="button small"
                  [disabled]="busy()"
                  [attr.aria-label]="'reminder.removeNamed' | t: { when: describe(reminder) }"
                  (click)="remove(reminder.id)"
                >
                  ×
                </button>
              }
            </li>
          }
        </ul>
      }
      @if (!readOnly()) {
        @if (adding()) {
          <app-reminder-form [dated]="dated()" [busy]="busy()" (added)="add($event)" />
        }
        <button type="button" class="button small" [attr.aria-expanded]="adding()" (click)="adding.set(!adding())">
          {{ 'menu.remind' | t }}
        </button>
      }
    </section>
  `,
  styles: `
    section,
    ul {
      display: grid;
      gap: var(--space-s);
    }

    h3 {
      margin: 0;
      font-size: var(--font-small);
      color: var(--color-text-muted);
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-s);
    }

    li > span:first-child {
      flex: 1;
    }

    section > .button {
      justify-self: start;
    }
  `,
})
export class ReminderList {
  readonly recordId = input.required<string>();
  readonly revision = input.required<number>();
  readonly reminders = input.required<ReminderInfo[]>();
  readonly dated = input(false);
  readonly readOnly = input(false);
  readonly changed = output<void>();

  private readonly today = inject(Today);
  private readonly dates = inject(Dates);
  protected readonly busy = signal(false);
  protected readonly adding = signal(false);

  protected describe(reminder: ReminderInfo): string {
    const when = reminder.firesAt ? this.dates.moment(reminder.firesAt) : translate('reminder.noDue');
    if (reminder.daysBefore === null || reminder.daysBefore === undefined) return when;
    const days = Number(reminder.daysBefore);
    const minutes = Number(reminder.minutesBefore);
    const known = beforeChoices.find((choice) => choice.days === days && choice.minutes === minutes);
    const before = known ? translate(known.key) : translate('reminder.before.other', { days, minutes });
    return translate('reminder.relative', { before, when });
  }

  protected add(when: ReminderWhen): void {
    void this.act(async () => {
      if (await this.today.addReminder(this.recordId(), this.revision(), crypto.randomUUID(), when)) {
        this.adding.set(false);
      }
    });
  }

  protected remove(id: string): void {
    void this.act(async () => {
      await this.today.removeReminder(this.recordId(), this.revision(), id);
    });
  }

  private async act(change: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await change();
      this.changed.emit();
    } finally {
      this.busy.set(false);
    }
  }
}
