import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Capture } from '../core/capture';
import { TranslatePipe } from '../core/i18n';
import { Lenses } from '../core/lens';
import { PlanningChanges } from '../core/planning-changes';
import { Selection } from '../core/selection';
import { Session } from '../core/session';
import { Today } from '../core/today';
import { Undo } from '../core/undo';
import { Modal } from './modal';
import { NewTaskDialog } from './new-task-dialog';

/** One place to add anything: a capture, a task, a note or a reminder. */
@Component({
  selector: 'app-add-dialog',
  imports: [Modal, NewTaskDialog, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (step()) {
      @case ('choose') {
        <app-modal [heading]="'add.open' | t" (dismissed)="closed.emit()">
          <div class="choices">
            <button type="button" class="button choice" data-hue="cyan" data-autofocus (click)="captured()">
              {{ 'capture.open' | t }}
            </button>
            <button type="button" class="button choice" data-hue="teal" (click)="step.set('task')">
              {{ 'task.new' | t }}
            </button>
            <button type="button" class="button choice" data-hue="amber" (click)="note()">{{ 'note.new' | t }}</button>
            <button type="button" class="button choice" data-hue="violet" (click)="step.set('reminder')">
              {{ 'add.reminder' | t }}
            </button>
          </div>
          <div class="actions">
            <button type="button" class="button" (click)="closed.emit()">{{ 'common.cancel' | t }}</button>
          </div>
        </app-modal>
      }
      @case ('task') {
        <app-new-task-dialog (closed)="closed.emit()" />
      }
      @case ('reminder') {
        <app-modal [heading]="'add.reminder' | t" (dismissed)="closed.emit()">
          <form class="form" novalidate (submit)="remind($event)">
            <div class="field">
              <label for="add-reminder-title">{{ 'add.reminderTitle' | t }}</label>
              <div class="control">
                <input id="add-reminder-title" name="title" data-autofocus dir="auto" maxlength="500" />
              </div>
            </div>
            <div class="field">
              <label for="add-reminder-date">{{ 'reminder.date' | t }}</label>
              <div class="control"><input id="add-reminder-date" name="date" type="date" /></div>
            </div>
            <div class="field">
              <label for="add-reminder-time">{{ 'due.time' | t }}</label>
              <div class="control"><input id="add-reminder-time" name="time" type="time" /></div>
            </div>
            <p class="hint">{{ 'add.reminderHint' | t }}</p>
            @if (missing()) {
              <p class="error" role="alert">{{ 'add.reminderIncomplete' | t }}</p>
            }
            <div class="actions">
              <button type="submit" class="button primary" [disabled]="busy()">{{ 'reminder.add' | t }}</button>
              <button type="button" class="button" (click)="closed.emit()">{{ 'common.cancel' | t }}</button>
            </div>
          </form>
        </app-modal>
      }
    }
  `,
  styles: `
    .choices {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--space-s);
    }

    .choice {
      min-block-size: 5rem;
      border-radius: var(--radius-card);
      background: var(--fill);
      color: var(--color-ink);
      font-family: var(--family-heading);
      font-size: 1.125rem;
    }

    .choice:hover {
      background: var(--fill);
      filter: brightness(1.08);
    }

    p {
      margin: 0;
    }
  `,
})
export class AddDialog {
  readonly closed = output<void>();

  private readonly capture = inject(Capture);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly today = inject(Today);
  private readonly changes = inject(PlanningChanges);
  private readonly lenses = inject(Lenses);
  private readonly selection = inject(Selection);
  private readonly undo = inject(Undo);

  protected readonly step = signal<'choose' | 'task' | 'reminder'>('choose');
  protected readonly missing = signal(false);
  protected readonly busy = signal(false);
  /** The same for every attempt, so that trying again cannot make a second task. */
  private readonly id = crypto.randomUUID();
  private readonly reminderId = crypto.randomUUID();
  private readonly editorId = crypto.randomUUID();
  private made: number | null = null;

  protected captured(): void {
    this.closed.emit();
    this.capture.open.set(true);
  }

  protected note(): void {
    this.closed.emit();
    void this.router.navigate(['/notes/new']);
  }

  /** A reminder needs something to be about, so this makes the task it reminds of. */
  protected async remind(event: Event): Promise<void> {
    event.preventDefault();
    const form = new FormData(event.target as HTMLFormElement);
    const title = (form.get('title') as string).trim();
    const date = form.get('date') as string;
    const time = form.get('time') as string;
    if (this.busy()) return;
    if (!title || !date || !time) return this.missing.set(true);
    this.busy.set(true);
    try {
      if (this.made === null) {
        const receipt = await this.session.command(
          'task.create',
          { title, editorId: this.editorId, body: '', tags: this.lenses.newTags() },
          { subjectId: this.id },
        );
        this.made = Number(receipt.revision);
      }

      // Refused, say for a time that has passed: the task stays and the time can be corrected.
      if (!(await this.today.addReminder(this.id, this.made, this.reminderId, { at: { date, time } }))) return;
      this.undo.show({ key: 'done.reminder' });
      this.closed.emit();
      void this.selection.select(this.id);
    } catch (error) {
      this.changes.failed(error);
    } finally {
      this.busy.set(false);
    }
  }
}
