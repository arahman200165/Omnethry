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
      <ul>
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
  styles: `
    ul {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-s);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    a {
      display: inline-flex;
      align-items: center;
      min-block-size: var(--touch-target);
      padding-inline: var(--space-m);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-control);
      color: var(--color-text);
      text-decoration: none;
    }

    a.active {
      border-color: var(--color-border-strong);
      background: var(--color-surface-raised);
      font-weight: 600;
    }
  `,
})
export class LibraryTabs {
  protected readonly tabs = tabs;
}
