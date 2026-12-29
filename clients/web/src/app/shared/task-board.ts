import { CdkDrag, CdkDragDrop, CdkDragPlaceholder, CdkDropList, CdkDropListGroup } from '@angular/cdk/drag-drop';
import { ChangeDetectionStrategy, Component, effect, inject, input, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { boardStates, taskFilter, TaskState, taskStates } from '@omnethry/contracts/planning';
import type { SearchItem } from '@omnethry/contracts/search';
import { TranslatePipe } from '../core/i18n';
import { statusKey } from '../core/planning';
import { PlanningChanges } from '../core/planning-changes';
import { RecordMenu } from '../core/record-menu';
import { MenuButton } from './menu-button';
import { Selection } from '../core/selection';
import { TaskSearch } from '../core/task-search';
import { FormMessage } from './form-message';
import { TaskFacts } from './task-facts';

/**
 * Tasks in columns by state. A card is dragged to another column, or moved with its own control,
 * which does the same without a pointer. Within a column the order is by priority.
 */
@Component({
  selector: 'app-task-board',
  imports: [
    MenuButton,
    CdkDrag,
    CdkDragPlaceholder,
    CdkDropList,
    CdkDropListGroup,
    FormMessage,
    RouterLink,
    TaskFacts,
    TranslatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="board" cdkDropListGroup>
      @for (column of columns; track column.status) {
        <section [attr.aria-labelledby]="'board-' + column.status">
          <h2 [id]="'board-' + column.status">{{ statusKey(column.status) | t }}</h2>
          @if (column.list.failure(); as failure) {
            <app-form-message [message]="failure" />
            <button type="button" class="button" (click)="column.list.reload()">{{ 'common.retry' | t }}</button>
          }
          <ul
            cdkDropList
            [cdkDropListData]="column.status"
            [cdkDropListSortingDisabled]="true"
            (cdkDropListDropped)="dropped($event)"
          >
            @for (item of column.list.items(); track item.id) {
              <li
                cdkDrag
                [cdkDragData]="item"
                [class.current]="selection.id() === item.id"
                (contextmenu)="recordMenu.open(item.id, $event)"
              >
                <div class="placeholder" *cdkDragPlaceholder></div>
                <a
                  [routerLink]="[]"
                  [queryParams]="{ item: item.id }"
                  queryParamsHandling="merge"
                  draggable="false"
                  dir="auto"
                  [attr.aria-current]="selection.id() === item.id ? 'true' : null"
                >
                  {{ item.title.text }}
                </a>
                @if (item.plan; as plan) {
                  <app-task-facts [facts]="$any(plan)" [showStatus]="false" />
                }
                <select
                  #to
                  [attr.aria-label]="'task.moveNamed' | t: { title: item.title.text }"
                  (change)="move(item, $any(to.value)); to.value = column.status"
                >
                  @for (state of states; track state) {
                    <option [value]="state" [selected]="state === column.status">{{ statusKey(state) | t }}</option>
                  }
                </select>
                <app-menu-button [recordId]="item.id" [title]="item.title.text" />
              </li>
            }
          </ul>
          @if (column.list.items()?.length === 0) {
            <p class="hint">{{ 'task.columnEmpty' | t }}</p>
          } @else if (!column.list.items() && !column.list.failure()) {
            <p class="hint" role="status">{{ 'common.loading' | t }}</p>
          }
          @if (column.list.cursor()) {
            <button type="button" class="button" [disabled]="column.list.busy()" (click)="column.list.more()">
              {{ 'list.loadMore' | t }}
            </button>
          }
        </section>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      min-inline-size: 0;
    }

    .board {
      display: grid;
      grid-template-columns: repeat(4, minmax(13rem, 1fr));
      gap: var(--space-m);
      align-items: stretch;
      overflow: auto;
      padding-block-end: var(--space-s);
    }

    section {
      display: flex;
      flex-direction: column;
      gap: var(--space-s);
      min-inline-size: 0;
      padding: var(--space-m);
      border-radius: var(--radius-panel);
      background: var(--color-surface);
    }

    h2,
    p {
      margin: 0;
    }

    h2 {
      font-size: var(--font-title);
    }

    ul {
      display: grid;
      align-content: start;
      flex: 1;
      gap: var(--space-s);
      min-block-size: 6rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: grid;
      gap: var(--space-xs);
      padding: var(--space-m);
      border-radius: var(--radius-control);
      background: var(--color-surface-raised);
      cursor: grab;
      overflow-wrap: anywhere;
    }

    li.current {
      outline: 2px solid var(--color-text);
    }

    a {
      color: var(--color-text);
      font-weight: 600;
    }

    select {
      --field-bg: var(--color-canvas);

      font-size: var(--font-small);
    }

    app-menu-button {
      justify-self: end;
    }

    .placeholder {
      min-block-size: 4rem;
      border: 2px dashed var(--color-border-strong);
      border-radius: var(--radius-control);
    }

    .cdk-drag-preview {
      box-sizing: border-box;
      list-style: none;
    }
  `,
})
export class TaskBoard {
  readonly project = input('');
  readonly onHold = input(false);

  private readonly changes = inject(PlanningChanges);
  protected readonly selection = inject(Selection);
  protected readonly recordMenu = inject(RecordMenu);
  protected readonly statusKey = statusKey;
  protected readonly states = taskStates;
  protected readonly columns = boardStates.map((status) => ({ status, list: new TaskSearch() }));

  constructor() {
    effect(() => {
      const project = this.project() || undefined;
      const onHold = this.onHold();
      untracked(() => {
        for (const { status, list } of this.columns) {
          void list.show({
            filter: taskFilter({ status, project, onHold }),
            // What was just finished is what is looked for in that column.
            sort: status === 'done' ? 'updated' : 'priority',
            group: 'none',
            literal: false,
            includeRestricted: true,
          });
        }
      });
    });
  }

  protected dropped(event: CdkDragDrop<TaskState>): void {
    if (event.previousContainer !== event.container)
      void this.move(event.item.data as SearchItem, event.container.data);
  }

  protected async move(item: SearchItem, to: TaskState): Promise<void> {
    const from = (item.plan?.status ?? 'open') as TaskState;
    if (from === to) return;
    await this.changes.status(
      { id: item.id, revision: Number(item.revision), status: from, waitingReason: item.plan?.note },
      to,
    );
    await Promise.all(this.columns.map(({ list }) => list.reload()));
  }
}
