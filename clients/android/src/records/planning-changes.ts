import {
  bulkOutcome,
  decideProject,
  statusSteps,
  takeSteps,
  type BulkPlanningAction,
  type BulkRecord,
  type BulkValues,
  type Ending,
  type ProjectState,
  type TaskState,
} from '@omnethry/contracts/planning';
import { useDevice } from '../device/context';
import { t } from '../i18n';
import { usePlanningPrompts } from './planning-prompts';
import { statusKey } from './planning-text';
import { useTriage, type Say } from './triage';

export interface TaskTarget {
  id: string;
  revision: number;
  status: TaskState;
  waitingReason?: string | null;
}

/** The planning fields a task carries. An update replaces all of them. */
export interface TaskFields {
  priority?: number | null;
  estimateMinutes?: number | null;
  due?: string | null;
  planned?: string | null;
}

export interface ProjectFields {
  outcome: string;
  targetDate: string | null;
}

type ItemCommand = 'task.add_item' | 'task.change_item' | 'task.remove_item' | 'task.move_item';

/**
 * The changes an owner makes to tasks and projects. Each goes straight to the computer, says what it
 * did and, where the computer can put it back exactly, offers to.
 */
export function usePlanningChanges() {
  const { link } = useDevice();
  const { perform, busy } = useTriage();
  const ask = usePlanningPrompts();

  const send = (type: string, payload: object, id: string, revision: number) =>
    link!.command(type, payload, { subjectId: id, expectedRevision: revision });

  const undoing = (say: Say, text: string, work: () => Promise<unknown>) =>
    say({
      text,
      undo: async () => {
        await perform(async (after) => {
          await work();
          after({ text: t('done.undone') });
        });
      },
    });

  const run = (
    type: string,
    payload: object,
    id: string,
    revision: number,
    done: 'done.planning' | 'done.project',
    inverse: [string, object],
  ) =>
    perform(async (say) => {
      const receipt = await send(type, payload, id, revision);
      const after = Number(receipt.revision ?? revision);
      if (after !== revision) undoing(say, t(done), () => send(inverse[0], inverse[1], id, after));
    });

  return {
    busy,

    /** Moves a task to another state, asking for a reason or a confirmation where one is needed. */
    status: (task: TaskTarget, to: TaskState) =>
      perform(async (say) => {
        let reason: string | null = null;
        if (to === 'waiting') {
          reason = await ask.reason(task.waitingReason ?? '');
          if (reason === null) return false;
        }

        const revision = await takeSteps(
          statusSteps(task.status, to, reason ?? undefined),
          task.revision,
          (step, current) => send(step.type, step.payload, task.id, current),
          ask,
        );
        if (revision === null) return false;
        if (revision === task.revision) return true;
        const previous = { id: task.id, revision, status: task.status, waitingReason: task.waitingReason };
        undoing(say, t('done.status', { status: t(statusKey(to)) }), () =>
          link!.command('task.bulk', { action: 'status', undo: true, items: [previous] }),
        );
        return true;
      }),

    update: (id: string, revision: number, fields: TaskFields, before: TaskFields) =>
      run('task.update', fields, id, revision, 'done.planning', ['task.update', before]),

    assign: (id: string, revision: number, projectId: string | null, before: string | null) =>
      run('project.assign', { projectId }, id, revision, 'done.project', ['project.assign', { projectId: before }]),

    /** A checklist change. The list itself shows what happened, so nothing more is said. */
    item: (type: ItemCommand, payload: object, id: string, revision: number) =>
      perform(async () => {
        await send(type, payload, id, revision);
      }),

    /** Puts a member of a project before another, or at the end. */
    order: (projectId: string, revision: number, itemId: string, beforeId: string | null) =>
      perform(async () => {
        await send('project.move_item', { itemId, beforeId }, projectId, revision);
      }),

    updateProject: (id: string, revision: number, fields: ProjectFields, before: ProjectFields) =>
      run('project.update', fields, id, revision, 'done.planning', ['project.update', before]),

    projectStatus: (id: string, revision: number, to: ProjectState, from: ProjectState) =>
      perform(async (say) => {
        const ending: Ending = to === 'completed' ? 'complete' : 'cancel';
        const done = await decideProject(
          id,
          ending,
          { status: to },
          (body) => send('project.set_status', body, id, revision),
          ask,
        );
        if (!done) return false;
        // What happened to its tasks cannot be taken back with one command, so then nothing is offered.
        if ('openTasks' in done.payload) say({ text: t('done.planning') });
        else {
          const after = Number(done.receipt.revision ?? revision);
          undoing(say, t('done.planning'), () => send('project.set_status', { status: from }, id, after));
        }
        return true;
      }),

    /** One command for many records. Undo puts back what each had before. */
    bulk: (action: BulkPlanningAction, records: BulkRecord[], values: BulkValues) =>
      perform(async (say) => {
        let payload: Record<string, unknown> = {
          action,
          ...values,
          items: records.map(({ id, revision }) => ({ id, revision })),
        };
        if (action === 'status' && values.status === 'waiting') {
          const reason = await ask.reason();
          if (reason === null) return false;
          payload = { ...payload, waitingReason: reason };
        }

        let receipt;
        try {
          receipt = await link!.command('task.bulk', payload);
        } catch (error) {
          if ((error as { code?: string }).code !== 'task.items_unfinished') throw error;
          if (!(await ask.confirmUnfinished())) return false;
          receipt = await link!.command('task.bulk', { ...payload, confirmUnfinished: true });
        }

        const { changed, refused, skipped, back } = bulkOutcome(records, receipt.items ?? []);
        const text = refused
          ? t('phone.bulk.resultRefused', { changed, refused: refused + skipped })
          : skipped
            ? t('phone.bulk.resultSkipped', { changed, skipped })
            : t('phone.bulk.result', { changed });
        if (changed) undoing(say, text, () => link!.command('task.bulk', { action, undo: true, items: back }));
        else say({ text });
        return true;
      }),
  };
}
