/** Civil dates, `yyyy-mm-dd`, in the owner's time zone rather than this phone's. */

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

export function addDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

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
