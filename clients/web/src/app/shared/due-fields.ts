import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { TranslatePipe } from '../core/i18n';
import { Preferences } from '../core/preferences';

export interface Due {
  due: string | null;
  dueTime: string | null;
  dueZone: string | null;
  dueLater: boolean;
}

let sequence = 0;

/** A due date, with a time and its zone when it has one. A date alone stays that date anywhere. */
@Component({
  selector: 'app-due-fields',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let due = value();
    <div class="field">
      <label [for]="id + '-date'">{{ 'task.due' | t }}</label>
      <div class="control">
        <input
          #date
          [id]="id + '-date'"
          type="date"
          [disabled]="disabled()"
          [value]="due.due ?? ''"
          (change)="dated(date.value)"
        />
      </div>
    </div>
    @if (due.due) {
      <div class="field">
        <label [for]="id + '-time'">{{ 'due.time' | t }}</label>
        <div class="control">
          <input
            #time
            [id]="id + '-time'"
            type="time"
            [disabled]="disabled()"
            [value]="due.dueTime ?? ''"
            (change)="timed(time.value)"
          />
        </div>
      </div>
    }
    @if (due.dueTime) {
      <div class="field">
        <label [for]="id + '-zone'">{{ 'due.zone' | t }}</label>
        <div class="control">
          <select
            #zone
            [id]="id + '-zone'"
            [disabled]="disabled()"
            (change)="changed.emit({ due: due.due, dueTime: due.dueTime, dueZone: zone.value, dueLater: false })"
          >
            @for (option of zones(); track option) {
              <option [value]="option" [selected]="option === (due.dueZone ?? own)">{{ option }}</option>
            }
          </select>
        </div>
      </div>
    }
    @if (repeats()) {
      <label class="check">
        <input
          #later
          type="checkbox"
          [disabled]="disabled()"
          [checked]="due.dueLater"
          (change)="changed.emit({ due: due.due, dueTime: due.dueTime, dueZone: due.dueZone, dueLater: later.checked })"
        />
        {{ 'due.later' | t }}
      </label>
    }
  `,
  styles: `
    :host {
      display: contents;
    }
  `,
})
export class DueFields {
  readonly value = input.required<Due>();
  /** The clock shows the chosen time twice that day. */
  readonly repeats = input(false);
  readonly disabled = input(false);
  readonly changed = output<Due>();

  private readonly preferences = inject(Preferences);
  protected readonly id = `due-${++sequence}`;
  protected readonly own = this.preferences.view()?.values.timeZone ?? 'UTC';
  protected readonly zones = signal<string[]>([this.own]);

  constructor() {
    void this.preferences
      .options()
      .then((options) => this.zones.set(options.timeZones))
      .catch(() => undefined);
  }

  protected dated(date: string): void {
    const due = this.value();
    this.changed.emit(
      date ? { ...due, due: date, dueLater: false } : { due: null, dueTime: null, dueZone: null, dueLater: false },
    );
  }

  protected timed(time: string): void {
    const due = this.value();
    this.changed.emit(
      time
        ? { due: due.due, dueTime: time, dueZone: due.dueZone ?? this.own, dueLater: false }
        : { due: due.due, dueTime: null, dueZone: null, dueLater: false },
    );
  }
}
