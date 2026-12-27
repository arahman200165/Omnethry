import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { ProjectSummary } from '@omnethry/contracts/planning';
import { translate, TranslatePipe } from '../core/i18n';
import { choosable, Planning, projectName } from '../core/planning';
import { Ending, PlanningPrompts, Question } from '../core/planning-prompts';
import { Modal } from './modal';

/** The dialog behind {@link PlanningPrompts}. The shell holds one. */
@Component({
  selector: 'app-planning-prompts',
  imports: [Modal, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (prompts.question(); as question) {
      @switch (question.kind) {
        @case ('reason') {
          <app-modal [heading]="title(question)" (dismissed)="question.answer(null)">
            <form class="form" novalidate (submit)="reason($event, box.value, question)">
              <div class="field">
                <label for="waiting-reason">{{ 'task.waitingFor' | t }}</label>
                <div class="control">
                  <input
                    #box
                    id="waiting-reason"
                    data-autofocus
                    dir="auto"
                    maxlength="500"
                    autocomplete="off"
                    [value]="question.current"
                    [attr.aria-invalid]="missing()"
                    (input)="missing.set(false)"
                  />
                </div>
                @if (missing()) {
                  <p class="error" role="alert">{{ 'error.required' | t }}</p>
                }
              </div>
              <div class="actions">
                <button type="submit" class="button primary">{{ 'capture.save' | t }}</button>
                <button type="button" class="button" (click)="question.answer(null)">{{ 'common.cancel' | t }}</button>
              </div>
            </form>
          </app-modal>
        }
        @case ('unfinished') {
          <app-modal [heading]="title(question)" (dismissed)="question.answer(false)">
            <p>{{ 'task.unfinished.body' | t }}</p>
            <div class="actions">
              <button type="button" class="button primary" (click)="question.answer(true)">
                {{ 'task.unfinished.confirm' | t }}
              </button>
              <button type="button" class="button" data-autofocus (click)="question.answer(false)">
                {{ 'common.cancel' | t }}
              </button>
            </div>
          </app-modal>
        }
        @case ('openTasks') {
          <app-modal [heading]="title(question)" (dismissed)="question.answer(null)">
            <form class="form" novalidate (submit)="openTasks($event, question)">
              <p>{{ 'project.ending.body' | t }}</p>
              <fieldset>
                <legend class="visually-hidden">{{ 'project.ending.title' | t }}</legend>
                <label class="check">
                  <input
                    type="radio"
                    name="open"
                    data-autofocus
                    [checked]="choice() === 'detach'"
                    (change)="choice.set('detach')"
                  />
                  {{ 'project.ending.detach' | t }}
                </label>
                @if (others().length) {
                  <label class="check">
                    <input type="radio" name="open" [checked]="choice() === 'move'" (change)="choice.set('move')" />
                    {{ 'project.ending.move' | t }}
                  </label>
                }
                <label class="check">
                  <input type="radio" name="open" [checked]="choice() === 'close'" (change)="choice.set('close')" />
                  {{ closingLabel(question.ending) }}
                </label>
              </fieldset>
              @if (choice() === 'move') {
                <div class="field">
                  <label for="move-open-to">{{ 'project.ending.moveTo' | t }}</label>
                  <div class="control">
                    <select #to id="move-open-to" (change)="target.set(to.value)">
                      @for (project of others(); track project.id) {
                        <option [value]="project.id" [selected]="target() === project.id">{{ name(project) }}</option>
                      }
                    </select>
                  </div>
                </div>
              }
              <div class="actions">
                <button type="submit" class="button primary">{{ 'project.ending.confirm' | t }}</button>
                <button type="button" class="button" (click)="question.answer(null)">{{ 'common.cancel' | t }}</button>
              </div>
            </form>
          </app-modal>
        }
      }
    }
  `,
  styles: `
    p {
      margin: 0;
    }

    fieldset {
      margin: 0;
      padding: 0;
      border: 0;
    }
  `,
})
export class PlanningPromptsDialog {
  protected readonly prompts = inject(PlanningPrompts);
  private readonly planning = inject(Planning);
  protected readonly name = projectName;
  protected readonly missing = signal(false);
  protected readonly choice = signal<'detach' | 'move' | 'close'>('detach');
  protected readonly target = signal('');
  protected readonly others = signal<ProjectSummary[]>([]);

  constructor() {
    effect(() => {
      const question = this.prompts.question();
      untracked(() => {
        this.missing.set(false);
        this.choice.set('detach');
        this.others.set([]);
        if (question?.kind === 'openTasks') void this.read(question.projectId);
      });
    });
  }

  protected title(question: Question): string {
    if (question.kind === 'reason') return translate('task.wait');
    return translate(question.kind === 'unfinished' ? 'task.unfinished.title' : 'project.ending.title');
  }

  protected closingLabel(ending: Ending): string {
    return translate(`project.ending.${ending}`);
  }

  protected reason(event: Event, value: string, question: Question & { kind: 'reason' }): void {
    event.preventDefault();
    if (!value.trim()) return this.missing.set(true);
    question.answer(value.trim());
  }

  protected openTasks(event: Event, question: Question & { kind: 'openTasks' }): void {
    event.preventDefault();
    const openTasks = this.choice();
    question.answer(openTasks === 'move' ? { openTasks, moveTo: this.target() } : { openTasks });
  }

  private async read(projectId: string): Promise<void> {
    try {
      const others = choosable(await this.planning.projects()).filter((project) => project.id !== projectId);
      this.others.set(others);
      this.target.set(others[0]?.id ?? '');
    } catch {
      // Moving is then not offered; the other two still are.
    }
  }
}
