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
import { finished } from '@omnethry/contracts/planning';
import { addDays } from '@omnethry/contracts/time';
import { TodayView } from '@omnethry/contracts/today';
import { Changes } from '../../core/changes';
import { Dates } from '../../core/dates';
import { TranslatePipe, translate } from '../../core/i18n';
import { estimateText } from '../../core/planning';
import { Today } from '../../core/today';
import { rowHue, shortHours } from '../../core/today-view';

const days = 7;
/** The least the chart is scaled to, so that one short day does not fill its column. */
const scale = 480;

/**
 * How much is planned on each of the next seven days, as the host counts each day's demand, stacked
 * by project. A day is chosen by pressing its column.
 */
@Component({
  selector: 'app-week-panel',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-title">
      <h2 id="week-heading">{{ 'today.week' | t }}</h2>
      <span class="aside">{{ 'today.weekSub' | t }}</span>
    </div>
    <ul>
      @for (day of columns(); track day.date) {
        <li>
          <button
            type="button"
            [title]="day.label"
            [attr.aria-current]="day.today ? 'date' : null"
            (click)="chosen.emit(day.date)"
          >
            <span class="bar">
              <span class="value">{{ day.value }}</span>
              @for (part of day.parts; track $index) {
                <i [attr.data-hue]="part.hue" [style.block-size.%]="part.share"></i>
              }
            </span>
            <span class="name">{{ day.name }}</span>
          </button>
        </li>
      }
    </ul>
  `,
  styleUrl: './week-panel.css',
})
export class WeekPanel {
  /** Today, which the page has already read. */
  readonly view = input.required<TodayView>();
  readonly chosen = output<string>();

  private readonly today = inject(Today);
  private readonly dates = inject(Dates);
  private readonly later = signal<TodayView[]>([]);
  private latest = 0;

  protected readonly columns = computed(() => {
    const first = this.view();
    const byDate = new Map(this.later().map((view) => [view.date, view]));
    const views = Array.from({ length: days }, (_, index) => {
      const date = addDays(first.date, index);
      return { date, view: index === 0 ? first : byDate.get(date) };
    });
    const top = Math.max(scale, ...views.map(({ view }) => Number(view?.capacity.demandMinutes ?? 0)));

    return views.map(({ date, view }, index) => {
      const demand = Number(view?.capacity.demandMinutes ?? 0);
      const available = view?.capacity.availableMinutes;
      const off = index > 0 && view?.capacity.configured && available !== null && Number(available) === 0;
      const open = view ? [...view.commitments.filter((task) => !finished(task.status)), ...view.remaining.items] : [];
      const weekday = this.dates.weekday(date);
      return {
        date,
        today: index === 0,
        name: this.dates.weekday(date, 'short'),
        value: demand ? shortHours(demand, 15) : off ? translate('today.weekOff') : '',
        label: demand
          ? translate('today.weekDay', { day: weekday, time: estimateText(demand) })
          : translate('today.weekFree', { day: weekday }),
        parts: open
          .filter((task) => Number(task.estimateMinutes))
          .map((task) => ({ hue: rowHue(task), share: (Number(task.estimateMinutes) / top) * 100 })),
      };
    });
  });

  constructor() {
    const date = computed(() => this.view().date);
    effect(() => {
      date();
      untracked(() => void this.load());
    });
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (['record', 'planning', 'preferences', 'resync'].includes(topic)) void this.load();
      });
  }

  /** A day that cannot be read is left empty; the page itself says when the host cannot be reached. */
  private async load(): Promise<void> {
    const attempt = ++this.latest;
    const first = this.view().date;
    const views = await Promise.all(
      Array.from({ length: days - 1 }, (_, index) => this.today.day(addDays(first, index + 1)).catch(() => undefined)),
    );
    if (attempt === this.latest) this.later.set(views.filter((view) => !!view));
  }
}
