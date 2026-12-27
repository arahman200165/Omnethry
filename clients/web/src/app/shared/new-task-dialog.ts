import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { ProjectSummary } from '@omnethry/contracts/planning';
import { ApiError, describe, Message } from '../core/api';
import { translate, TranslatePipe } from '../core/i18n';
import { Lenses } from '../core/lens';
import { choosable, Planning, projectName } from '../core/planning';
import { Selection } from '../core/selection';
import { Session } from '../core/session';
import { Undo } from '../core/undo';
import { FormMessage } from './form-message';
import { Modal } from './modal';

/** A title, and for a task of its own, where it belongs and when it is due. */
@Component({
  selector: 'app-new-task-dialog',
  imports: [FormMessage, Modal, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-modal [heading]="heading()" (dismissed)="closed.emit()">
      <form class="form" novalidate (submit)="create($event, title.value)">
        <div class="field">
          <label for="new-task-title">{{ 'record.title' | t }}</label>
          <div class="control">
            <input
              #title
              id="new-task-title"
              data-autofocus
              dir="auto"
              maxlength="500"
              autocomplete="off"
              [attr.aria-invalid]="missing()"
              (input)="missing.set(false)"
            />
          </div>
          @if (missing()) {
            <p class="error" role="alert">{{ 'error.required' | t }}</p>
          }
        </div>
        @if (fromId()) {
          <p class="hint">{{ 'task.linkedHint' | t }}</p>
        } @else {
          <div class="field">
            <label for="new-task-project">{{ 'project.field' | t }}</label>
            <div class="control">
              <select #chosen id="new-task-project" (change)="project.set(chosen.value)">
                <option value="">{{ 'project.none' | t }}</option>
                @for (option of projects(); track option.id) {
                  <option [value]="option.id" [selected]="project() === option.id">{{ name(option) }}</option>
                }
              </select>
            </div>
          </div>
          <div class="field">
            <label for="new-task-due">{{ 'capture.due' | t }}</label>
            <div class="control"><input id="new-task-due" name="due" type="date" /></div>
          </div>
        }
        <app-form-message [message]="failure()" />
        <div class="actions">
          <button type="submit" class="button primary" [disabled]="busy()">{{ 'task.create' | t }}</button>
          <button type="button" class="button" (click)="closed.emit()">{{ 'common.cancel' | t }}</button>
        </div>
      </form>
    </app-modal>
  `,
})
export class NewTaskDialog {
  /** Makes a second action linked to this record, which gives it its project and tags. */
  readonly fromId = input<string>();
  readonly projectId = input<string | null>(null);
  readonly closed = output<void>();

  private readonly session = inject(Session);
  private readonly planning = inject(Planning);
  private readonly lenses = inject(Lenses);
  private readonly selection = inject(Selection);
  private readonly undo = inject(Undo);
  protected readonly name = projectName;
  protected readonly heading = computed(() => translate(this.fromId() ? 'task.linked' : 'task.new'));
  protected readonly project = linkedSignal(() => this.projectId() ?? '');
  protected readonly projects = signal<ProjectSummary[]>([]);
  protected readonly missing = signal(false);
  protected readonly busy = signal(false);
  protected readonly failure = signal<Message | null>(null);
  /** The same for every attempt, so that trying again cannot make a second task. */
  private readonly id = crypto.randomUUID();
  private readonly editorId = crypto.randomUUID();

  constructor() {
    void this.planning
      .projects()
      .then((projects) => this.projects.set(choosable(projects)))
      .catch(() => undefined);
  }

  protected async create(event: Event, title: string): Promise<void> {
    event.preventDefault();
    // Absent for a linked action, which is not asked for one.
    const due = new FormData(event.target as HTMLFormElement).get('due') as string | null;
    if (this.busy()) return;
    if (!title.trim()) return this.missing.set(true);
    this.busy.set(true);
    const fromId = this.fromId();
    try {
      await this.session.command(
        'task.create',
        {
          title: title.trim(),
          editorId: this.editorId,
          body: '',
          fromId,
          projectId: fromId ? undefined : this.project() || undefined,
          due: due || undefined,
          tags: fromId ? undefined : this.lenses.newTags(),
        },
        { subjectId: this.id },
      );
      this.undo.show({ key: 'done.created' });
      this.closed.emit();
      void this.selection.select(this.id);
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'auth.cancelled')) this.failure.set(describe(error));
    } finally {
      this.busy.set(false);
    }
  }
}
