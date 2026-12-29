import { estimateMessage, type ProjectState, type ProjectSummary, type TaskState } from '@omnethry/contracts/planning';
import type { MessageKey } from '@omnethry/design';
import { t } from '../i18n';
import { addDays, clockText, day, shortDay } from './dates';

export const statusKey = (status: TaskState): MessageKey => `task.status.${status}`;

export const projectStatusKey = (status: ProjectState): MessageKey => `project.status.${status}`;

/** A task's or a project's state: a project has states of its own, and where the names meet they read the same. */
export const statusLabelKey = (status: string): MessageKey =>
  status === 'active' || status === 'onHold' || status === 'completed'
    ? projectStatusKey(status)
    : statusKey(status as TaskState);

export const priorityKey = (priority: number | string | null | undefined): MessageKey =>
  priority ? (`priority.p${priority}` as MessageKey) : 'priority.none';

export function estimateText(minutes: number): string {
  const { key, values } = estimateMessage(minutes);
  return t(key, values);
}

export const projectName = (project: ProjectSummary): string =>
  project.status === 'active'
    ? project.title
    : t('project.current', { title: project.title, status: t(projectStatusKey(project.status)) });

/** A task's details, as far as there are any. */
export interface Facts {
  status?: string | null;
  priority?: number | string | null;
  estimateMinutes?: number | string | null;
  due?: string | null;
  dueTime?: { time: string; zone: string } | null;
  planned?: string | null;
  projectTitle?: string | null;
  checklistDone?: number | string | null;
  checklistTotal?: number | string | null;
  /** Why it is waiting. */
  note?: string | null;
}

/** When it is due, in few words. */
export function dueShort(due: string, today: string, time?: string, region?: string): string {
  const named = (
    [
      [today, 'date.due.today'],
      [addDays(today, 1), 'date.due.tomorrow'],
      [addDays(today, -1), 'date.due.yesterday'],
    ] as const
  ).find(([date]) => date === due)?.[1];
  const words = named ? t(named) : t('task.dueOn', { date: shortDay(due, today, region) });
  return time ? `${words} ${clockText(time, region)}` : words;
}

/** The time as its own zone has it, naming the zone where that is not the owner's. */
function dueText(due: string, time: Facts['dueTime'], region?: string, zone?: string): string {
  if (!time) return t('task.dueOn', { date: day(due, region) });
  const values = { date: day(due, region), time: clockText(time.time, region), zone: time.zone };
  return t(time.zone === zone ? 'task.dueAt' : 'task.dueAtZone', values);
}

/** Those details on one line. */
export const factsLine = (facts: Facts, region?: string, zone?: string, today?: string): string =>
  [
    facts.status ? t(statusLabelKey(facts.status)) : null,
    facts.priority ? t(priorityKey(facts.priority)) : null,
    facts.estimateMinutes ? estimateText(Number(facts.estimateMinutes)) : null,
    facts.planned ? t('task.plannedOn', { date: day(facts.planned, region) }) : null,
    !facts.due
      ? null
      : // A time in another zone has to name it, which the short form does not.
        today && (!facts.dueTime || facts.dueTime.zone === zone)
        ? dueShort(facts.due, today, facts.dueTime?.time, region)
        : dueText(facts.due, facts.dueTime, region, zone),
    facts.checklistTotal
      ? t('task.checklistCount', { done: Number(facts.checklistDone ?? 0), total: Number(facts.checklistTotal) })
      : null,
    facts.projectTitle,
    facts.note ? t('task.waitingReason', { reason: facts.note }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
