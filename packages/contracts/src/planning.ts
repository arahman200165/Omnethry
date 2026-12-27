// Tasks and projects, as the web and the phone both show and change them.
import type { components } from './schema';
import type { FilterNode } from './search';

export type TaskState = components['schemas']['TaskState'];
export type ProjectState = components['schemas']['ProjectState'];
export type RecordPlanning = components['schemas']['RecordPlanning'];
export type TaskInfo = components['schemas']['TaskInfo'];
export type ChecklistItem = components['schemas']['ChecklistItemInfo'];
export type ProjectInfo = components['schemas']['ProjectInfo'];
export type ProjectRef = components['schemas']['ProjectRef'];
export type ProjectSummary = components['schemas']['ProjectSummary'];
export type ProjectMember = components['schemas']['ProjectMember'];

export const taskStates: TaskState[] = ['open', 'doing', 'waiting', 'done', 'cancelled'];
/** The columns of the board. A cancelled task leaves it. */
export const boardStates: TaskState[] = ['open', 'doing', 'waiting', 'done'];
export const projectStates: ProjectState[] = ['active', 'onHold', 'completed', 'cancelled'];
export const priorities = [1, 2, 3, 4] as const;
/** Minutes offered at a touch. Any number can be typed. */
export const estimatePresets = [15, 30, 60, 120, 240];
export const checklistLimit = 100;

export const finished = (status: TaskState): boolean => status === 'done' || status === 'cancelled';
/** A project that takes nothing new. */
export const ended = (status: ProjectState): boolean => status === 'completed' || status === 'cancelled';

export interface Step {
  type: 'task.set_status' | 'task.complete' | 'task.cancel' | 'task.reopen';
  payload: { status?: TaskState; waitingReason?: string; confirmUnfinished?: boolean };
}

/**
 * The commands that take a task from one state to another, in order. A finished task changes only
 * by being reopened first, which the host records as a correction.
 */
export function statusSteps(from: TaskState, to: TaskState, waitingReason?: string): Step[] {
  const steps: Step[] = [];
  let current = from;
  if (finished(from) && to !== from) {
    steps.push({ type: 'task.reopen', payload: {} });
    current = 'open';
  }

  // Waiting again with another reason is still a change.
  if (to === current && to !== 'waiting') return steps;
  if (to === 'done') steps.push({ type: 'task.complete', payload: {} });
  else if (to === 'cancelled') steps.push({ type: 'task.cancel', payload: {} });
  else {
    const payload = to === 'waiting' ? { status: to, waitingReason } : { status: to };
    steps.push({ type: 'task.set_status', payload });
  }

  return steps;
}

export interface TaskListChoice {
  /** Include tasks that are done or cancelled. */
  finished?: boolean;
  /** Include the tasks of projects that are on hold. */
  onHold?: boolean;
  /** One project's ID, `none` for tasks in no project, or nothing for all. */
  project?: string;
  /** Only tasks in this state. */
  status?: TaskState;
}

/** What the Tasks list and the board ask the search for. */
export function taskFilter(choice: TaskListChoice = {}): FilterNode {
  const statuses = choice.status
    ? [choice.status]
    : taskStates.filter((status) => choice.finished || !finished(status));
  const all: FilterNode[] = [
    { field: 'kind', values: ['task'] },
    { field: 'status', values: statuses },
  ];
  if (!choice.onHold) all.push({ field: 'onHold', values: ['no'] });
  if (choice.project) all.push({ field: 'project', values: [choice.project] });
  return { all };
}

/** Whole hours and the minutes left over, for showing an estimate. */
export const estimateParts = (minutes: number): { hours: number; minutes: number } => ({
  hours: Math.floor(minutes / 60),
  minutes: minutes % 60,
});

export function estimateMessage(minutes: number) {
  const parts = estimateParts(minutes);
  if (!parts.hours) return { key: 'estimate.minutes' as const, values: parts };
  return { key: parts.minutes ? ('estimate.both' as const) : ('estimate.hours' as const), values: parts };
}
