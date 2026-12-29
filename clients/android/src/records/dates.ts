/** Civil dates, `yyyy-mm-dd`, in the owner's time zone rather than this phone's. */

import { addDays, clockText, zoned } from '@omnethry/contracts/time';

const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function today(timeZone?: string, now = new Date()): string {
  const parts = (zone?: string) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
  let found: Intl.DateTimeFormatPart[];
  try {
    found = parts(timeZone);
  } catch {
    // The host may know a time zone this phone does not yet.
    found = parts();
  }
  const part = (type: string) => found.find((item) => item.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export { addDays, clockText };

/** The clock time an instant has in the owner's zone. */
export function timeOf(instant: string, timeZone?: string, region?: string): string {
  let found: string;
  try {
    found = zoned(instant, timeZone).time;
  } catch {
    found = zoned(instant).time;
  }
  return clockText(found, region);
}

/** An instant's date and time as words, where the owner is. */
export const moment = (instant: string, timeZone?: string, region?: string): string =>
  `${day(today(timeZone, new Date(instant)), region)}, ${timeOf(instant, timeZone, region)}`;

/** The next day the owner's week starts on. */
export function nextWeek(from: string, weekStart = 'monday'): string {
  const start = weekdays.indexOf(weekStart);
  return addDays(from, (start - new Date(`${from}T00:00:00Z`).getUTCDay() + 7) % 7 || 7);
}

/** Whether the text is a real date. */
export function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  // 30 February would otherwise roll into March.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** Whether the text is a real date after `from`. */
export const isLaterDate = (text: string, from: string): boolean => isDate(text) && text > from;

/** A civil date in words, the same wherever it is read. */
export function day(date: string, region?: string): string {
  return new Intl.DateTimeFormat(region, { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

const civil = (date: string, region: string | undefined, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(region, { ...options, timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/** A day and month, with the year only where it is another one. */
export const shortDay = (date: string, today: string, region?: string): string =>
  civil(date, region, {
    day: 'numeric',
    month: 'short',
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  });

export const weekdayName = (date: string, region?: string): string => civil(date, region, { weekday: 'long' });
