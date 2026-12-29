import { inject, Injectable } from '@angular/core';
import { addDays, clockText, zoned } from '@omnethry/contracts/time';
import { Preferences } from './preferences';

const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const ages: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
];

/** Civil dates, in the owner's time zone rather than this computer's. */
@Injectable({ providedIn: 'root' })
export class Dates {
  private readonly preferences = inject(Preferences);

  get zone(): string | undefined {
    return this.preferences.view()?.values.timeZone;
  }

  /** An instant's date and time as words, where the owner is. */
  moment(instant: string): string {
    const { date, time } = zoned(instant, this.zone);
    return `${this.day(date)}, ${this.clock(time)}`;
  }

  /** A clock time, `HH:mm`, as the region writes it. */
  clock(time: string): string {
    return clockText(time, this.preferences.view()?.values.region);
  }

  /** The clock time an instant has where the owner is. */
  timeOf(instant: string): string {
    return this.clock(zoned(instant, this.zone).time);
  }

  /** Today as `yyyy-mm-dd`. */
  today(now = new Date()): string {
    // This locale writes dates in that form.
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: this.preferences.view()?.values.timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  }

  tomorrow(): string {
    return addDays(this.today(), 1);
  }

  /** The next day the owner's week starts on. */
  nextWeek(): string {
    const start = weekdays.indexOf(this.preferences.view()?.values.weekStart ?? 'monday');
    const today = this.today();
    const ahead = (start - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7 || 7;
    return addDays(today, ahead);
  }

  /** A civil date in words, the same wherever it is read. */
  day(date: string): string {
    return new Intl.DateTimeFormat(this.preferences.view()?.values.region, {
      dateStyle: 'full',
      timeZone: 'UTC',
    }).format(new Date(`${date}T00:00:00Z`));
  }

  /** A civil date in a few characters, such as "24 Dec", with the year when it is not this one. */
  short(date: string): string {
    const year = date.slice(0, 4) === this.today().slice(0, 4) ? undefined : 'numeric';
    return this.civil(date, { day: 'numeric', month: 'short', year });
  }

  /** The day of the week, in full or abbreviated. */
  weekday(date: string, length: 'long' | 'short' = 'long'): string {
    return this.civil(date, { weekday: length });
  }

  private civil(date: string, options: Intl.DateTimeFormatOptions): string {
    return new Intl.DateTimeFormat(this.preferences.view()?.values.region, { ...options, timeZone: 'UTC' }).format(
      new Date(`${date}T00:00:00Z`),
    );
  }

  /** How long ago, roughly. */
  age(instant: string, now = Date.now()): string {
    const seconds = Math.round((new Date(instant).getTime() - now) / 1000);
    const format = new Intl.RelativeTimeFormat(this.preferences.view()?.values.language, {
      numeric: 'auto',
      style: 'short',
    });
    const [unit, size] = ages.find(([, length]) => Math.abs(seconds) >= length) ?? ['minute', 60];
    return format.format(Math.trunc(seconds / size), unit);
  }
}

export { addDays };
