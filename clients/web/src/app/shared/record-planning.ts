import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ProjectSummary, RecordPlanning } from '@omnethry/contracts/planning';
import { taskFields } from '@omnethry/contracts/today';
import { describe, Message } from '../core/api';
import { Changes } from '../core/changes';
import { TranslatePipe } from '../core/i18n';
import { choosable, Planning, projectName } from '../core/planning';
import { PlanningChanges } from '../core/planning-changes';
import { Due, DueFields } from './due-fields';
import { FormMessage } from './form-message';
import { ProjectPanel } from './project-panel';
import { ReminderList } from './reminder-list';
import { TaskPanel } from './task-panel';

/**
 * Everything planning knows about one record: the task or project it is, the project it belongs
 * to, and the due date a capture was given.
 */
@Component({
  selector: 'app-record-planning',
  imports: [DueFields, FormMessage, ProjectPanel, ReminderList, TaskPanel, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (failure(); as failure) {
      <app-form-message [message]="failure" />
      <button type="button" class="button small" (click)="load()">{{ 'common.retry' | t }}</button>
    }
    @if (planning(); as planning) {
      @if (planning.task; as task) {
        <app-task-panel
          [recordId]="recordId()"
          [revision]="revision()"
          [task]="task"
          [planning]="planning"
          [readOnly]="readOnly()"
          (changed)="reload()"
        />
      }
      @if (planning.contents; as contents) {
        <app-project-panel
          [recordId]="recordId()"
          [revision]="revision()"
          [project]="contents"
          [link]="linkProject()"
          [readOnly]="readOnly()"
          (changed)="reload()"
        />
      }
      @if (kind() === 'capture') {
        <app-due-fields
          [value]="due()"
          [repeats]="planning.dueTime?.repeats ?? false"
          [disabled]="readOnly() || busy()"
          (changed)="setDue($event)"
        />
      }
      @if (kind() !== 'project') {
        <div class="field">
          <label for="record-project">{{ 'project.field' | t }}</label>
          <div class="control">
            <select
              #project
              id="record-project"
              [disabled]="readOnly() || busy()"
              (change)="assign(project.value || null)"
            >
              <option value="" [selected]="!planning.project">{{ 'project.none' | t }}</option>
              @for (option of projects(); track option.id) {
                <option [value]="option.id" [selected]="planning.project?.id === option.id">{{ name(option) }}</option>
              }
            </select>
          </div>
        </div>
      }
      @if (!restricted()) {
        <app-reminder-list
          [recordId]="recordId()"
          [revision]="revision()"
          [reminders]="planning.reminders"
          [dated]="!!planning.due && (kind() === 'task' || kind() === 'capture')"
          [readOnly]="readOnly()"
          (changed)="reload()"
        />
      }
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-m);
    }
  `,
})
export class RecordPlanningPanel {
  readonly recordId = input.required<string>();
  readonly revision = input.required<number>();
  readonly kind = input.required<string>();
  readonly readOnly = input(false);
  readonly restricted = input(false);
  readonly linkProject = input(true);
  /** The record itself should be read again: its revision or kind may have moved on. */
  readonly changed = output<void>();

  private readonly reads = inject(Planning);
  private readonly changes = inject(PlanningChanges);
  protected readonly name = projectName;
  protected readonly planning = signal<RecordPlanning | undefined>(undefined);
  protected readonly projects = signal<ProjectSummary[]>([]);
  protected readonly failure = signal<Message | null>(null);
  protected readonly busy = signal(false);
  private latest = 0;

  protected readonly due = computed<Due>(() => {
    const planning = this.planning();
    const fields = planning ? taskFields(planning) : null;
    return {
      due: fields?.due ?? null,
      dueTime: fields?.dueTime ?? null,
      dueZone: fields?.dueZone ?? null,
      dueLater: fields?.dueLater ?? false,
    };
  });

  constructor() {
    effect(() => {
      this.recordId();
      untracked(() => this.planning.set(undefined));
    });
    // A new revision means something was changed, here or elsewhere.
    effect(() => {
      this.recordId();
      this.revision();
      this.kind();
      untracked(() => void this.load());
    });
    // A project renamed or ended changes what can be chosen.
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic, id }) => {
        // A reminder dismissed or snoozed, or a pin, changes no revision.
        const planning = topic === 'planning' && (!id || id === this.recordId());
        if (planning || topic === 'resync' || (topic === 'record' && id !== this.recordId())) void this.load();
      });
  }

  protected async load(): Promise<void> {
    const attempt = ++this.latest;
    const id = this.recordId();
    try {
      const [planning, projects] = await Promise.all([this.reads.record(id), this.reads.projects()]);
      if (attempt !== this.latest) return;
      this.planning.set(planning);
      this.projects.set(choosable(projects, planning.project?.id));
      this.failure.set(null);
    } catch (error) {
      if (attempt === this.latest) this.failure.set(describe(error));
    }
  }

  protected reload(): void {
    this.changed.emit();
    void this.load();
  }

  protected assign(projectId: string | null): void {
    const before = this.planning()?.project?.id ?? null;
    void this.act(() => this.changes.assign(this.recordId(), this.revision(), projectId, before));
  }

  protected setDue(due: Due): void {
    const planning = this.planning();
    if (!planning) return;
    const before = taskFields(planning);
    void this.act(() => this.changes.update(this.recordId(), this.revision(), { ...before, ...due }, before));
  }

  private async act(change: () => Promise<boolean>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await change();
      this.reload();
    } finally {
      this.busy.set(false);
    }
  }
}
