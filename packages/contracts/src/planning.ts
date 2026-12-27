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

/** Those that can still be given something, and the one a record is already in. */
export const choosable = (projects: ProjectSummary[], current?: string | null): ProjectSummary[] =>
  projects.filter((project) => project.id === current || (!project.archived && !ended(project.status)));

/** How a project is being left: what becomes of its open tasks depends on it. */
export type Ending = 'complete' | 'cancel' | 'archive' | 'trash';

export interface OpenTasksChoice {
  openTasks: 'detach' | 'move' | 'close';
  moveTo?: string;
}

/** What the owner is asked when the host will not go on without an answer. */
export interface PlanningQuestions {
  /** Whether to complete although checklist items are unchecked. */
  confirmUnfinished(): Promise<boolean>;
  /** What becomes of a project's open tasks. Null if the owner turned back. */
  openTasks(projectId: string, ending: Ending): Promise<OpenTasksChoice | null>;
}

// By its code, which is all an ApiError is matched on here.
const refusedFor = (error: unknown, code: string) => (error as { code?: string } | null)?.code === code;

interface Receipt {
  revision?: number | string | null;
}

/**
 * Takes a task through `steps`, asking once if completing it leaves items unchecked. Returns the
 * revision reached, or null if the owner turned back.
 */
export async function takeSteps(
  steps: Step[],
  revision: number,
  send: (step: Step, revision: number) => Promise<Receipt>,
  ask: PlanningQuestions,
): Promise<number | null> {
  let current = revision;
  for (const step of steps) {
    let receipt: Receipt;
    try {
      receipt = await send(step, current);
    } catch (error) {
      if (!refusedFor(error, 'task.items_unfinished')) throw error;
      if (!(await ask.confirmUnfinished())) return null;
      receipt = await send({ ...step, payload: { ...step.payload, confirmUnfinished: true } }, current);
    }
    current = Number(receipt.revision ?? current);
  }

  return current;
}

/**
 * Sends a change to a project, asking about its open tasks or their checklists if the host does.
 * Returns what was finally sent and received, or null if the owner turned back.
 */
export async function decideProject<R>(
  projectId: string,
  ending: Ending,
  payload: Record<string, unknown>,
  send: (payload: Record<string, unknown>) => Promise<R>,
  ask: PlanningQuestions,
): Promise<{ receipt: R; payload: Record<string, unknown> } | null> {
  let body = payload;
  for (;;) {
    try {
      return { receipt: await send(body), payload: body };
    } catch (error) {
      if (refusedFor(error, 'project.has_open_tasks') && !('openTasks' in body)) {
        const choice = await ask.openTasks(projectId, ending);
        if (!choice) return null;
        body = { ...body, ...choice };
      } else if (refusedFor(error, 'task.items_unfinished') && !body['confirmUnfinished']) {
        if (!(await ask.confirmUnfinished())) return null;
        body = { ...body, confirmUnfinished: true };
      } else {
        throw error;
      }
    }
  }
}

export type BulkPlanningAction = 'project' | 'status' | 'priority' | 'planned';

/** One record a bulk change covers, with what it has now so that the change can be undone. */
export interface BulkRecord {
  id: string;
  revision: number;
  status?: TaskState | null;
  waitingReason?: string | null;
  priority?: number | null;
  planned?: string | null;
}

export interface BulkValues {
  projectId?: string | null;
  status?: TaskState;
  priority?: number | null;
  planned?: string | null;
}

/** What a bulk change did, and the items that put back what it changed. */
export function bulkOutcome(records: BulkRecord[], items: components['schemas']['CommandItem'][]) {
  const changed = items.filter((item) => item.outcome === 'changed');
  const before = new Map(records.map((record) => [record.id, record]));
  return {
    changed: changed.length,
    refused: items.filter((item) => item.outcome === 'refused').length,
    /** Changed elsewhere, or gone. */
    skipped: items.filter((item) => item.outcome === 'conflict' || item.outcome === 'missing').length,
    back: changed.map((item) => {
      const had = before.get(item.id)!;
      return {
        id: item.id,
        revision: Number(item.revision),
        projectId: item.previousContainerId ?? null,
        status: had.status ?? undefined,
        waitingReason: had.waitingReason ?? undefined,
        priority: had.priority ?? null,
        planned: had.planned ?? null,
      };
    }),
  };
}
