import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { finished } from '@omnethry/contracts/planning';
import { addDays, zoned } from '@omnethry/contracts/time';
import { commitmentLimit, TodayTask, TodayView, WorkingHours } from '@omnethry/contracts/today';
import { describe, Message } from '../core/api';
import { Capture } from '../core/capture';
import { Changes } from '../core/changes';
import { Dates } from '../core/dates';
import { translate, TranslatePipe } from '../core/i18n';
import { PageHeading } from '../core/page-heading';
import { estimateText, priorityKey, statusKey } from '../core/planning';
import { PlanningChanges } from '../core/planning-changes';
import { Purging } from '../core/purge';
import { RecordMenu } from '../core/record-menu';
import { Selection } from '../core/selection';
import { Today } from '../core/today';
import { cardHue, rowHue, shortHours } from '../core/today-view';
import { DueList } from '../shared/due-list';
import { FormMessage } from '../shared/form-message';
import { MenuButton } from '../shared/menu-button';
import { Icon } from '../shell/icon';
import { ComingUp } from './today/coming-up';
import { InboxTiles } from './today/inbox-tiles';
import { TodayTimeline } from './today/today-timeline';
import { WeekPanel } from './today/week-panel';

/** Time passes without anything changing, and what is left of the day with it. */
const refreshMs = 60_000;

/** One day: what was committed to, what else is due, and how much room there is. */
@Component({
  selector: 'app-today-page',
  imports: [
    ComingUp,
    DueList,
    FormMessage,
    Icon,
    InboxTiles,
    MenuButton,
    NgTemplateOutlet,
    RouterLink,
    TodayTimeline,
    TranslatePipe,
    WeekPanel,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './today-page.html',
  styleUrl: './today-page.css',
})
export class TodayPage {
  private readonly today = inject(Today);
  private readonly purging = inject(Purging);
  /** How many have sat in the trash long enough to be looked over. */
  protected readonly trashDue = signal(0);
  private readonly changes = inject(PlanningChanges);
  private readonly recordMenu = inject(RecordMenu);
  protected readonly capture = inject(Capture);
  protected readonly dates = inject(Dates);
  protected readonly selection = inject(Selection);
  private readonly heading = inject(PageHeading).heading;

  protected readonly rowHue = rowHue;
  protected readonly cardHue = cardHue;
  protected readonly shortHours = shortHours;

  /** The day asked for. None means today, whichever day that is by now. */
  protected readonly date = signal<string | null>(null);
  protected readonly view = signal<TodayView | null>(null);
  protected readonly failure = signal<Message | null>(null);
  protected readonly loadedAt = signal('');
  private latest = 0;
  /** The working hours, which the day's track runs between. */
  protected readonly hours = signal<WorkingHours | null>(null);

  protected readonly past = computed(() => {
    const view = this.view();
    return !!view && view.date < view.today;
  });
  protected readonly isToday = computed(() => {
    const view = this.view();
    return !!view && view.date === view.today;
  });
  /** What the day's demand is made of, against the time there is. Null where nothing can be drawn. */
  protected readonly bar = computed(() => {
    const view = this.view();
    if (!view) return null;
    const open = [...view.commitments.filter((task) => !this.done(task)), ...view.remaining.items];
    const parts = open
      .filter((task) => Number(task.estimateMinutes))
      .map((task) => ({ hue: rowHue(task), minutes: Number(task.estimateMinutes) }));
    const demand = Number(view.capacity.demandMinutes);
    const available = view.capacity.availableMinutes;
    const free = available === null || available === undefined ? 0 : Math.max(0, Number(available) - demand);
    if (!parts.length && !free) return null;
    return {
      parts,
      free,
      planned: estimateText(demand),
      available: available === null || available === undefined ? estimateText(demand) : estimateText(Number(available)),
    };
  });
  /** The three places, filled or not. */
  protected readonly slots = computed(() => {
    const commitments = this.view()?.commitments ?? [];
    return Array.from({ length: commitmentLimit }, (_, index) => commitments[index] ?? null);
  });
  protected readonly empty = computed(() => {
    const view = this.view();
    return (
      !!view &&
      !view.commitments.length &&
      !view.offerAgain.length &&
      !view.due.length &&
      !Number(view.remaining.total) &&
      !Number(view.pastDue.total) &&
      !Number(view.plannedEarlier.total) &&
      !Number(view.completed.total) &&
      !view.timeline.length
    );
  });

  constructor() {
    effect(() => {
      const view = this.view();
      this.heading.set(view && { lead: this.dates.weekday(view.date), rest: this.dates.short(view.date) });
    });
    inject(DestroyRef).onDestroy(() => this.heading.set(null));
    void this.loadHours();
    effect(() => {
      this.date();
      untracked(() => {
        this.view.set(null);
        void this.load();
      });
    });
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (['record', 'planning', 'preferences', 'resync'].includes(topic)) void this.load();
        if (['planning', 'preferences', 'resync'].includes(topic)) void this.loadHours();
      });
    const timer = setInterval(() => void this.load(), refreshMs);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected reviewLater(): void {
    this.purging.reviewLater();
    this.trashDue.set(0);
  }

  protected async load(): Promise<void> {
    const attempt = ++this.latest;
    // Only a prompt, so a failure to read it says nothing.
    void this.purging.trashDue().then(
      (due) => this.trashDue.set(due),
      () => undefined,
    );
    try {
      const view = await this.today.day(this.date() ?? undefined);
      if (attempt !== this.latest) return;
      this.view.set(view);
      this.loadedAt.set(view.generatedAt);
      this.failure.set(null);
    } catch (error) {
      if (attempt === this.latest) this.failure.set(describe(error));
    }
  }

  private async loadHours(): Promise<void> {
    // Without them the track runs over an ordinary day.
    this.hours.set(await this.today.hours().catch(() => this.hours()));
  }

  protected move(days: number): void {
    const view = this.view();
    if (view) this.show(addDays(view.date, days));
  }

  protected show(date: string): void {
    const view = this.view();
    this.date.set(!date || date === view?.today ? null : date);
  }

  protected done(task: TodayTask): boolean {
    return finished(task.status);
  }

  protected async toggle(task: TodayTask): Promise<void> {
    await this.changes.status(
      {
        id: task.id,
        revision: Number(task.revision),
        status: task.status,
        waitingReason: task.waitingReason,
      },
      this.done(task) ? 'open' : 'done',
    );
    await this.load();
  }

  protected async pin(task: TodayTask): Promise<void> {
    const date = this.view()!.date;
    if ((await this.today.pin(task.id, date)) === 'full') {
      this.recordMenu.open(task.id, undefined, 'swap', date);
    }
    await this.load();
  }

  protected async unpin(task: TodayTask): Promise<void> {
    await this.today.unpin(task.id, this.view()!.date);
    await this.load();
  }

  protected menu(task: TodayTask, event: Event): void {
    this.recordMenu.open(task.id, event);
  }

  protected capacityText(view: TodayView): string {
    const capacity = view.capacity;
    const parts = [translate('today.planned', { time: estimateText(Number(capacity.demandMinutes)) })];
    if (capacity.availableMinutes !== null && capacity.availableMinutes !== undefined) {
      parts.push(translate('today.available', { time: estimateText(Number(capacity.availableMinutes)) }));
    }

    if (Number(capacity.unestimated)) {
      parts.push(translate('today.unestimated', { count: Number(capacity.unestimated) }));
    }

    return parts.join(' · ');
  }

  protected overloaded(view: TodayView): boolean {
    const available = view.capacity.availableMinutes;
    return available !== null && available !== undefined && Number(view.capacity.demandMinutes) > Number(available);
  }

  protected overdueText(view: TodayView): string {
    const capacity = view.capacity;
    return translate('today.overdueWork', {
      time: estimateText(Number(capacity.overdueMinutes)),
      count: Number(capacity.overdueUnestimated),
    });
  }

  /** How wide an estimate is drawn: a little under two pixels a minute, up to forty minutes. */
  protected size(minutes: number): number {
    return Math.min(64, Math.max(10, minutes * 1.6));
  }

  /** A commitment's second line. */
  protected subtitle(task: TodayTask): string {
    return [task.projectTitle, this.facts(task, false), task.due && this.dueLabel(task, true)]
      .filter(Boolean)
      .join(' · ');
  }

  /** What a row says beside its title. */
  protected facts(task: TodayTask, project = true): string {
    return [
      project && task.projectTitle,
      task.priority && translate(priorityKey(Number(task.priority))),
      (task.status === 'doing' || task.status === 'waiting') && translate(statusKey(task.status)),
      task.waitingReason && translate('task.waitingReason', { reason: task.waitingReason }),
      Number(task.checklistTotal) &&
        translate('task.checklistCount', { done: Number(task.checklistDone), total: Number(task.checklistTotal) }),
    ]
      .filter(Boolean)
      .join(' · ');
  }

  /** A due date as it reads from the day shown: yesterday and today by name, any time it has. */
  protected dueLabel(task: TodayTask, prefixed = false): string {
    const today = this.view()!.today;
    const due = task.due!;
    const named =
      due === today
        ? 'today'
        : due === addDays(today, -1)
          ? 'yesterday'
          : due === addDays(today, 1)
            ? 'tomorrow'
            : null;
    // Named days read inside a sentence in their own case.
    if (prefixed && named && !task.dueTime) return translate(`date.due.${named}`);
    const day = named ? translate(`date.${named}`) : this.dates.short(due);
    const text = task.dueTime ? `${day} ${this.dates.clock(task.dueTime.time)}` : day;
    return prefixed ? translate('task.dueOn', { date: text }) : text;
  }

  /** The time the host last answered, for a view that could not be read again. */
  protected updatedAt(): string {
    const { date, time } = zoned(this.loadedAt(), this.dates.zone);
    return `${this.dates.day(date)}, ${this.dates.clock(time)}`;
  }
}
