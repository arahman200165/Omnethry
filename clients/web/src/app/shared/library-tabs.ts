import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { MessageKey } from '@omnethry/design';
import { TranslatePipe } from '../core/i18n';

const tabs: { path: string; label: MessageKey; exact: boolean }[] = [
  { path: '/library', label: 'library.active', exact: true },
  { path: '/library/tasks', label: 'library.tasks', exact: true },
  // A project's own page is still under Projects.
  { path: '/library/projects', label: 'library.projects', exact: false },
  { path: '/library/search', label: 'search.title', exact: true },
  { path: '/library/archived', label: 'library.archived', exact: true },
  { path: '/library/trash', label: 'library.trash', exact: true },
];

/** The views of the Library. */
@Component({
  selector: 'app-library-tabs',
  imports: [RouterLink, RouterLinkActive, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav [attr.aria-label]="'library.views' | t">
      <ul class="tabs">
        @for (tab of tabs; track tab.path) {
          <li>
            <a
              [routerLink]="tab.path"
              [queryParams]="{ item: null }"
              queryParamsHandling="merge"
              routerLinkActive="active"
              [routerLinkActiveOptions]="{
                paths: tab.exact ? 'exact' : 'subset',
                queryParams: 'ignored',
                matrixParams: 'ignored',
                fragment: 'ignored',
              }"
              ariaCurrentWhenActive="page"
            >
              {{ tab.label | t }}
            </a>
          </li>
        }
      </ul>
    </nav>
  `,
})
export class LibraryTabs {
  protected readonly tabs = tabs;
}
