import { inject, Injectable } from '@angular/core';
import { components } from '@omnethry/contracts';
import { ProjectState, statusSteps, TaskState } from '@omnethry/contracts/planning';
import { ApiError, describe, describeFields } from './api';
import { statusKey } from './planning';
import { Ending, PlanningPrompts } from './planning-prompts';
import { Session } from './session';
import { translate } from './i18n';
import { Undo } from './undo';

type Receipt = components['schemas']['CommandReceipt'];
type BulkItem = components['schemas']['CommandItem'];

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

export type BulkAction = 'project' | 'status' | 'priority' | 'planned';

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

/**
 * The changes an owner makes to tasks and projects. Each reports what it did and, where the host
 * can put it back exactly, offers to.
 */
@Injectable({ providedIn: 'root' })
export class PlanningChanges {
  private readonly session = inject(Session);
  private readonly undo = inject(Undo);
  private readonly prompts = inject(PlanningPrompts);

  /** Moves a task to another state, asking for a reason or a confirmation where one is needed. */
  async status(task: TaskTarget, to: TaskState): Promise<boolean> {
    let reason: string | null | undefined;
    if (to === 'waiting') {
      reason = await this.prompts.reason(task.waitingReason ?? '');
      if (reason === null) return false;
    }

    let revision = task.revision;
    try {
      for (const step of statusSteps(task.status, to, reason ?? undefined)) {
        let receipt: Receipt;
        try {
          receipt = await this.send(step.type, step.payload, task.id, revision);
        } catch (error) {
          if (!isCode(error, 'task.items_unfinished')) throw error;
          if (!(await this.prompts.confirmUnfinished())) return false;
          receipt = await this.send(step.type, { ...step.payload, confirmUnfinished: true }, task.id, revision);
        }
        revision = Number(receipt.revision ?? revision);
      }
    } catch (error) {
      this.failed(error);
      return false;
    }

    if (revision === task.revision) return true;
    const previous = { id: task.id, revision, status: task.status, waitingReason: task.waitingReason };
    this.undo.show({ key: 'done.status', values: { status: translate(statusKey(to)) } }, () =>
      this.attempt(() => this.session.command('task.bulk', { action: 'status', undo: true, items: [previous] })),
    );
    return true;
  }

  update(id: string, revision: number, fields: TaskFields, before: TaskFields): Promise<boolean> {
    return this.run('task.update', fields, id, revision, 'done.planning', ['task.update', before]);
  }

  assign(id: string, revision: number, projectId: string | null, before: string | null): Promise<boolean> {
    return this.run('project.assign', { projectId }, id, revision, 'done.project', [
      'project.assign',
      { projectId: before },
    ]);
  }

  /** A checklist change. The list itself shows what happened, so nothing more is said. */
  async item(
    type: 'task.add_item' | 'task.change_item' | 'task.remove_item' | 'task.move_item',
    payload: object,
    id: string,
    revision: number,
  ): Promise<boolean> {
    try {
      await this.send(type, payload, id, revision);
      return true;
    } catch (error) {
      this.failed(error);
      return false;
    }
  }

  /** Puts a member of a project before another, or at the end. */
  async order(projectId: string, revision: number, itemId: string, beforeId: string | null): Promise<boolean> {
    try {
      await this.send('project.move_item', { itemId, beforeId }, projectId, revision);
      return true;
    } catch (error) {
      this.failed(error);
      return false;
    }
  }

  updateProject(
    id: string,
    revision: number,
    fields: { outcome: string; targetDate: string | null },
    before: { outcome: string; targetDate: string | null },
  ): Promise<boolean> {
    return this.run('project.update', fields, id, revision, 'done.planning', ['project.update', before]);
  }

  async projectStatus(id: string, revision: number, to: ProjectState, from: ProjectState): Promise<boolean> {
    const payload: Record<string, unknown> = { status: to };
    const ending: Ending = to === 'completed' ? 'complete' : 'cancel';
    try {
      const done = await this.deciding(id, ending, payload, (body) =>
        this.send('project.set_status', body, id, revision),
      );
      if (!done) return false;
      // What happened to its tasks cannot be taken back with one command, so then nothing is offered.
      const plain = !('openTasks' in done.payload);
      this.undo.show(
        { key: 'done.planning' },
        plain
          ? () =>
              this.attempt(() =>
                this.send('project.set_status', { status: from }, id, Number(done.receipt.revision ?? revision)),
              )
          : undefined,
      );
      return true;
    } catch (error) {
      this.failed(error);
      return false;
    }
  }

  /** Archives or trashes a project that still has open tasks, once the owner says what becomes of them. */
  async putAway(id: string, revision: number, how: 'archive' | 'trash'): Promise<boolean> {
    const choice = await this.prompts.openTasks(id, how);
    if (!choice) return false;
    try {
      await this.deciding(id, how, { how, ...choice }, (body) => this.send('project.put_away', body, id, revision));
      this.undo.show({ key: how === 'archive' ? 'done.archived' : 'done.trashed' });
      return true;
    } catch (error) {
      this.failed(error);
      return false;
    }
  }

  /** One command for many records. Undo puts back what each had before. */
  async bulk(action: BulkAction, records: BulkRecord[], values: BulkValues): Promise<boolean> {
    const payload: Record<string, unknown> = {
      action,
      ...values,
      items: records.map(({ id, revision }) => ({ id, revision })),
    };
    if (action === 'status' && values.status === 'waiting') {
      const reason = await this.prompts.reason();
      if (reason === null) return false;
      payload['waitingReason'] = reason;
    }

    try {
      let receipt: Receipt;
      try {
        receipt = await this.session.command('task.bulk', payload);
      } catch (error) {
        if (!isCode(error, 'task.items_unfinished')) throw error;
        if (!(await this.prompts.confirmUnfinished())) return false;
        receipt = await this.session.command('task.bulk', { ...payload, confirmUnfinished: true });
      }

      this.report(action, records, receipt.items ?? []);
      return true;
    } catch (error) {
      this.failed(error);
      return false;
    }
  }

  failed(error: unknown): void {
    if (isCode(error, 'auth.cancelled')) return;
    const field = Object.values(describeFields(error))[0];
    this.undo.show(field ? { key: field } : describe(error));
  }

  private report(action: BulkAction, records: BulkRecord[], items: BulkItem[]): void {
    const changed = items.filter((item) => item.outcome === 'changed');
    const refused = items.filter((item) => item.outcome === 'refused').length;
    const skipped = items.filter((item) => item.outcome === 'conflict' || item.outcome === 'missing').length;
    const before = new Map(records.map((record) => [record.id, record]));
    const back = changed.map((item) => {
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
    });

    this.undo.show(
      refused
        ? { key: 'bulk.resultRefused', values: { changed: changed.length, refused: refused + skipped } }
        : { key: skipped ? 'bulk.resultSkipped' : 'bulk.result', values: { changed: changed.length, skipped } },
      changed.length
        ? () => this.attempt(() => this.session.command('task.bulk', { action, undo: true, items: back }))
        : undefined,
    );
  }

  /** Sends a project change, and asks about its open tasks or their checklists if the host does. */
  private async deciding(
    id: string,
    ending: Ending,
    payload: Record<string, unknown>,
    send: (payload: Record<string, unknown>) => Promise<Receipt>,
  ): Promise<{ receipt: Receipt; payload: Record<string, unknown> } | null> {
    let body = payload;
    for (;;) {
      try {
        return { receipt: await send(body), payload: body };
      } catch (error) {
        if (isCode(error, 'project.has_open_tasks') && !('openTasks' in body)) {
          const choice = await this.prompts.openTasks(id, ending);
          if (!choice) return null;
          body = { ...body, ...choice };
        } else if (isCode(error, 'task.items_unfinished') && !body['confirmUnfinished']) {
          if (!(await this.prompts.confirmUnfinished())) return null;
          body = { ...body, confirmUnfinished: true };
        } else {
          throw error;
        }
      }
    }
  }

  private send(type: string, payload: object, id: string, revision: number): Promise<Receipt> {
    return this.session.command(type, payload, { subjectId: id, expectedRevision: revision });
  }

  private async run(
    type: string,
    payload: object,
    id: string,
    revision: number,
    done: 'done.planning' | 'done.project',
    inverse: [string, object],
  ): Promise<boolean> {
    try {
      const receipt = await this.send(type, payload, id, revision);
      const after = Number(receipt.revision ?? revision);
      if (after !== revision) {
        this.undo.show({ key: done }, () => this.attempt(() => this.send(inverse[0], inverse[1], id, after)));
      }
      return true;
    } catch (error) {
      this.failed(error);
      return false;
    }
  }

  private async attempt(undo: () => Promise<Receipt>): Promise<void> {
    try {
      await undo();
      this.undo.show({ key: 'done.undone' });
    } catch (error) {
      this.failed(error);
    }
  }
}

function isCode(error: unknown, code: string): boolean {
  return error instanceof ApiError && error.code === code;
}
