import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Hue, IconName, MessageKey } from '@omnethry/design';
import { TranslatePipe } from '../core/i18n';
import { DeviceTheme, deviceThemes, Theme } from '../core/theme';
import { Icon } from '../shell/icon';

@Component({
  selector: 'app-more-page',
  host: { class: 'page narrow' },
  imports: [Icon, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="tiles">
      @for (place of places; track place.path) {
        <li [attr.data-hue]="place.hue">
          <a [routerLink]="place.path" queryParamsHandling="preserve">
            <span class="kind"><app-icon [name]="place.icon" /></span>
            {{ place.label | t }}
          </a>
        </li>
      }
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
  protected readonly places: readonly { path: string; label: MessageKey; icon: IconName; hue: Hue }[] = [
    { path: 'preferences', label: 'nav.preferences', icon: 'today', hue: 'amber' },
    { path: 'security', label: 'nav.security', icon: 'lock', hue: 'coral' },
    { path: 'devices', label: 'nav.devices', icon: 'panel', hue: 'violet' },
    { path: 'tags', label: 'nav.tags', icon: 'tag', hue: 'teal' },
    { path: 'files', label: 'files.title', icon: 'file', hue: 'cyan' },
    { path: 'activity', label: 'nav.activity', icon: 'line', hue: 'violet' },
    { path: 'shortcuts', label: 'nav.shortcuts', icon: 'more', hue: 'amber' },
    { path: 'review', label: 'nav.review', icon: 'check', hue: 'teal' },
    { path: 'system', label: 'nav.system', icon: 'dots', hue: 'cyan' },
  ];
  protected readonly preferences = deviceThemes;
  protected readonly labels = {
    host: 'theme.host',
    system: 'theme.system',
    dark: 'theme.dark',
    light: 'theme.light',
  } as const satisfies Record<DeviceTheme, MessageKey>;
}
