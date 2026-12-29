import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { taskFilter } from '@omnethry/contracts/planning';
import { SearchRequest } from '@omnethry/contracts/search';
import { addDays } from '@omnethry/contracts/time';
import { hueOf } from '@omnethry/design';
import { Dates } from '../../core/dates';
import { TranslatePipe, translate } from '../../core/i18n';
import { TaskSearch } from '../../core/task-search';

const listed = 4;
/** How far ahead a due date is worth mentioning. */
const ahead = 60;

/** The next few tasks to fall due after today, and what is waiting on someone else. */
@Component({
  selector: 'app-coming-up',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-title">
      <h2 id="coming-heading">{{ 'today.comingUp' | t }}</h2>
      <a class="aside" routerLink="/library/tasks">{{ 'today.allTasks' | t }}</a>
    </div>
    <ul>
      @for (item of next(); track item.id) {
        <li [attr.data-hue]="item.hue">
          <a [routerLink]="[]" [queryParams]="{ item: item.id }" queryParamsHandling="merge">
            <span class="tile" aria-hidden="true">{{ item.day }}</span>
            <span class="what">
              <strong dir="auto">{{ item.title }}</strong>
              <span>{{ item.when }}</span>
            </span>
          </a>
        </li>
      }
      @if (waiting.items()?.length) {
        <li>
          <a routerLink="/library/tasks">
            <span class="tile plain" aria-hidden="true">{{ waiting.items()!.length }}</span>
            <span class="what">
              <strong>{{ 'today.waitingOn' | t }}</strong>
              <span dir="auto">{{ waitingTitles() }}</span>
            </span>
          </a>
        </li>
      }
    </ul>
    @if (due.items()?.length === 0) {
      <p class="hint">{{ 'today.upcomingNone' | t }}</p>
    }
  `,
  styleUrl: './coming-up.css',
})
export class ComingUp {
  /** Today, where the owner is. */
  readonly today = input.required<string>();

  private readonly dates = inject(Dates);
  protected readonly due = new TaskSearch();
  protected readonly waiting = new TaskSearch();

  protected readonly next = computed(() =>
    (this.due.items() ?? []).slice(0, listed).map((item) => {
      const date = item.plan!.due!;
      return {
        id: item.id,
        title: item.title.text,
        hue: hueOf(item.plan?.projectId ?? item.id),
        day: Number(date.slice(8)),
        when: this.when(date),
      };
    }),
  );
  protected readonly waitingTitles = computed(() =>
    (this.waiting.items() ?? []).map((item) => item.title.text).join(', '),
  );

  constructor() {
    effect(() => {
      const today = this.today();
      untracked(() => {
        const from = addDays(today, 1);
        const open = taskFilter();
        void this.due.show(
          request({ all: [...open.all!, { field: 'due', values: [from, addDays(today, ahead)] }] }, 'due'),
        );
        void this.waiting.show(request(taskFilter({ status: 'waiting' }), 'updated'));
      });
    });
  }

  /** Tomorrow by name, then the weekday within a week, then the date. */
  private when(date: string): string {
    const today = this.today();
    if (date === addDays(today, 1)) return translate('date.tomorrow');
    return date < addDays(today, 7) ? this.dates.weekday(date) : this.dates.short(date);
  }
}

/** Restricted records are never part of Today. */
function request(filter: SearchRequest['filter'], sort: SearchRequest['sort']): SearchRequest {
  return { filter, sort, group: 'none', literal: false, includeRestricted: false };
}
