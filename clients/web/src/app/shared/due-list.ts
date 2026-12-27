import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DueReminder, SnoozeChoice } from '@omnethry/contracts/today';
import { Dates } from '../core/dates';
import { TranslatePipe } from '../core/i18n';
import { PlanningChanges } from '../core/planning-changes';
import { Today } from '../core/today';
import { MenuButton } from './menu-button';

/** The reminders that are waiting, and what can be done with each. */
@Component({
  selector: 'app-due-list',
  imports: [MenuButton, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul>
      @for (reminder of reminders(); track reminder.reminderId) {
        <li>
          <a [routerLink]="[]" [queryParams]="{ item: reminder.recordId }" queryParamsHandling="merge">
            <strong dir="auto">{{ reminder.title }}</strong>
            <span class="hint">{{ dates.moment(reminder.firedAt) }}</span>
          </a>
          <div class="actions">
            @if (reminder.status && reminder.status !== 'done' && reminder.status !== 'cancelled') {
              <button type="button" class="button primary" [disabled]="busy()" (click)="complete(reminder)">
                {{ 'task.complete' | t }}
              </button>
            }
            <button
              type="button"
              class="button"
              [disabled]="busy()"
              [attr.aria-expanded]="snoozing() === reminder.reminderId"
              (click)="snoozing.set(snoozing() === reminder.reminderId ? null : reminder.reminderId)"
            >
              {{ 'reminder.snooze' | t }}
            </button>
            <button type="button" class="button" [disabled]="busy()" (click)="dismiss(reminder)">
              {{ 'reminder.dismiss' | t }}
            </button>
            <app-menu-button [recordId]="reminder.recordId" [title]="reminder.title" />
          </div>
          @if (snoozing() === reminder.reminderId) {
            <form class="snooze" novalidate (submit)="snoozeTo($event, reminder)">
              <button type="button" class="button" [disabled]="busy()" (click)="snooze(reminder, 'hour')">
                {{ 'reminder.snooze.hour' | t }}
              </button>
              <button type="button" class="button" [disabled]="busy()" (click)="snooze(reminder, 'tomorrow')">
                {{ 'reminder.snooze.tomorrow' | t }}
              </button>
              <input name="date" type="date" [value]="dates.today()" [attr.aria-label]="'reminder.date' | t" />
              <input name="time" type="time" [attr.aria-label]="'due.time' | t" />
              <button type="submit" class="button" [disabled]="busy()">{{ 'reminder.snooze.until' | t }}</button>
            </form>
          }
        </li>
      }
    </ul>
  `,
  styles: `
    ul {
      display: grid;
      gap: var(--space-s);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-s);
      padding: var(--space-s) var(--space-m);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-control);
    }

    a {
      display: grid;
      color: inherit;
      text-decoration: none;
      overflow-wrap: anywhere;
    }

    .snooze {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-s);
      flex-basis: 100%;
    }

    .snooze input {
      min-block-size: var(--touch-target);
      padding-inline: var(--space-s);
      border: 1px solid var(--color-border-strong);
      border-radius: var(--radius-control);
      background: var(--color-surface);
      color: var(--color-text);
      font: inherit;
    }
  `,
})
export class DueList {
  readonly reminders = input.required<DueReminder[]>();
  readonly changed = output<void>();

  private readonly today = inject(Today);
  private readonly changes = inject(PlanningChanges);
  protected readonly dates = inject(Dates);
  protected readonly busy = signal(false);
  protected readonly snoozing = signal<string | null>(null);

  protected complete(reminder: DueReminder): void {
    void this.act(() =>
      this.changes.status(
        { id: reminder.recordId, revision: Number(reminder.revision), status: reminder.status! },
        'done',
      ),
    );
  }

  protected dismiss(reminder: DueReminder): void {
    void this.act(() => this.today.dismiss(reminder));
  }

  protected snooze(reminder: DueReminder, until: SnoozeChoice, at?: { date: string; time: string }): void {
    void this.act(async () => {
      if (await this.today.snooze(reminder, until, at)) this.snoozing.set(null);
      return true;
    });
  }

  protected snoozeTo(event: Event, reminder: DueReminder): void {
    event.preventDefault();
    const form = new FormData(event.target as HTMLFormElement);
    const date = form.get('date') as string;
    const time = form.get('time') as string;
    if (date && time) this.snooze(reminder, 'at', { date, time });
  }

  private async act(change: () => Promise<boolean>): Promise<void> {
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
