import { inject, Injectable } from '@angular/core';
import { components } from '@omnethry/contracts';
import { ApiError, describe, describeFields, Message } from './api';
import { Dates } from './dates';
import { PlanningChanges } from './planning-changes';
import { Session } from './session';
import { Undo } from './undo';

type Receipt = components['schemas']['CommandReceipt'];

/** What triage needs to know about a record: which revision the owner was looking at. */
export interface Target {
  id: string;
  revision: number;
}

export interface BulkTarget extends Target {
  until?: string | null;
}

/**
 * The changes an owner makes to what is in front of them. Each reports what it did and how to put
 * it back. A change made elsewhere in the meantime is never overwritten.
 */
@Injectable({ providedIn: 'root' })
export class Triage {
  private readonly session = inject(Session);
  private readonly undo = inject(Undo);
  private readonly dates = inject(Dates);
  private readonly planning = inject(PlanningChanges);

  file(target: Target): Promise<boolean> {
    return this.run(target, 'inbox.file', {}, { key: 'done.filed' }, ['inbox.reopen', {}]);
  }

  reopen(target: Target): Promise<boolean> {
    return this.run(target, 'inbox.reopen', {}, { key: 'done.reopened' }, ['inbox.file', {}]);
  }

  defer(target: Target, until: string | null, before: string | null): Promise<boolean> {
    return this.run(
      target,
      'inbox.defer',
      { until },
      until ? { key: 'done.deferred', values: { date: this.dates.day(until) } } : { key: 'done.undeferred' },
      ['inbox.defer', { until: before }],
    );
  }

  convert(target: Target, to: string, from: string): Promise<boolean> {
    return this.run(target, 'record.convert', { to }, { key: 'done.converted' }, ['record.convert', { to: from }]);
  }

  rename(target: Target, title: string): Promise<boolean> {
    return this.run(target, 'record.rename', { title }, { key: 'record.renamed' });
  }

  archive(target: Target): Promise<boolean> {
    return this.run(target, 'record.archive', {}, { key: 'done.archived' }, ['record.unarchive', {}]);
  }

  unarchive(target: Target): Promise<boolean> {
    return this.run(target, 'record.unarchive', {}, { key: 'done.unarchived' }, ['record.archive', {}]);
  }

  trash(target: Target): Promise<boolean> {
    return this.run(target, 'record.trash', {}, { key: 'done.trashed' }, ['record.restore', {}]);
  }

  restore(target: Target): Promise<boolean> {
    return this.run(target, 'record.restore', {}, { key: 'done.restored' }, ['record.trash', {}]);
  }

  /** One command for many records. Undo covers those it changed. */
  async bulk(action: 'archive' | 'defer' | 'tag' | 'untag', targets: BulkTarget[], tag?: string): Promise<boolean> {
    const inverse = { archive: 'unarchive', defer: 'defer', tag: 'untag', untag: 'tag' } as const;
    try {
      const receipt = await this.session.command('record.bulk', {
        action,
        tag,
        items: targets.map(({ id, revision, until }) => ({ id, revision, until })),
      });
      const items = receipt.items ?? [];
      const changed = items.filter((item) => item.outcome === 'changed');
      const skipped = items.filter((item) => item.outcome === 'conflict' || item.outcome === 'missing').length;
      // A project with open tasks is not archived here: it asks what becomes of them.
      const refused = items.filter((item) => item.outcome === 'refused').length;
      const back = changed.map((item) => ({
        id: item.id,
        revision: item.revision!,
        until: action === 'defer' ? (item.previousUntil ?? null) : undefined,
      }));
      this.undo.show(
        refused
          ? { key: 'bulk.resultRefused', values: { changed: changed.length, refused: refused + skipped } }
          : { key: skipped ? 'bulk.resultSkipped' : 'bulk.result', values: { changed: changed.length, skipped } },
        changed.length === 0
          ? undefined
          : async () => {
              await this.attempt(() =>
                this.session.command('record.bulk', { action: inverse[action], tag, items: back }),
              );
            },
      );
      return true;
    } catch (error) {
      this.failed(error);
      return false;
    }
  }

  private async run(
    target: Target,
    type: string,
    payload: object,
    done: Message,
    inverse?: [string, object],
  ): Promise<boolean> {
    try {
      const receipt = await this.session.command(type, payload, {
        subjectId: target.id,
        expectedRevision: target.revision,
      });
      this.undo.show(
        done,
        inverse &&
          (async () => {
            await this.attempt(() =>
              this.session.command(inverse[0], inverse[1], {
                subjectId: target.id,
                expectedRevision: receipt.revision ?? target.revision,
              }),
            );
          }),
      );
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'project.has_open_tasks') {
        const how = type === 'record.trash' ? 'trash' : 'archive';
        return this.planning.putAway(target.id, target.revision, how);
      }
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

  private failed(error: unknown): void {
    const field = Object.values(describeFields(error))[0];
    if (field) return this.undo.show({ key: field });
    if (error instanceof ApiError && error.code === 'auth.cancelled') return;
    this.undo.show(describe(error));
  }
}
