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
import { commitmentLimit, TimelineItem, TodayTask, TodayView } from '@omnethry/contracts/today';
import { describe, Message } from '../core/api';
import { Capture } from '../core/capture';
import { Changes } from '../core/changes';
import { Dates } from '../core/dates';
import { translate, TranslatePipe } from '../core/i18n';
import { estimateText } from '../core/planning';
import { PlanningChanges } from '../core/planning-changes';
import { Purging } from '../core/purge';
import { RecordMenu } from '../core/record-menu';
import { Selection } from '../core/selection';
import { Today } from '../core/today';
import { DueList } from '../shared/due-list';
import { FormMessage } from '../shared/form-message';
import { MenuButton } from '../shared/menu-button';
import { TaskFacts } from '../shared/task-facts';

/** Time passes without anything changing, and what is left of the day with it. */
const refreshMs = 60_000;

/** One day: what was committed to, what else is due, and how much room there is. */
@Component({
  selector: 'app-today-page',
  imports: [DueList, FormMessage, MenuButton, NgTemplateOutlet, RouterLink, TaskFacts, TranslatePipe],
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

  /** The day asked for. None means today, whichever day that is by now. */
  protected readonly date = signal<string | null>(null);
  protected readonly view = signal<TodayView | null>(null);
  protected readonly failure = signal<Message | null>(null);
  protected readonly loadedAt = signal('');
  private latest = 0;

  protected readonly past = computed(() => {
    const view = this.view();
    return !!view && view.date < view.today;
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
      parts.unshift(translate('today.available', { time: estimateText(Number(capacity.availableMinutes)) }));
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

  protected timeOf(item: TimelineItem): string {
    return this.dates.timeOf(item.at);
  }

  /** The time the host last answered, for a view that could not be read again. */
  protected updatedAt(): string {
    const { date, time } = zoned(this.loadedAt(), this.dates.zone);
    return `${this.dates.day(date)}, ${this.dates.clock(time)}`;
  }
}
