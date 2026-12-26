import { DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { ThemePreference, themePreferences } from '@omnethry/design';

const storageKey = 'omnethry.theme';

@Injectable({ providedIn: 'root' })
export class Theme {
  private readonly document = inject(DOCUMENT);
  private readonly current = signal<ThemePreference>(this.stored());
  readonly preference = this.current.asReadonly();

  constructor() {
    this.apply(this.current());
  }

  choose(preference: ThemePreference): void {
    this.current.set(preference);
    this.apply(preference);
    try {
      localStorage.setItem(storageKey, preference);
    } catch {
      // Storage can be blocked; the choice then lasts for this visit.
    }
  }

  private stored(): ThemePreference {
    try {
      const value = localStorage.getItem(storageKey);
      return themePreferences.find((preference) => preference === value) ?? 'system';
    } catch {
      return 'system';
    }
  }

  private apply(preference: ThemePreference): void {
    const root = this.document.documentElement;
    if (preference === 'system') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', preference);
    }
  }
}
