// Today, commitments and reminders, as the web and the phone both show and change them.
import type { components } from './schema';
import type { TaskState } from './planning.ts';

export type TodayView = components['schemas']['TodayView'];
export type TodayTask = components['schemas']['TodayTask'];
export type TodayCapacity = components['schemas']['TodayCapacity'];
export type TimelineItem = components['schemas']['TimelineItem'];
export type DueReminder = components['schemas']['DueReminder'];
export type ReminderInfo = components['schemas']['ReminderInfo'];
export type DueTimeInfo = components['schemas']['DueTimeInfo'];
export type WorkingHours = components['schemas']['WorkingHours'];
export type WorkingDay = components['schemas']['WorkingDay'];
export type RecordPlanning = components['schemas']['RecordPlanning'];

export const commitmentLimit = 3;

export type WeekDayName = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
export const workDays: WeekDayName[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

/** The planning fields a task carries. An update replaces all of them, so all are always sent. */
export interface TaskFields {
  priority: number | null;
  estimateMinutes: number | null;
  due: string | null;
  dueTime: string | null;
  dueZone: string | null;
  dueLater: boolean;
  planned: string | null;
}

/** What a record has now, ready to be changed in one part and sent back whole. */
export function taskFields(planning: RecordPlanning): TaskFields {
  const task = planning.task;
  const time = planning.dueTime;
  const number = (value: number | string | null | undefined) =>
    value === null || value === undefined ? null : Number(value);
  return {
    priority: number(task?.priority),
    estimateMinutes: number(task?.estimateMinutes),
    due: planning.due ?? null,
    dueTime: time?.time ?? null,
    dueZone: time?.zone ?? null,
    dueLater: time?.later ?? false,
    planned: task?.planned ?? null,
  };
}

/** How long before a due date, as offered. */
export const beforeChoices = [
  { key: 'reminder.before.due', days: 0, minutes: 0 },
  { key: 'reminder.before.quarter', days: 0, minutes: 15 },
  { key: 'reminder.before.hour', days: 0, minutes: 60 },
  { key: 'reminder.before.day', days: 1, minutes: 0 },
  { key: 'reminder.before.week', days: 7, minutes: 0 },
] as const;

export type SnoozeChoice = 'hour' | 'tomorrow' | 'at';

export type MenuAction =
  | 'open'
  | 'complete'
  | 'reopen'
  | 'start'
  | 'pin'
  | 'unpin'
  | 'planToday'
  | 'planTomorrow'
  | 'unplan'
  | 'due'
  | 'remind'
  | 'project'
  | 'file'
  | 'toTask'
  | 'toNote'
  | 'sensitivity'
  | 'copyLink'
  | 'archive'
  | 'unarchive'
  | 'trash'
  | 'restore'
  | 'purge';

export interface MenuSubject {
  kind: string;
  trashed: boolean;
  archived: boolean;
  restricted: boolean;
  /** It waits in the Inbox, deferred or not. */
  inInbox: boolean;
  /** It was captured, so it can be turned into something else. */
  captured: boolean;
  status?: TaskState | null;
  pinnedToday: boolean;
  planned?: string | null;
  today: string;
  tomorrow: string;
}

/** What can be done with a record, in the order every menu lists it. */
export function menuActions(subject: MenuSubject): MenuAction[] {
  if (subject.trashed) return ['open', 'restore', 'copyLink', 'purge'];

  const actions: MenuAction[] = ['open'];
  const task = subject.kind === 'task';
  const done = subject.status === 'done' || subject.status === 'cancelled';
  if (task && done) actions.push('reopen');
  if (task && !done) {
    actions.push('complete');
    if (subject.status !== 'doing') actions.push('start');
    if (subject.pinnedToday) actions.push('unpin');
    else if (!subject.archived && !subject.restricted) actions.push('pin');
    if (subject.planned !== subject.today) actions.push('planToday');
    if (subject.planned !== subject.tomorrow) actions.push('planTomorrow');
    if (subject.planned) actions.push('unplan');
  }

  if (task || subject.kind === 'capture') actions.push('due');
  if (!subject.restricted) actions.push('remind');
  if (subject.kind !== 'project') actions.push('project');
  if (subject.inInbox && !subject.archived) actions.push('file');
  if (subject.captured && subject.kind === 'capture') actions.push('toTask', 'toNote');
  actions.push('sensitivity', 'copyLink', subject.archived ? 'unarchive' : 'archive', 'trash');
  return actions;
}
