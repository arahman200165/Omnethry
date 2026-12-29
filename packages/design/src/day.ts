import { hueOf, type Hue } from './tokens';

/** How Today is drawn, worked out the same way on the web and the phone. */

/** A task takes the hue of its project. Without one it has none, and is drawn in the border colour. */
export const rowHue = (task: { projectId?: string | null }): Hue | null =>
  task.projectId ? hueOf(task.projectId) : null;

/** A card is filled, so what has no project takes a hue of its own. */
export const cardHue = (task: { id: string; projectId?: string | null }): Hue => hueOf(task.projectId ?? task.id);

/** Minutes after midnight of a clock time, `HH:mm`. */
export const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** The part of a day a track covers, in minutes after midnight. */
export interface DayRange {
  from: number;
  to: number;
}

/**
 * Whole hours around the working hours of that date, and around everything marked outside them.
 * Without working hours the day is an ordinary one.
 */
export function dayRange(
  date: string,
  hours: { days: readonly { day: string; start: string; end: string }[] } | null,
  marked: readonly number[],
): DayRange {
  const weekday = weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()];
  const working = hours?.days.find((each) => each.day === weekday);
  const start = Math.min(working ? minutesOf(working.start) : 9 * 60, ...marked);
  const end = Math.max(working ? minutesOf(working.end) : 17 * 60, ...marked);
  const from = Math.floor(start / 60);
  const to = Math.min(24, Math.max(Math.ceil(end / 60), from + 4));
  return { from: from * 60, to: to * 60 };
}

/** How far along the track a time is, in percent. */
export const dayPosition = ({ from, to }: DayRange, minute: number): number =>
  Math.min(100, Math.max(0, ((minute - from) / (to - from)) * 100));

/** The times written under the track, as `HH:mm`, fewer of them the longer the day is. */
export function dayTicks({ from, to }: DayRange): { minute: number; time: string }[] {
  const step = to - from > 14 * 60 ? 180 : to - from > 9 * 60 ? 120 : 60;
  const ticks = [];
  for (let minute = from; minute <= to; minute += step) {
    ticks.push({ minute, time: `${String((minute / 60) % 24).padStart(2, '0')}:00` });
  }
  return ticks;
}
