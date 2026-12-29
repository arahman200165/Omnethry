import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { RecordPlanning } from '@omnethry/contracts/planning';
import { addDays } from '@omnethry/contracts/time';
import { MenuAction, menuActions, taskFields, TodayTask } from '@omnethry/contracts/today';
import { MessageKey } from '@omnethry/design';
import { ApiError, describe, Message } from '../core/api';
import { Dates } from '../core/dates';
import { TranslatePipe } from '../core/i18n';
import { choosable, Planning, projectName } from '../core/planning';
import { PlanningChanges, TaskFields } from '../core/planning-changes';
import { Purging } from '../core/purge';
import { copyRecordLink } from '../core/record-link';
import { MenuState, RecordMenu } from '../core/record-menu';
import { RecordDetail, Records } from '../core/records';
import { Selection } from '../core/selection';
import { Session } from '../core/session';
import { Today } from '../core/today';
import { Triage } from '../core/triage';
import { Undo } from '../core/undo';
import { Due, DueFields } from './due-fields';
import { FormMessage } from './form-message';
import { Modal } from './modal';
import { ReminderForm } from './reminder-form';

interface Subject {
  record: RecordDetail;
  planning: RecordPlanning;
}

const labels: Record<MenuAction, MessageKey> = {
  open: 'menu.openRecord',
  complete: 'task.complete',
  reopen: 'task.reopen',
  start: 'task.start',
  pin: 'menu.pin',
  unpin: 'menu.unpin',
  planToday: 'menu.planToday',
  planTomorrow: 'menu.planTomorrow',
  unplan: 'menu.unplan',
  due: 'menu.due',
  remind: 'menu.remind',
  project: 'menu.project',
  file: 'triage.file',
  toTask: 'triage.toTask',
  toNote: 'triage.toNote',
  sensitivity: 'menu.sensitivity',
  copyLink: 'action.copyLink',
  archive: 'triage.archive',
  unarchive: 'triage.unarchive',
  trash: 'triage.trash',
  restore: 'triage.restore',
  purge: 'purge.action',
};

/** Everything that can be done with one record, the same wherever it is opened from. */
@Component({
  selector: 'app-record-menu',
  imports: [DueFields, FormMessage, Modal, ReminderForm, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (menu.state(); as state) {
      <app-modal [heading]="subject()?.record?.title ?? ('menu.more' | t)" (dismissed)="menu.close()">
        <app-form-message [message]="failure()" />
        @if (subject(); as subject) {
          @switch (state.step) {
            @case ('menu') {
              <ul>
                @for (action of actions(); track action; let first = $first) {
                  <li>
                    <button
                      type="button"
                      class="button quiet"
                      [attr.data-autofocus]="first ? '' : null"
                      [disabled]="busy()"
                      (click)="run(action)"
                    >
                      {{ label(action) | t }}
                    </button>
                  </li>
                }
              </ul>
            }
            @case ('due') {
              <div class="form">
                <app-due-fields
                  [value]="due()"
                  [repeats]="subject.planning.dueTime?.repeats ?? false"
                  [disabled]="busy()"
                  (changed)="setDue($event)"
                />
              </div>
            }
            @case ('remind') {
              <app-reminder-form [dated]="!!subject.planning.due" [busy]="busy()" (added)="remind($event)" />
            }
            @case ('project') {
              <form class="form" novalidate (submit)="assign($event)">
                <div class="field">
                  <label for="menu-project">{{ 'project.field' | t }}</label>
                  <div class="control">
                    <select id="menu-project" name="project" data-autofocus>
                      <option value="">{{ 'project.none' | t }}</option>
                      @for (option of projects(); track option.id) {
                        <option [value]="option.id" [selected]="subject.planning.project?.id === option.id">
                          {{ name(option) }}
                        </option>
                      }
                    </select>
                  </div>
                </div>
                <div class="actions">
                  <button type="submit" class="button primary" [disabled]="busy()">{{ 'planning.save' | t }}</button>
                </div>
              </form>
            }
            @case ('sensitivity') {
              <form class="form" novalidate (submit)="setSensitivity($event)">
                <fieldset>
                  <legend>{{ 'sensitivity.field' | t }}</legend>
                  @for (level of levels; track level.value; let first = $first) {
                    <label class="check">
                      <input
                        type="radio"
                        name="sensitivity"
                        [value]="level.value"
                        [attr.data-autofocus]="first ? '' : null"
                        [checked]="subject.record.ownSensitivity === level.value"
                      />
                      <span>
                        {{ level.label | t }}
                        <span class="hint">{{ level.help | t }}</span>
                      </span>
                    </label>
                  }
                </fieldset>
                @if (inherited()) {
                  <p class="hint">{{ 'sensitivity.inherited' | t }}</p>
                }
                <div class="actions">
                  <button type="submit" class="button primary" [disabled]="busy()">{{ 'planning.save' | t }}</button>
                </div>
              </form>
            }
            @case ('swap') {
              <p>{{ 'today.swap' | t }}</p>
              <ul>
                @for (other of pinned(); track other.id) {
                  <li>
                    <button type="button" class="button" [disabled]="busy()" (click)="swap(other.id)">
                      {{ 'today.replace' | t: { title: other.title } }}
                    </button>
                  </li>
                }
              </ul>
            }
          }
        } @else if (!failure()) {
          <p role="status">{{ 'common.loading' | t }}</p>
        }
        <div class="actions">
          <button type="button" class="button" (click)="menu.close()">{{ 'capture.close' | t }}</button>
        </div>
      </app-modal>
    }
  `,
  styles: `
    ul {
      display: grid;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li + li {
      border-block-start: 1px solid var(--color-border);
    }

    li .button {
      justify-content: flex-start;
      inline-size: 100%;
      border-radius: var(--radius-control);
      text-align: start;
    }

    p {
      margin: 0;
    }

    fieldset {
      display: grid;
      gap: var(--space-s);
      margin: 0;
      padding: 0;
      border: 0;
    }

    fieldset .hint {
      display: block;
    }
  `,
})
export class RecordMenuDialog {
  protected readonly menu = inject(RecordMenu);
  private readonly records = inject(Records);
  private readonly reads = inject(Planning);
  private readonly today = inject(Today);
  private readonly changes = inject(PlanningChanges);
  private readonly triage = inject(Triage);
  private readonly selection = inject(Selection);
  private readonly router = inject(Router);
  private readonly undo = inject(Undo);
  private readonly dates = inject(Dates);
  private readonly session = inject(Session);
  private readonly purging = inject(Purging);

  protected readonly name = projectName;
  protected readonly levels = [
    { value: 'ordinary', label: 'sensitivity.ordinary', help: 'sensitivity.ordinaryHelp' },
    { value: 'private', label: 'sensitivity.private', help: 'sensitivity.privateHelp' },
    { value: 'restricted', label: 'sensitivity.restricted', help: 'sensitivity.restrictedHelp' },
  ] as const;
  protected readonly subject = signal<Subject | undefined>(undefined);
  protected readonly failure = signal<Message | null>(null);
  protected readonly busy = signal(false);
  protected readonly projects = signal<ReturnType<typeof choosable>>([]);
  protected readonly pinned = signal<TodayTask[]>([]);

  protected readonly actions = computed<MenuAction[]>(() => {
    const subject = this.subject();
    if (!subject) return [];
    const { record, planning } = subject;
    const today = this.dates.today();
    return menuActions({
      kind: record.kind,
      trashed: !!record.trashedAt,
      archived: !!record.archivedAt,
      restricted: record.sensitivity === 'restricted',
      inInbox: record.inbox?.state === 'open' || record.inbox?.state === 'deferred',
      captured: !!record.capture,
      status: planning.task?.status,
      pinnedToday: planning.pinnedOn.includes(today),
      planned: planning.task?.planned,
      today,
      tomorrow: addDays(today, 1),
    });
  });

  /** Held at restricted by something else, whatever is chosen here. */
  protected readonly inherited = computed(() => {
    const record = this.subject()?.record;
    return record?.sensitivity === 'restricted' && record.ownSensitivity !== 'restricted';
  });

  protected readonly due = computed<Due>(() => {
    const subject = this.subject();
    const fields = subject ? taskFields(subject.planning) : null;
    return {
      due: fields?.due ?? null,
      dueTime: fields?.dueTime ?? null,
      dueZone: fields?.dueZone ?? null,
      dueLater: fields?.dueLater ?? false,
    };
  });

  constructor() {
    effect(() => {
      const state = this.menu.state();
      untracked(() => void this.load(state));
    });
  }

  protected label(action: MenuAction): MessageKey {
    return labels[action];
  }

  protected run(action: MenuAction): void {
    const subject = this.subject();
    if (!subject) return;
    const { record, planning } = subject;
    const id = record.id;
    const target = { id, revision: Number(record.revision) };
    const task = {
      ...target,
      status: planning.task?.status ?? 'open',
      waitingReason: planning.task?.waitingReason,
    };
    const today = this.dates.today();
    switch (action) {
      case 'open':
        this.menu.close();
        if (record.kind === 'note') void this.router.navigate(['/notes', id]);
        else void this.selection.select(id);
        break;
      case 'complete':
        void this.finish(() => this.changes.status(task, 'done'));
        break;
      case 'reopen':
        void this.finish(() => this.changes.status(task, 'open'));
        break;
      case 'start':
        void this.finish(() => this.changes.status(task, 'doing'));
        break;
      case 'pin':
        void this.pin(today);
        break;
      case 'unpin':
        void this.finish(() => this.today.unpin(id, today));
        break;
      case 'planToday':
      case 'planTomorrow':
      case 'unplan': {
        const planned = action === 'unplan' ? null : action === 'planToday' ? today : addDays(today, 1);
        void this.finish(() => this.update({ planned }));
        break;
      }
      case 'due':
      case 'remind':
      case 'project':
      case 'sensitivity':
        this.menu.open(id, undefined, action);
        break;
      case 'file':
        void this.finish(() => this.triage.file(target));
        break;
      case 'toTask':
        void this.finish(() => this.triage.convert(target, 'task', record.kind));
        break;
      case 'toNote':
        void this.finish(() => this.triage.convert(target, 'note', record.kind));
        break;
      case 'copyLink':
        this.menu.close();
        void copyRecordLink(id, this.undo);
        break;
      case 'archive':
        void this.finish(() => this.triage.archive(target));
        break;
      case 'unarchive':
        void this.finish(() => this.triage.unarchive(target));
        break;
      case 'trash':
        void this.finish(() => this.triage.trash(target));
        break;
      case 'restore':
        void this.finish(() => this.triage.restore(target));
        break;
      case 'purge':
        this.menu.close();
        this.purging.ask([id]);
        break;
    }
  }

  protected setSensitivity(event: Event): void {
    event.preventDefault();
    const chosen = new FormData(event.target as HTMLFormElement).get('sensitivity') as string | null;
    const record = this.subject()?.record;
    if (!record || !chosen) return;
    void this.act(async () => {
      try {
        await this.session.command(
          'record.set_sensitivity',
          { sensitivity: chosen },
          { subjectId: record.id, expectedRevision: Number(record.revision) },
        );
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'auth.cancelled')) this.failure.set(describe(error));
        return;
      }

      // Restricting what is not being shown takes it off the screen, so say where it went.
      const hidden = chosen === 'restricted' && !this.session.report()?.protectedUntil;
      this.undo.show({ key: hidden ? 'sensitivity.restrictedDone' : 'sensitivity.done' });
      this.menu.close();
      if (hidden && this.selection.id() === record.id) void this.selection.select(null, true);
    });
  }

  protected setDue(due: Due): void {
    void this.act(async () => {
      await this.update(due);
      await this.load(this.menu.state());
    });
  }

  protected remind(when: Parameters<Today['addReminder']>[3]): void {
    const record = this.subject()?.record;
    if (!record) return;
    void this.act(async () => {
      const done = await this.today.addReminder(record.id, Number(record.revision), crypto.randomUUID(), when);
      if (!done) return;
      this.undo.show({ key: 'done.reminder' });
      this.menu.close();
    });
  }

  protected assign(event: Event): void {
    event.preventDefault();
    const chosen = (new FormData(event.target as HTMLFormElement).get('project') as string) || null;
    const subject = this.subject();
    if (!subject) return;
    const { record, planning } = subject;
    void this.finish(() =>
      this.changes.assign(record.id, Number(record.revision), chosen, planning.project?.id ?? null),
    );
  }

  protected swap(replaces: string): void {
    const state = this.menu.state();
    if (!state?.date) return;
    void this.finish(async () => (await this.today.pin(state.id, state.date!, replaces)) === 'done');
  }

  private update(patch: Partial<TaskFields>): Promise<boolean> {
    const { record, planning } = this.subject()!;
    const before = taskFields(planning);
    return this.changes.update(record.id, Number(record.revision), { ...before, ...patch }, before);
  }

  private pin(date: string): Promise<void> {
    const id = this.subject()!.record.id;
    return this.act(async () => {
      const outcome = await this.today.pin(id, date);
      if (outcome === 'full') this.menu.open(id, undefined, 'swap', date);
      else this.menu.close();
    });
  }

  private async finish(change: () => Promise<boolean>): Promise<void> {
    await this.act(async () => {
      await change();
      this.menu.close();
    });
  }

  private async act(change: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await change();
    } finally {
      this.busy.set(false);
    }
  }

  private async load(state: MenuState | null): Promise<void> {
    if (!state) {
      this.subject.set(undefined);
      this.failure.set(null);
      return;
    }

    if (this.subject()?.record.id !== state.id) this.subject.set(undefined);
    try {
      const [record, planning] = await Promise.all([this.records.get(state.id), this.reads.record(state.id)]);
      if (state.step === 'project') {
        this.projects.set(choosable(await this.reads.projects(), planning.project?.id));
      } else if (state.step === 'swap') {
        this.pinned.set((await this.today.day(state.date)).commitments);
      }

      if (this.menu.state()?.id !== state.id) return;
      this.subject.set({ record, planning });
      this.failure.set(null);
    } catch (error) {
      this.failure.set(describe(error));
    }
  }
}
