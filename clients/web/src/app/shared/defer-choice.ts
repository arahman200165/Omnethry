import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { addDays, Dates } from '../core/dates';
import { TranslatePipe } from '../core/i18n';

let sequence = 0;

/** A day to bring something back on. Typing a date shows which day it is before it is used. */
@Component({
  selector: 'app-defer-choice',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="actions">
      <button type="button" class="button" [disabled]="busy()" (click)="chosen.emit(dates.tomorrow())">
        {{ 'triage.tomorrow' | t }}
      </button>
      <button type="button" class="button" [disabled]="busy()" (click)="chosen.emit(dates.nextWeek())">
        {{ 'triage.nextWeek' | t }}
      </button>
    </div>
    <div class="field">
      <label [for]="id">{{ 'triage.date' | t }}</label>
      <div class="control">
        <input #date type="date" [id]="id" [min]="earliest" (input)="typed.set(date.value)" />
        <button type="button" class="button" [disabled]="busy() || !valid()" (click)="chosen.emit(typed())">
          {{ 'triage.deferToDate' | t }}
        </button>
      </div>
      <p class="hint" role="status">
        @if (valid()) {
          {{ 'triage.datePreview' | t: { date: dates.day(typed()) } }}
        } @else if (typed()) {
          {{ 'triage.dateInvalid' | t }}
        }
      </p>
    </div>
  `,
  host: { class: 'stack' },
})
export class DeferChoice {
  protected readonly dates = inject(Dates);
  readonly busy = input(false);
  readonly chosen = output<string>();

  protected readonly id = `defer-${++sequence}`;
  protected readonly earliest = addDays(this.dates.today(), 1);
  protected readonly typed = signal('');
  protected readonly valid = computed(() => /^\d{4}-\d{2}-\d{2}$/.test(this.typed()) && this.typed() >= this.earliest);
}
