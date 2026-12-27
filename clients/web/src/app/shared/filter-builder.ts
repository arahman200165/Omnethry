import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MessageKey } from '@omnethry/design';
import {
  fieldNames,
  FilterFieldName,
  filterFields,
  FilterForm,
  FilterRow,
  isDateField,
  newRow,
} from '@omnethry/contracts/search';
import { ProjectSummary } from '@omnethry/contracts/planning';
import { translate, TranslatePipe } from '../core/i18n';
import { TagInfo } from '../core/records';

/** Builds the filters: each row is one thing a record must be, or must not. */
@Component({
  selector: 'app-filter-builder',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (form().rows.length > 1) {
      <div class="field">
        <label for="filter-match">{{ 'filter.match' | t }}</label>
        <div class="control">
          <select #match id="filter-match" (change)="matching(match.value)">
            <option value="all" [selected]="form().match === 'all'">{{ 'filter.all' | t }}</option>
            <option value="any" [selected]="form().match === 'any'">{{ 'filter.any' | t }}</option>
          </select>
        </div>
      </div>
    }
    @for (row of form().rows; track $index; let index = $index) {
      <fieldset>
        <legend>{{ label(row.field) }}</legend>
        <label class="check">
          <input #not type="checkbox" [checked]="row.negate" (change)="patch(index, { negate: not.checked })" />
          {{ 'filter.not' | t }}
        </label>
        @if (isDate(row.field)) {
          <label class="date">
            {{ 'activity.from' | t }}
            <input #first type="date" [value]="row.values[0] ?? ''" (change)="date(index, 0, first.value)" />
          </label>
          <label class="date">
            {{ 'activity.to' | t }}
            <input #last type="date" [value]="row.values[1] ?? ''" (change)="date(index, 1, last.value)" />
          </label>
        } @else {
          <div class="values">
            @for (option of options(row.field); track option.value) {
              <label class="check">
                <input
                  #box
                  type="checkbox"
                  [checked]="row.values.includes(option.value)"
                  (change)="toggle(index, option.value, box.checked)"
                />
                <span dir="auto">{{ option.label }}</span>
              </label>
            } @empty {
              <span class="hint">{{ 'filter.noTags' | t }}</span>
            }
          </div>
        }
        <button type="button" class="button" (click)="remove(index)">{{ 'filter.remove' | t }}</button>
      </fieldset>
    }
    <div class="field">
      <label for="filter-add">{{ 'filter.add' | t }}</label>
      <div class="control">
        <select #add id="filter-add" (change)="append(add.value); add.value = ''">
          <option value="">{{ 'filter.choose' | t }}</option>
          @for (field of fields; track field) {
            <option [value]="field">{{ label(field) }}</option>
          }
        </select>
      </div>
    </div>
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-m);
    }

    fieldset {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-m);
      margin: 0;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-control);
    }

    .values {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-m);
      overflow: auto;
      max-block-size: 10rem;
    }

    .date {
      display: flex;
      align-items: center;
      gap: var(--space-s);
    }

    .date input {
      min-block-size: var(--touch-target);
    }
  `,
})
export class FilterBuilder {
  readonly form = input.required<FilterForm>();
  readonly tags = input<TagInfo[]>([]);
  readonly projects = input<ProjectSummary[]>([]);
  readonly changed = output<FilterForm>();

  protected readonly fields = fieldNames;
  protected readonly isDate = isDateField;

  protected label(field: FilterFieldName): string {
    return translate(`filter.field.${field}` as MessageKey);
  }

  protected options(field: FilterFieldName): { value: string; label: string }[] {
    if (field === 'tag') return this.tags().map((tag) => ({ value: tag.id, label: tag.path }));
    const fixed = filterFields[field].map((value) => ({
      value,
      label: translate(`filter.value.${field}.${value}` as MessageKey),
    }));
    if (field !== 'project') return fixed;
    return [...this.projects().map((project) => ({ value: project.id, label: project.title })), ...fixed];
  }

  protected matching(match: string): void {
    this.changed.emit({ ...this.form(), match: match === 'any' ? 'any' : 'all' });
  }

  protected append(field: string): void {
    if (!field) return;
    this.changed.emit({ ...this.form(), rows: [...this.form().rows, newRow(field as FilterFieldName)] });
  }

  protected remove(index: number): void {
    this.changed.emit({ ...this.form(), rows: this.form().rows.filter((_, at) => at !== index) });
  }

  protected patch(index: number, patch: Partial<FilterRow>): void {
    const rows = this.form().rows.map((row, at) => (at === index ? { ...row, ...patch } : row));
    this.changed.emit({ ...this.form(), rows });
  }

  protected toggle(index: number, value: string, on: boolean): void {
    const values = this.form().rows[index]!.values.filter((other) => other !== value);
    this.patch(index, { values: on ? [...values, value] : values });
  }

  protected date(index: number, end: number, value: string): void {
    const values = [...this.form().rows[index]!.values];
    values[end] = value;
    this.patch(index, { values });
  }
}
