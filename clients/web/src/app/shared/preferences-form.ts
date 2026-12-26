import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output } from '@angular/core';
import { MessageKey, ThemePreference, themePreferences } from '@omnethry/design';
import { Message } from '../core/api';
import { translate, TranslatePipe } from '../core/i18n';
import { PreferenceOptions, PreferencesValues } from '../core/preferences';
import { regionChoices, weekDays } from './preference-choices';
import { FormMessage } from './form-message';

const themeLabels = {
  system: 'theme.system',
  dark: 'theme.dark',
  light: 'theme.light',
} as const satisfies Record<ThemePreference, MessageKey>;

/** The owner's settings, for first-run setup and for the preferences page. */
@Component({
  selector: 'app-preferences-form',
  imports: [FormMessage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="form" novalidate (submit)="submit($event)" (change)="edit($event)">
      @for (choice of choices(); track choice.name) {
        <div class="field">
          <label [for]="'preference-' + choice.name">{{ choice.label | t }}</label>
          <select
            [id]="'preference-' + choice.name"
            [name]="choice.name"
            [attr.aria-invalid]="errors()[choice.name] ? true : null"
            [attr.aria-describedby]="choice.hint ? 'preference-' + choice.name + '-hint' : null"
          >
            @for (option of choice.options; track option.value) {
              <option [value]="option.value" [selected]="option.value === values()[choice.name]">
                {{ option.label }}
              </option>
            }
          </select>
          @if (errors()[choice.name]; as error) {
            <p class="error">{{ error | t }}</p>
          }
          @if (choice.hint) {
            <p class="hint" [id]="'preference-' + choice.name + '-hint'">{{ choice.hint | t }}</p>
          }
        </div>
      }

      <p class="hint">{{ 'preferences.preview' | t: preview() }}</p>
      <app-form-message [message]="message()" />
      <button type="submit" class="button primary" [disabled]="busy()">{{ submitLabel() | t }}</button>
    </form>
  `,
})
export class PreferencesForm {
  readonly initial = input.required<PreferencesValues>();
  readonly options = input.required<PreferenceOptions>();
  readonly submitLabel = input.required<MessageKey>();
  readonly busy = input(false);
  readonly message = input<Message | null>(null);
  readonly errors = input<Partial<Record<string, MessageKey>>>({});
  readonly save = output<PreferencesValues>();

  /** What is on screen, which a failed save must not lose. */
  protected readonly values = linkedSignal(() => this.initial());

  protected readonly choices = computed(() => {
    const options = this.options();
    const currencies = new Intl.DisplayNames(['en'], { type: 'currency' });
    const weekday = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' });
    const plain = (values: string[]) => values.map((value) => ({ value, label: value }));
    return [
      {
        name: 'language' as const,
        label: 'field.language' as const,
        hint: undefined,
        options: options.languages.map((value) => ({ value, label: translate('language.en') })),
      },
      {
        name: 'region' as const,
        label: 'field.region' as const,
        hint: undefined,
        options: regionChoices(this.initial().region),
      },
      {
        name: 'timeZone' as const,
        label: 'field.timeZone' as const,
        hint: undefined,
        options: plain(options.timeZones),
      },
      {
        name: 'weekStart' as const,
        label: 'field.weekStart' as const,
        hint: undefined,
        // 1 January 2024 was a Monday.
        options: weekDays.map((value, day) => ({ value, label: weekday.format(Date.UTC(2024, 0, day + 1)) })),
      },
      {
        name: 'currency' as const,
        label: 'field.currency' as const,
        hint: undefined,
        options: options.currencies.map((value) => ({ value, label: `${value} · ${currencies.of(value)}` })),
      },
      {
        name: 'theme' as const,
        label: 'field.theme' as const,
        hint: 'field.theme.hint' as const,
        options: themePreferences.map((value) => ({ value, label: translate(themeLabels[value]) })),
      },
    ];
  });

  protected readonly preview = computed(() => {
    const { region, timeZone, currency } = this.values();
    // The host may know a time zone this browser does not yet. The example then uses the browser's.
    const format = (zone?: string) =>
      new Intl.DateTimeFormat(region, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date());
    let date: string;
    try {
      date = format(timeZone);
    } catch {
      date = format();
    }
    return {
      date,
      amount: new Intl.NumberFormat(region, { style: 'currency', currency }).format(1234.5),
    };
  });

  /** The choices on screen, saved or not. */
  draft(): PreferencesValues {
    return this.values();
  }

  protected edit(event: Event): void {
    const { name, value } = event.target as HTMLSelectElement;
    this.values.update((values) => ({ ...values, [name]: value }));
  }

  protected submit(event: Event): void {
    event.preventDefault();
    this.save.emit(this.values());
  }
}
