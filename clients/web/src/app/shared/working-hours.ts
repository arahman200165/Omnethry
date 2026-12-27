import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { parseTime } from '@omnethry/contracts/time';
import { WeekDayName, workDays, WorkingHours } from '@omnethry/contracts/today';
import { describe, Message } from '../core/api';
import { TranslatePipe } from '../core/i18n';
import { Preferences } from '../core/preferences';
import { Today } from '../core/today';
import { Undo } from '../core/undo';
import { FormMessage } from './form-message';

interface Day {
  day: WeekDayName;
  works: boolean;
  start: string;
  end: string;
}

/** The hours Today counts as available, and what it keeps free of them. */
@Component({
  selector: 'app-working-hours',
  imports: [FormMessage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel stack" aria-labelledby="hours-heading">
      <h2 id="hours-heading">{{ 'hours.title' | t }}</h2>
      <p class="hint">{{ 'hours.hint' | t }}</p>
      <app-form-message [message]="failure()" />
      @if (days(); as days) {
        <form class="stack" novalidate (submit)="save($event)">
          @for (day of days; track day.day) {
            <fieldset>
              <legend class="visually-hidden">{{ name(day.day) }}</legend>
              <label class="check">
                <input
                  #works
                  type="checkbox"
                  [checked]="day.works"
                  (change)="change(day.day, { works: works.checked })"
                />
                {{ name(day.day) }}
              </label>
              <input
                #start
                type="time"
                [disabled]="!day.works"
                [value]="day.start"
                [attr.aria-label]="'hours.from' | t"
                (change)="change(day.day, { start: start.value })"
              />
              <input
                #end
                type="time"
                [disabled]="!day.works"
                [value]="day.end"
                [attr.aria-label]="'hours.to' | t"
                (change)="change(day.day, { end: end.value })"
              />
            </fieldset>
          }
          <div class="field">
            <label for="hours-buffer">{{ 'hours.buffer' | t }}</label>
            <div class="control">
              <input #buffer id="hours-buffer" type="number" min="0" max="1440" step="5" [value]="buffered()" />
            </div>
          </div>
          <div class="actions">
            <button type="submit" class="button primary" [disabled]="busy()" (click)="buffered.set(+buffer.value || 0)">
              {{ 'hours.save' | t }}
            </button>
          </div>
        </form>
      } @else if (failure()) {
        <button type="button" class="button" (click)="load()">{{ 'common.retry' | t }}</button>
      } @else {
        <p role="status">{{ 'common.loading' | t }}</p>
      }
    </section>
  `,
  styles: `
    h2 {
      margin: 0;
      font-size: var(--font-title);
    }

    p {
      margin: 0;
    }

    fieldset {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-s);
      margin: 0;
      padding: 0;
      border: 0;
    }

    fieldset .check {
      min-inline-size: 9rem;
    }

    input[type='time'] {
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
export class WorkingHoursSettings {
  private readonly today = inject(Today);
  private readonly undo = inject(Undo);
  protected readonly days = signal<Day[] | null>(null);
  protected readonly buffered = signal(0);
  protected readonly failure = signal<Message | null>(null);
  protected readonly busy = signal(false);
  private revision = 0;
  private readonly weekday = new Intl.DateTimeFormat(inject(Preferences).view()?.values.region, {
    weekday: 'long',
    timeZone: 'UTC',
  });

  protected name(day: WeekDayName): string {
    // 1 January 2024 was a Monday.
    return this.weekday.format(Date.UTC(2024, 0, workDays.indexOf(day) + 1));
  }

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failure.set(null);
    try {
      this.show(await this.today.hours());
    } catch (error) {
      this.failure.set(describe(error));
    }
  }

  protected change(day: WeekDayName, patch: Partial<Day>): void {
    this.days.update((days) => days!.map((other) => (other.day === day ? { ...other, ...patch } : other)));
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const working = this.days()!.filter((day) => day.works);
    if (this.busy()) return;
    if (working.some((day) => !parseTime(day.start) || !parseTime(day.end))) {
      return this.failure.set({ key: 'error.time' });
    }

    this.busy.set(true);
    this.failure.set(null);
    try {
      const saved = await this.today.setHours(
        this.revision,
        Math.round(this.buffered()),
        working.map(({ day, start, end }) => ({ day, start, end })),
      );
      if (saved) {
        this.undo.show({ key: 'done.hours' });
        await this.load();
      }
    } finally {
      this.busy.set(false);
    }
  }

  private show(hours: WorkingHours): void {
    this.revision = Number(hours.revision);
    this.buffered.set(Number(hours.bufferMinutes));
    const set = new Map(hours.days.map((day) => [day.day as WeekDayName, day]));
    // Nothing set yet: offer an ordinary week, which is stored only once saved.
    const fresh = this.revision === 0;
    this.days.set(
      workDays.map((day, index) => {
        const had = set.get(day);
        return {
          day,
          works: fresh ? index < 5 : !!had,
          start: had?.start ?? '09:00',
          end: had?.end ?? '17:00',
        };
      }),
    );
  }
}
