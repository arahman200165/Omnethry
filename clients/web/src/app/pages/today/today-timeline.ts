import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TimelineItem, TodayView, WorkingHours } from '@omnethry/contracts/today';
import { zoned } from '@omnethry/contracts/time';
import { dayPosition, dayRange, dayTicks, hueOf } from '@omnethry/design';
import { Dates } from '../../core/dates';
import { TranslatePipe } from '../../core/i18n';
import { minutesOf } from '../../core/today-view';

/** How much of the track a label takes, in percent, on a wide panel. */
const labelWidth = 22;
const lanes = 2;

interface Mark {
  item: TimelineItem;
  minute: number;
  time: string;
  at: number;
  lane: number;
  hue: string;
}

/**
 * The day as a track, from the start of the working hours to their end, with what happens at a set
 * time marked on it. The labels are the list itself; where they would collide, or the panel is
 * narrow, they are shown as a list under the track.
 */
@Component({
  selector: 'app-today-timeline',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './today-timeline.html',
  styleUrl: './today-timeline.css',
})
export class TodayTimeline {
  readonly view = input.required<TodayView>();
  readonly hours = input<WorkingHours | null>(null);

  private readonly dates = inject(Dates);

  /** The host's clock when it last answered, where the owner is. Only today has a now. */
  protected readonly now = computed(() => {
    const view = this.view();
    if (view.date !== view.today) return null;
    const time = zoned(view.generatedAt, view.zone).time;
    return { minute: minutesOf(time), label: this.dates.clock(time) };
  });

  private readonly timed = computed(() =>
    this.view().timeline.map((item) => {
      const time = zoned(item.at, this.view().zone).time;
      return { item, minute: minutesOf(time), time: this.dates.clock(time) };
    }),
  );

  /** Whole hours around the working day and everything that falls outside it. */
  protected readonly range = computed(() => {
    const now = this.now();
    const minutes = this.timed().map((each) => each.minute);
    return dayRange(this.view().date, this.hours(), now ? [...minutes, now.minute] : minutes);
  });

  protected readonly ticks = computed(() => {
    const now = this.now();
    const at = now ? this.position(now.minute) : null;
    const ticks = dayTicks(this.range()).map(({ minute, time }) => ({
      at: this.position(minute),
      label: this.dates.clock(time),
    }));
    // The current time is written where an hour would be, so that hour gives way.
    return at === null ? ticks : ticks.filter((tick) => Math.abs(tick.at - at) > 7);
  });

  protected readonly marks = computed<Mark[]>(() => {
    const taken: number[] = [];
    const projects = new Map(
      [...this.view().commitments, ...this.view().remaining.items, ...this.view().pastDue.items].map((task) => [
        task.id,
        task.projectId,
      ]),
    );
    return this.timed().map((each) => {
      const at = this.position(each.minute);
      // The first lane whose last label has ended. None means the list is used instead.
      let lane = 0;
      while (lane < lanes && taken[lane] !== undefined && at - taken[lane]! < labelWidth) lane++;
      taken[lane] = at;
      return { ...each, at, lane, hue: hueOf(projects.get(each.item.recordId) ?? each.item.recordId) };
    });
  });

  protected readonly laneCount = computed(() => 1 + Math.max(0, ...this.marks().map((mark) => mark.lane)));
  protected readonly crowded = computed(() => this.marks().some((mark) => mark.lane >= lanes));

  protected readonly next = computed(() => {
    const now = this.now();
    return now ? (this.marks().find((mark) => mark.minute >= now.minute) ?? null) : null;
  });

  protected position(minute: number): number {
    return dayPosition(this.range(), minute);
  }
}
