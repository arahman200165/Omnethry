import { effect, inject, Injectable, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRouteSnapshot, RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { MessageKey } from '@omnethry/design';
import { translate } from './i18n';
import { PageData } from './page-data';

/** The current view's data. Titles name views only, never private content. */
@Injectable({ providedIn: 'root' })
export class PageTitle extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly data = signal<PageData>({ titleKey: 'app.name' });
  private readonly gated = signal<MessageKey | null>(null);
  readonly page = this.data.asReadonly();

  constructor() {
    super();
    effect(() => {
      const key = this.gated() ?? this.data().titleKey;
      this.title.setTitle(`${translate(key)} · ${translate('app.name')}`);
    });
  }

  /** Names the screen that stands in front of the shell, or clears it. */
  gate(key: MessageKey | null): void {
    this.gated.set(key);
  }

  /** For a view that only learns what it shows once it has read it. Never private content. */
  name(titleKey: MessageKey): void {
    this.data.update((data) => ({ ...data, titleKey }));
  }

  override updateTitle(state: RouterStateSnapshot): void {
    let route: ActivatedRouteSnapshot = state.root;
    while (route.firstChild) {
      route = route.firstChild;
    }

    this.data.set(route.data as PageData);
  }
}
