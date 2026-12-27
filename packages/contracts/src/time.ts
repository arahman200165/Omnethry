// Instants as people read them, in a chosen zone. The host decides what a typed time means; a
// client only shows it again.

/** The civil date and clock time an instant has in a zone. */
export function zoned(instant: string | Date, zone?: string): { date: string; time: string } {
  // This locale writes dates as yyyy-mm-dd and, with this cycle, times as HH:mm.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((found) => found.type === type)!.value;
  return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` };
}

export function addDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

/** A typed clock time, or null. `9:00` is accepted and written `09:00`. */
export function parseTime(value: string): string | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match ? `${match[1]!.padStart(2, '0')}:${match[2]}` : null;
}

/** A clock time as the region writes it. */
export function clockText(time: string, region?: string): string {
  return new Intl.DateTimeFormat(region, { timeStyle: 'short', timeZone: 'UTC' }).format(
    new Date(`1970-01-01T${time}:00Z`),
  );
}
