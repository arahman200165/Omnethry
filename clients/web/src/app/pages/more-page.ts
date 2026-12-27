import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MessageKey } from '@omnethry/design';
import { TranslatePipe } from '../core/i18n';
import { DeviceTheme, deviceThemes, Theme } from '../core/theme';

@Component({
  selector: 'app-more-page',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="panel">
      <li>
        <a routerLink="preferences" queryParamsHandling="preserve">{{ 'nav.preferences' | t }}</a>
      </li>
      <li>
        <a routerLink="security" queryParamsHandling="preserve">{{ 'nav.security' | t }}</a>
      </li>
      <li>
        <a routerLink="devices" queryParamsHandling="preserve">{{ 'nav.devices' | t }}</a>
      </li>
      <li>
        <a routerLink="tags" queryParamsHandling="preserve">{{ 'nav.tags' | t }}</a>
      </li>
      <li>
        <a routerLink="files" queryParamsHandling="preserve">{{ 'files.title' | t }}</a>
      </li>
      <li>
        <a routerLink="activity" queryParamsHandling="preserve">{{ 'nav.activity' | t }}</a>
      </li>
      <li>
        <a routerLink="shortcuts" queryParamsHandling="preserve">{{ 'nav.shortcuts' | t }}</a>
      </li>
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
  protected readonly preferences = deviceThemes;
  protected readonly labels = {
    host: 'theme.host',
    system: 'theme.system',
    dark: 'theme.dark',
    light: 'theme.light',
  } as const satisfies Record<DeviceTheme, MessageKey>;
}
