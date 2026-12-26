import { inject, Injectable, signal } from '@angular/core';
import { components } from '@omnethry/contracts';
import { API_CLIENT } from './api-client';
import { call } from './api';
import { Theme } from './theme';

export type PreferencesValues = components['schemas']['PreferencesValues'];
export type PreferencesView = components['schemas']['PreferencesView'];
export type PreferenceOptions = components['schemas']['PreferenceOptions'];

@Injectable({ providedIn: 'root' })
export class Preferences {
  private readonly client = inject(API_CLIENT);
  private readonly theme = inject(Theme);
  private readonly current = signal<PreferencesView | undefined>(undefined);
  readonly view = this.current.asReadonly();

  async load(): Promise<PreferencesView> {
    const view = await call(this.client.GET('/api/v1/preferences'));
    this.current.set(view);
    this.theme.followHost(view.values.theme);
    return view;
  }

  options(): Promise<PreferenceOptions> {
    return call(this.client.GET('/api/v1/preferences/options'));
  }

  /** A date and time as the owner reads them. */
  format(instant: string): string {
    const values = this.current()?.values;
    return new Intl.DateTimeFormat(values?.region, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: values?.timeZone,
    }).format(new Date(instant));
  }
}
