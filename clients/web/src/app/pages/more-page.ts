import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MessageKey, ThemePreference, themePreferences } from '@omnethry/design';
import { TranslatePipe } from '../core/i18n';
import { Theme } from '../core/theme';

@Component({
  selector: 'app-more-page',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="panel">
      <li>
        <a routerLink="review" queryParamsHandling="preserve">{{ 'nav.review' | t }}</a>
      </li>
      <li>
        <a routerLink="system" queryParamsHandling="preserve">{{ 'nav.system' | t }}</a>
      </li>
    </ul>

    <fieldset class="panel">
      <legend>{{ 'theme.label' | t }}</legend>
      @for (preference of preferences; track preference) {
        <label>
          <input
            type="radio"
            name="theme"
            [value]="preference"
            [checked]="theme.preference() === preference"
            (change)="theme.choose(preference)"
          />
          {{ labels[preference] | t }}
        </label>
      }
    </fieldset>
  `,
  styleUrl: './more-page.css',
})
export class MorePage {
  protected readonly theme = inject(Theme);
  protected readonly preferences = themePreferences;
  protected readonly labels = {
    system: 'theme.system',
    dark: 'theme.dark',
    light: 'theme.light',
  } as const satisfies Record<ThemePreference, MessageKey>;
}
