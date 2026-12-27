import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import {
  checklistLimit,
  ChecklistItem,
  estimatePresets,
  finished,
  priorities,
  TaskState,
  TaskInfo,
} from '@omnethry/contracts/planning';
import { RecordPlanning, taskFields } from '@omnethry/contracts/today';
import { Dates } from '../core/dates';
import { TranslatePipe } from '../core/i18n';
import { estimateText, statusKey } from '../core/planning';
import { PlanningChanges, TaskFields } from '../core/planning-changes';
import { Preferences } from '../core/preferences';
import { Undo } from '../core/undo';
import { Due, DueFields } from './due-fields';
import { NewTaskDialog } from './new-task-dialog';

/** A task's state, what it is planned by and its checklist. */
@Component({
  selector: 'app-task-panel',
  imports: [DueFields, NewTaskDialog, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-labelledby="task-heading">
      <h3 id="task-heading">{{ 'task.details' | t }}</h3>
      <p class="status">
        <span class="badge">{{ statusKey(task().status) | t }}</span>
        @if (task().waitingReason) {
          <span dir="auto">{{ 'task.waitingReason' | t: { reason: task().waitingReason! } }}</span>
        }
        @if (task().completedAt) {
          <span class="hint">{{ 'task.completedAt' | t: { when: format(task().completedAt!) } }}</span>
        }
      </p>
      @if (!readOnly()) {
        <div class="actions" role="group" [attr.aria-label]="'task.status' | t">
          @if (done()) {
            <button type="button" class="button" [disabled]="busy()" (click)="to('open')">
              {{ 'task.reopen' | t }}
            </button>
          } @else {
            <button type="button" class="button primary" [disabled]="busy()" (click)="to('done')">
              {{ 'task.complete' | t }}
            </button>
            @if (task().status !== 'doing') {
              <button type="button" class="button" [disabled]="busy()" (click)="to('doing')">
                {{ 'task.start' | t }}
              </button>
            }
            @if (task().status !== 'open') {
              <button type="button" class="button" [disabled]="busy()" (click)="to('open')">
                {{ 'task.stop' | t }}
              </button>
            }
            <button type="button" class="button" [disabled]="busy()" (click)="to('waiting')">
              {{ (task().status === 'waiting' ? 'task.waitingChange' : 'task.wait') | t }}
            </button>
            <button type="button" class="button" [disabled]="busy()" (click)="to('cancelled')">
              {{ 'task.cancel' | t }}
            </button>
          }
        </div>
      }

      <div class="fields">
        <div class="field">
          <label for="task-priority">{{ 'task.priority' | t }}</label>
          <div class="control">
            <select
              #priority
              id="task-priority"
              [disabled]="readOnly() || busy()"
              (change)="set({ priority: priority.value ? +priority.value : null })"
            >
              <option value="" [selected]="!task().priority">{{ 'priority.none' | t }}</option>
              @for (level of priorities; track level) {
                <option [value]="level" [selected]="task().priority === level">
                  {{ $any('priority.p' + level) | t }}
                </option>
              }
            </select>
          </div>
        </div>
        <app-due-fields
          [value]="due()"
          [repeats]="planning().dueTime?.repeats ?? false"
          [disabled]="readOnly() || busy()"
          (changed)="set($event)"
        />
        <div class="field">
          <label for="task-planned">{{ 'task.planned' | t }}</label>
          <div class="control">
            <input
              #planned
              id="task-planned"
              type="date"
              [disabled]="readOnly() || busy()"
              [value]="task().planned ?? ''"
              (change)="set({ planned: planned.value || null })"
            />
          </div>
        </div>
        <div class="field estimate">
          <label for="task-estimate">{{ 'task.estimate' | t }}</label>
          <div class="control">
            <input
              #estimate
              id="task-estimate"
              type="number"
              inputmode="numeric"
              min="1"
              max="100000"
              step="1"
              [disabled]="readOnly() || busy()"
              [value]="task().estimateMinutes ?? ''"
              (change)="estimated(estimate)"
            />
          </div>
          @if (!readOnly()) {
            <div class="actions" role="group" [attr.aria-label]="'task.estimateLabel' | t">
              @for (minutes of presets; track minutes) {
                <button
                  type="button"
                  class="button preset"
                  [attr.aria-pressed]="task().estimateMinutes === minutes"
                  [disabled]="busy()"
                  (click)="set({ estimateMinutes: task().estimateMinutes === minutes ? null : minutes })"
                >
                  {{ estimateText(minutes) }}
                </button>
              }
            </div>
          }
        </div>
      </div>

      <h3 id="checklist-heading">{{ 'task.checklist' | t }}</h3>
      @if (task().checklist.length) {
        <p class="hint">{{ 'task.checklistCount' | t: { done: checked(), total: task().checklist.length } }}</p>
        <ul aria-labelledby="checklist-heading">
          @for (item of task().checklist; track item.id; let index = $index; let last = $last) {
            <li>
              <label class="check">
                <input
                  #box
                  type="checkbox"
                  [checked]="item.done"
                  [disabled]="readOnly() || busy()"
                  [attr.aria-label]="'task.itemDone' | t: { text: item.text }"
                  (change)="tick(item, box)"
                />
              </label>
              <input
                #text
                class="text"
                dir="auto"
                maxlength="500"
                [attr.aria-label]="'task.item' | t"
                [class.done]="item.done"
                [readOnly]="readOnly()"
                [value]="item.text"
                (change)="retext(item, text)"
              />
              @if (!readOnly()) {
                <button
                  type="button"
                  class="button"
                  [disabled]="busy() || index === 0"
                  [attr.aria-label]="'task.itemUp' | t: { text: item.text }"
                  (click)="move(index, index - 1)"
                >
                  ↑
                </button>
                <button
                  type="button"
                  class="button"
                  [disabled]="busy() || last"
                  [attr.aria-label]="'task.itemDown' | t: { text: item.text }"
                  (click)="move(index, index + 2)"
                >
                  ↓
                </button>
                <button
                  type="button"
                  class="button"
                  [disabled]="busy()"
                  [attr.aria-label]="'task.itemRemove' | t: { text: item.text }"
                  (click)="remove(item)"
                >
                  ×
                </button>
              }
            </li>
          }
        </ul>
      }
      @if (!readOnly() && task().checklist.length < limit) {
        <form class="add" novalidate (submit)="add($event, fresh)">
          <input
            #fresh
            dir="auto"
            maxlength="500"
            autocomplete="off"
            [attr.aria-label]="'task.itemAdd' | t"
            [placeholder]="'task.itemAdd' | t"
          />
          <button type="submit" class="button" [disabled]="busy()">{{ 'task.itemAddShort' | t }}</button>
        </form>
      }

      @if (!readOnly()) {
        <button type="button" class="button start" aria-haspopup="dialog" (click)="linking.set(true)">
          {{ 'task.linked' | t }}
        </button>
      }
      @if (linking()) {
        <app-new-task-dialog [fromId]="recordId()" (closed)="linking.set(false)" />
      }
    </section>
  `,
  styles: `
    :host,
    section,
    .fields {
      display: grid;
      gap: var(--space-m);
    }

    .fields {
      grid-template-columns: repeat(auto-fit, minmax(min(11rem, 100%), 1fr));
      align-items: start;
    }

    h3,
    p {
      margin: 0;
    }

    h3 {
      font-size: var(--font-small);
      color: var(--color-text-muted);
    }

    .status {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-s);
    }

    .estimate {
      grid-column: 1 / -1;
    }

    .preset {
      font-size: var(--font-small);
    }

    [aria-pressed='true'] {
      background: var(--color-surface-hover);
      font-weight: 600;
    }

    ul {
      display: grid;
      gap: var(--space-xs);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li,
    .add {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
    }

    li .check input {
      inline-size: 1.25rem;
      block-size: 1.25rem;
    }

    .text,
    .add input {
      flex: 1;
      min-inline-size: 0;
      min-block-size: var(--touch-target);
      padding-inline: var(--space-s);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-control);
      background: var(--color-surface);
      color: var(--color-text);
      font: inherit;
    }

    .text.done {
      color: var(--color-text-muted);
      text-decoration: line-through;
    }

    .start {
      justify-self: start;
    }
  `,
})
export class TaskPanel {
  readonly recordId = input.required<string>();
  readonly revision = input.required<number>();
  readonly task = input.required<TaskInfo>();
  /** Everything planning knows of the record, so that a change sends every field back. */
  readonly planning = input.required<RecordPlanning>();
  /** A trashed task changes in nothing. */
  readonly readOnly = input(false);
  /** Something was changed, or refused, so what is shown should be read again. */
  readonly changed = output<void>();

  private readonly changes = inject(PlanningChanges);
  private readonly undo = inject(Undo);
  private readonly preferences = inject(Preferences);
  protected readonly dates = inject(Dates);
  protected readonly busy = signal(false);
  protected readonly linking = signal(false);
  protected readonly priorities = priorities;
  protected readonly presets = estimatePresets;
  protected readonly limit = checklistLimit;
  protected readonly statusKey = statusKey;
  protected readonly estimateText = estimateText;
  protected readonly done = computed(() => finished(this.task().status));
  protected readonly checked = computed(() => this.task().checklist.filter((item) => item.done).length);
  protected readonly due = computed<Due>(() => {
    const { due, dueTime, dueZone, dueLater } = taskFields(this.planning());
    return { due, dueTime, dueZone, dueLater };
  });

  protected format(instant: string): string {
    return this.preferences.format(instant);
  }

  protected to(status: TaskState): Promise<void> {
    const task = this.task();
    return this.act(() =>
      this.changes.status(
        { id: this.recordId(), revision: this.revision(), status: task.status, waitingReason: task.waitingReason },
        status,
      ),
    );
  }

  protected set(patch: Partial<TaskFields>): void {
    const before = taskFields(this.planning());
    void this.act(() => this.changes.update(this.recordId(), this.revision(), { ...before, ...patch }, before));
  }

  protected estimated(box: HTMLInputElement): void {
    const minutes = box.value ? Math.round(Number(box.value)) : null;
    if (box.validity.badInput || (minutes !== null && minutes < 1)) {
      this.undo.show({ key: 'error.estimate' });
      box.value = String(this.task().estimateMinutes ?? '');
      return;
    }

    this.set({ estimateMinutes: minutes });
  }

  protected add(event: Event, box: HTMLInputElement): void {
    event.preventDefault();
    const text = box.value.trim();
    if (!text) return;
    void this.item('task.add_item', { itemId: crypto.randomUUID(), text }).then((added) => {
      // Kept until it is stored.
      if (added && box.value.trim() === text) box.value = '';
    });
  }

  protected tick(item: ChecklistItem, box: HTMLInputElement): void {
    void this.item('task.change_item', { itemId: item.id, done: box.checked }).then((done) => {
      // Refused: the box goes back to what the host has.
      if (!done) box.checked = item.done;
    });
  }

  protected retext(item: ChecklistItem, box: HTMLInputElement): void {
    const text = box.value.trim();
    if (!text) {
      box.value = item.text;
      return;
    }

    if (text !== item.text) void this.item('task.change_item', { itemId: item.id, text });
  }

  /** Puts the item at `from` before the one now at `to`, or at the end. */
  protected move(from: number, to: number): void {
    const items = this.task().checklist;
    void this.item('task.move_item', { itemId: items[from]!.id, beforeId: items[to]?.id ?? null });
  }

  protected remove(item: ChecklistItem): void {
    void this.item('task.remove_item', { itemId: item.id });
  }

  private async item(type: Parameters<PlanningChanges['item']>[0], payload: object): Promise<boolean> {
    let done = false;
    await this.act(async () => (done = await this.changes.item(type, payload, this.recordId(), this.revision())));
    return done;
  }

  private async act(change: () => Promise<boolean>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await change();
      this.changed.emit();
    } finally {
      this.busy.set(false);
    }
  }
}
