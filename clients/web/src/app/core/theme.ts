import { DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { ThemePreference, themePreferences } from '@omnethry/design';

const deviceKey = 'omnethry.theme';
const hostKey = 'omnethry.hostTheme';

/** What this device was told to do. `host` follows the owner's default. */
export type DeviceTheme = ThemePreference | 'host';
export const deviceThemes: readonly DeviceTheme[] = ['host', ...themePreferences];

@Injectable({ providedIn: 'root' })
export class Theme {
  private readonly document = inject(DOCUMENT);
  private readonly current = signal<DeviceTheme>(stored(deviceKey, deviceThemes) ?? 'host');
  // Remembered, so that the sign-in screen matches before the host is asked.
  private hostDefault: ThemePreference = stored(hostKey, themePreferences) ?? 'system';
  readonly preference = this.current.asReadonly();

  constructor() {
    this.apply();
  }

  choose(preference: DeviceTheme): void {
    this.current.set(preference);
    store(deviceKey, preference);
    this.apply();
  }

  followHost(preference: ThemePreference): void {
    this.hostDefault = preference;
    store(hostKey, preference);
    this.apply();
  }

  private apply(): void {
    const chosen = this.current();
    const effective = chosen === 'host' ? this.hostDefault : chosen;
    const root = this.document.documentElement;
    if (effective === 'system') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', effective);
    }
  }
}

function stored<T extends string>(key: string, allowed: readonly T[]): T | undefined {
  try {
    const value = localStorage.getItem(key);
    return allowed.find((candidate) => candidate === value);
  } catch {
    return undefined;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be blocked; the choice then lasts for this visit.
  }
}
