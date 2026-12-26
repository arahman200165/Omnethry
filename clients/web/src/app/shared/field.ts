import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { MessageKey } from '@omnethry/design';
import { TranslatePipe } from '../core/i18n';

let sequence = 0;

/** A labelled text or password input. The surrounding form reads it by `name`. */
@Component({
  selector: 'app-field',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label [for]="id">{{ label() | t }}</label>
    <div class="control">
      <input
        [id]="id"
        [name]="name()"
        [type]="shown() ? 'text' : type()"
        [value]="value()"
        [attr.autocomplete]="autocomplete()"
        [attr.aria-invalid]="error() ? true : null"
        [attr.aria-describedby]="error() ? id + '-error' : hint() ? id + '-hint' : null"
        autocapitalize="none"
        spellcheck="false"
        required
      />
      @if (type() === 'password') {
        <button type="button" class="button" [attr.aria-controls]="id" (click)="shown.set(!shown())">
          {{ (shown() ? 'field.hide' : 'field.show') | t }}
        </button>
      }
    </div>
    @if (error(); as error) {
      <p class="error" [id]="id + '-error'">{{ error | t }}</p>
    } @else if (hint(); as hint) {
      <p class="hint" [id]="id + '-hint'">{{ hint | t }}</p>
    }
  `,
  host: { class: 'field' },
})
export class Field {
  readonly label = input.required<MessageKey>();
  readonly name = input.required<string>();
  readonly type = input<'text' | 'password'>('text');
  /** What the field holds to begin with. */
  readonly value = input('');
  readonly autocomplete = input('off');
  readonly hint = input<MessageKey>();
  readonly error = input<MessageKey>();

  protected readonly id = `field-${++sequence}`;
  protected readonly shown = signal(false);
}
