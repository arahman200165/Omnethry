import { inject, Injectable, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRouteSnapshot, RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { translate } from './i18n';
import { PageData } from './page-data';

/** The current view's data. Titles name views only, never private content. */
@Injectable({ providedIn: 'root' })
export class PageTitle extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly data = signal<PageData>({ titleKey: 'app.name' });
  readonly page = this.data.asReadonly();

  override updateTitle(state: RouterStateSnapshot): void {
    let route: ActivatedRouteSnapshot = state.root;
    while (route.firstChild) {
      route = route.firstChild;
    }

    const data = route.data as PageData;
    this.data.set(data);
    this.title.setTitle(`${translate(data.titleKey)} · ${translate('app.name')}`);
  }
}
