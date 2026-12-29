import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ActionId, actionCatalog } from '../core/actions';
import { translate, TranslatePipe } from '../core/i18n';
import { Shortcuts, shown } from '../core/shortcuts';
import { Modal } from './modal';

/** The keys that are bound, as they are bound now. */
@Component({
  selector: 'app-shortcut-help',
  imports: [Modal, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-modal [heading]="'action.help' | t" (dismissed)="dismissed.emit()">
      <dl>
        @for (item of bound(); track item.id) {
          <div>
            <dt>{{ item.label }}</dt>
            <dd>
              <kbd>{{ item.keys }}</kbd>
            </dd>
          </div>
        }
      </dl>
      <div class="actions">
        <a class="button" routerLink="/more/shortcuts" (click)="dismissed.emit()">{{ 'shortcuts.change' | t }}</a>
        <button type="button" class="button" data-autofocus (click)="dismissed.emit()">
          {{ 'common.close' | t }}
        </button>
      </div>
    </app-modal>
  `,
  styles: `
    dl {
      display: grid;
      margin: 0;
    }

    dl div {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-m);
      min-block-size: 2.25rem;
      border-block-start: 1px solid var(--color-border);
    }

    dl div:first-child {
      border-block-start: 0;
    }

    dd {
      margin: 0;
    }
  `,
})
export class ShortcutHelp {
  readonly dismissed = output<void>();
  private readonly shortcuts = inject(Shortcuts);

  protected bound(): { id: string; label: string; keys: string }[] {
    return (Object.keys(actionCatalog) as ActionId[])
      .filter((id) => this.shortcuts.keys(id))
      .map((id) => ({ id, label: translate(actionCatalog[id].label), keys: shown(this.shortcuts.keys(id)) }));
  }
}
