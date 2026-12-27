import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { TaskState } from '@omnethry/contracts/planning';
import { Dates } from '../core/dates';
import { TranslatePipe } from '../core/i18n';
import { estimateText, priorityKey, statusKey } from '../core/planning';

export interface Facts {
  status?: string | null;
  priority?: number | null;
  estimateMinutes?: number | null;
  due?: string | null;
  planned?: string | null;
  projectTitle?: string | null;
  checklistDone?: number | null;
  checklistTotal?: number | null;
  /** Why it is waiting. */
  note?: string | null;
}

/** A task's details on one line, under its title. */
@Component({
  selector: 'app-task-facts',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let task = facts();
    @if (showStatus() && task.status) {
      <span class="badge">{{ statusName(task.status) | t }}</span>
    }
    @if (task.priority) {
      <span class="badge">{{ priority(task.priority) | t }}</span>
    }
    @if (task.estimateMinutes) {
      <span>{{ estimate(+task.estimateMinutes) }}</span>
    }
    @if (task.planned) {
      <span>{{ 'task.plannedOn' | t: { date: dates.day(task.planned) } }}</span>
    }
    @if (task.due) {
      <span>{{ 'task.dueOn' | t: { date: dates.day(task.due) } }}</span>
    }
    @if (task.checklistTotal) {
      <span>{{ 'task.checklistCount' | t: { done: +(task.checklistDone ?? 0), total: +task.checklistTotal } }}</span>
    }
    @if (task.projectTitle) {
      <span dir="auto">{{ task.projectTitle }}</span>
    }
    @if (task.note) {
      <span dir="auto">{{ 'task.waitingReason' | t: { reason: task.note } }}</span>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-s);
      color: var(--color-text-muted);
      font-size: var(--font-small);
    }
  `,
})
export class TaskFacts {
  readonly facts = input.required<Facts>();
  readonly showStatus = input(true);

  protected readonly dates = inject(Dates);
  protected readonly priority = priorityKey;
  protected readonly estimate = estimateText;

  protected statusName(status: string) {
    return statusKey(status as TaskState);
  }
}
